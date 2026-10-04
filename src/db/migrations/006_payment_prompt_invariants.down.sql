-- Fails explicitly if awaiting-deposit calls or retry mappings still exist.
ALTER TABLE call_escrows DROP CONSTRAINT call_escrows_question_call_fk;
ALTER TABLE telegram_messages DROP CONSTRAINT telegram_messages_paid_attempt_check;
DROP INDEX telegram_messages_unpaid_source_message_idx;
ALTER TABLE telegram_messages ADD CONSTRAINT telegram_messages_source_message_key UNIQUE(source_message_id);
ALTER TABLE calls DROP CONSTRAINT calls_status_pending_message_check;
ALTER TABLE calls ADD CONSTRAINT calls_status_pending_message_check CHECK (
  (status = 'open' AND pending_message_id IS NOT NULL)
  OR (status IN ('answered', 'closed') AND pending_message_id IS NULL)
);
