ALTER TABLE calls
  ADD COLUMN original_message_id uuid,
  ADD COLUMN pending_message_id uuid;

ALTER TABLE messages
  ADD COLUMN reply_to_message_id uuid,
  ADD CONSTRAINT messages_id_call_id_key UNIQUE (id, call_id);

ALTER TABLE telegram_messages
  ADD COLUMN source_message_id uuid;

WITH inserted AS (
  INSERT INTO messages (call_id, author, content, created_at)
  SELECT id, 'user', original_question, created_at
  FROM calls
  RETURNING id, call_id
)
UPDATE calls c
SET original_message_id = inserted.id
FROM inserted
WHERE c.id = inserted.call_id;

WITH ranked_prompts AS (
  SELECT
    m.id,
    m.call_id,
    row_number() OVER (
      PARTITION BY m.call_id
      ORDER BY (m.id = c.original_message_id) DESC, m.created_at, m.id
    ) AS sequence
  FROM messages m
  JOIN calls c ON c.id = m.call_id
  WHERE m.author = 'user'
),
ranked_telegram_messages AS (
  SELECT
    expert_id,
    telegram_message_id,
    call_id,
    row_number() OVER (
      PARTITION BY call_id
      ORDER BY telegram_message_id
    ) AS sequence
  FROM telegram_messages
)
UPDATE telegram_messages tm
SET source_message_id = prompt.id
FROM ranked_telegram_messages mapping
JOIN ranked_prompts prompt
  ON prompt.call_id = mapping.call_id
 AND prompt.sequence = mapping.sequence
WHERE tm.expert_id = mapping.expert_id
  AND tm.telegram_message_id = mapping.telegram_message_id;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM telegram_messages WHERE source_message_id IS NULL) THEN
    RAISE EXCEPTION 'Cannot attribute every existing Telegram message to a user prompt';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM messages prompt
    LEFT JOIN telegram_messages tm ON tm.source_message_id = prompt.id
    WHERE prompt.author = 'user'
      AND tm.source_message_id IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot attribute every existing user prompt to a Telegram message';
  END IF;
END $$;

WITH latest_prompt AS (
  SELECT DISTINCT ON (m.call_id) m.call_id, m.id
  FROM messages m
  JOIN calls c ON c.id = m.call_id
  WHERE m.author = 'user'
    AND c.status = 'open'
  ORDER BY m.call_id, m.created_at DESC, (m.id = c.original_message_id), m.id DESC
)
UPDATE calls c
SET pending_message_id = latest_prompt.id
FROM latest_prompt
WHERE c.id = latest_prompt.call_id;

ALTER TABLE calls
  ALTER COLUMN original_message_id SET NOT NULL,
  ADD CONSTRAINT calls_original_message_fk
    FOREIGN KEY (original_message_id, id)
    REFERENCES messages (id, call_id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT calls_pending_message_fk
    FOREIGN KEY (pending_message_id, id)
    REFERENCES messages (id, call_id)
    DEFERRABLE INITIALLY DEFERRED,
  ADD CONSTRAINT calls_status_pending_message_check CHECK (
    (status = 'open' AND pending_message_id IS NOT NULL)
    OR (status IN ('answered', 'closed') AND pending_message_id IS NULL)
  );

ALTER TABLE messages
  ADD CONSTRAINT messages_reply_to_message_fk
    FOREIGN KEY (reply_to_message_id, call_id)
    REFERENCES messages (id, call_id)
    ON DELETE RESTRICT;

ALTER TABLE telegram_messages
  ALTER COLUMN source_message_id SET NOT NULL,
  ADD CONSTRAINT telegram_messages_source_message_key UNIQUE (source_message_id),
  ADD CONSTRAINT telegram_messages_source_message_fk
    FOREIGN KEY (source_message_id, call_id)
    REFERENCES messages (id, call_id)
    ON DELETE CASCADE;

CREATE INDEX messages_reply_to_message_id_idx
  ON messages (reply_to_message_id)
  WHERE reply_to_message_id IS NOT NULL;
