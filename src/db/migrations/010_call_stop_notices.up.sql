-- Free-call stop notices need their own durable domain identity.
ALTER TABLE telegram_notices ADD COLUMN call_id uuid REFERENCES calls(id) ON DELETE CASCADE;
ALTER TABLE telegram_notices DROP CONSTRAINT telegram_notices_check;
ALTER TABLE telegram_notices ADD CONSTRAINT telegram_notices_check
  CHECK (num_nonnulls(escrow_id, telegram_update_id, call_id) = 1);
