-- Notices are queued atomically with their domain decision and sent after commit.
-- A committed claim prevents replay after an ambiguous Telegram send or crash.
CREATE TABLE telegram_notices (
  idempotency_key text PRIMARY KEY,
  escrow_id uuid REFERENCES call_escrows(id) ON DELETE CASCADE,
  telegram_update_id bigint REFERENCES telegram_updates(telegram_update_id) ON DELETE CASCADE,
  telegram_user_id bigint NOT NULL,
  content text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'uncertain')),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  CHECK ((escrow_id IS NULL) <> (telegram_update_id IS NULL))
);
CREATE INDEX telegram_notices_pending_idx ON telegram_notices(created_at, idempotency_key)
  WHERE status = 'pending';
