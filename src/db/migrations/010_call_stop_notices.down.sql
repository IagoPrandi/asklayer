-- Rollback fails if call-linked notices exist, preserving their recovery history.
ALTER TABLE telegram_notices DROP CONSTRAINT telegram_notices_check;
ALTER TABLE telegram_notices ADD CONSTRAINT telegram_notices_check
  CHECK ((escrow_id IS NULL) <> (telegram_update_id IS NULL));
ALTER TABLE telegram_notices DROP COLUMN call_id;
