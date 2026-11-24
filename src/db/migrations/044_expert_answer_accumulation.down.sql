-- Drops the M27.3 columns. A draft keeps its content (only the count of messages is lost). It refuses to run while an answer is half read:
-- without delivered_parts the agent would receive its first part again, so let the agent finish reading it first.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM messages WHERE delivered_parts > 0 AND NOT delivered_to_agent) THEN
    RAISE EXCEPTION 'MIGRATION_044_DOWN_PARTIAL_DELIVERY' USING ERRCODE = '23514';
  END IF;
END $$;
ALTER TABLE messages DROP COLUMN delivered_parts;
ALTER TABLE expert_answer_drafts DROP COLUMN updated_at;
ALTER TABLE expert_answer_drafts DROP COLUMN parts;
