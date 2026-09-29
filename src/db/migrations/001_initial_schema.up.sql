CREATE TYPE call_status AS ENUM ('open', 'answered', 'closed');
CREATE TYPE message_author AS ENUM ('user', 'expert');

CREATE TABLE experts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  specialty text NOT NULL CHECK (char_length(specialty) BETWEEN 1 AND 120),
  telegram_user_id bigint NOT NULL UNIQUE
);

CREATE TABLE calls (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  original_question text NOT NULL CHECK (char_length(original_question) BETWEEN 1 AND 4000),
  topic text NOT NULL CHECK (char_length(topic) BETWEEN 1 AND 120),
  status call_status NOT NULL DEFAULT 'open',
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, expert_id)
);

CREATE UNIQUE INDEX calls_one_open_per_expert_idx
  ON calls (expert_id)
  WHERE status = 'open';

CREATE INDEX calls_expert_created_at_idx
  ON calls (expert_id, created_at DESC);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  author message_author NOT NULL,
  content text NOT NULL CHECK (char_length(content) BETWEEN 1 AND 4000),
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_to_agent boolean NOT NULL DEFAULT false
);

CREATE INDEX messages_unread_expert_idx
  ON messages (call_id, created_at)
  WHERE author = 'expert' AND delivered_to_agent = false;

CREATE TABLE telegram_messages (
  telegram_message_id bigint NOT NULL,
  call_id uuid NOT NULL,
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  PRIMARY KEY (expert_id, telegram_message_id),
  FOREIGN KEY (call_id, expert_id)
    REFERENCES calls(id, expert_id)
    ON DELETE CASCADE
);

CREATE INDEX telegram_messages_call_id_idx ON telegram_messages (call_id);
