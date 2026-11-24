-- Restores the limits of 021, 001 and 026. It refuses to run while any row is longer than the old limits, because restoring the
-- constraints would otherwise either fail halfway or hide rows that no longer fit: shorten or remove those rows deliberately first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM channel_inbox_events WHERE length(content) > 4096)
    OR EXISTS (SELECT 1 FROM messages WHERE char_length(content) > 4000)
    OR EXISTS (SELECT 1 FROM expert_answer_drafts WHERE length(content) > 4000) THEN
    RAISE EXCEPTION 'MIGRATION_043_DOWN_ROWS_TOO_LONG' USING ERRCODE = '23514';
  END IF;
END $$;
ALTER TABLE channel_inbox_events DROP CONSTRAINT channel_inbox_events_content_check;
ALTER TABLE channel_inbox_events ADD CONSTRAINT channel_inbox_events_content_check CHECK (length(content) <= 4096);
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
ALTER TABLE messages ADD CONSTRAINT messages_content_check CHECK (char_length(content) BETWEEN 1 AND 4000);
ALTER TABLE expert_answer_drafts DROP CONSTRAINT expert_answer_drafts_content_check;
ALTER TABLE expert_answer_drafts ADD CONSTRAINT expert_answer_drafts_content_check CHECK (length(content) BETWEEN 1 AND 4000);
