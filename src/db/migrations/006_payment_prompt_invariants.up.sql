ALTER TABLE calls DROP CONSTRAINT calls_status_pending_message_check;
ALTER TABLE calls ADD CONSTRAINT calls_status_pending_message_check CHECK (
  (status IN ('open', 'awaiting_deposit') AND pending_message_id IS NOT NULL)
  OR (status IN ('answered', 'closed') AND pending_message_id IS NULL)
);
ALTER TABLE telegram_messages DROP CONSTRAINT telegram_messages_source_message_key;
CREATE UNIQUE INDEX telegram_messages_unpaid_source_message_idx
  ON telegram_messages(source_message_id) WHERE escrow_id IS NULL;
ALTER TABLE telegram_messages ADD CONSTRAINT telegram_messages_paid_attempt_check CHECK (
  (escrow_id IS NULL AND dispatch_attempt IS NULL)
  OR (escrow_id IS NOT NULL AND dispatch_attempt BETWEEN 1 AND 10)
);
ALTER TABLE call_escrows ADD CONSTRAINT call_escrows_question_call_fk
  FOREIGN KEY (question_message_id, call_id) REFERENCES messages(id, call_id);
