-- Rotate pending requests fairly, so abandoned requests cannot starve later buyers.
ALTER TABLE expert_identity_payment_requests ADD COLUMN last_checked_at timestamptz;
CREATE INDEX expert_identity_payment_requests_poll_idx
  ON expert_identity_payment_requests (last_checked_at NULLS FIRST, created_at) WHERE status = 'pending';

-- Identity notices use a durable domain identity, like escrow and call notices.
ALTER TABLE telegram_notices
  ADD COLUMN identity_window_id uuid REFERENCES expert_identity_windows(id) ON DELETE CASCADE,
  ADD COLUMN identity_payment_request_id uuid REFERENCES expert_identity_payment_requests(id) ON DELETE CASCADE;
ALTER TABLE telegram_notices DROP CONSTRAINT telegram_notices_check;
ALTER TABLE telegram_notices ADD CONSTRAINT telegram_notices_check
  CHECK (num_nonnulls(escrow_id, telegram_update_id, call_id, identity_window_id, identity_payment_request_id) = 1);
