-- Refuse a downgrade that would discard pending/sent identity notice history.
DO $$ BEGIN IF EXISTS (
  SELECT 1 FROM telegram_notices WHERE identity_window_id IS NOT NULL OR identity_payment_request_id IS NOT NULL
) THEN RAISE EXCEPTION 'Identity notice history must be retained; downgrade is unsafe'; END IF; END $$;
ALTER TABLE telegram_notices DROP CONSTRAINT telegram_notices_check;
ALTER TABLE telegram_notices ADD CONSTRAINT telegram_notices_check
  CHECK (num_nonnulls(escrow_id, telegram_update_id, call_id) = 1);
ALTER TABLE telegram_notices DROP COLUMN identity_window_id, DROP COLUMN identity_payment_request_id;
DROP INDEX expert_identity_payment_requests_poll_idx;
ALTER TABLE expert_identity_payment_requests DROP COLUMN last_checked_at;
