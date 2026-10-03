ALTER TABLE experts ADD COLUMN wallet_address text, ADD COLUMN wallet_updated_at timestamptz;
DROP INDEX calls_one_open_per_expert_idx;
CREATE UNIQUE INDEX calls_one_open_per_expert_idx ON calls(expert_id) WHERE status IN ('open', 'awaiting_deposit');
ALTER TABLE messages ADD COLUMN release_status text NOT NULL DEFAULT 'not_required'
  CHECK (release_status IN ('not_required', 'held', 'released'));
CREATE TABLE call_escrows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  call_id uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  round integer NOT NULL CHECK (round > 0),
  question_message_id uuid NOT NULL REFERENCES messages(id),
  buyer_wallet text NOT NULL, expert_wallet text NOT NULL,
  escrow_address text NOT NULL UNIQUE,
  fund_amount bigint NOT NULL CHECK (fund_amount > 0),
  fee_amount bigint NOT NULL CHECK (fee_amount >= 0),
  deadline_at timestamptz NOT NULL, deposit_expires_at timestamptz NOT NULL,
  dispatched_at timestamptz, response_deadline_at timestamptz,
  dispatch_attempt integer NOT NULL DEFAULT 0 CHECK (dispatch_attempt >= 0),
  max_dispatch_attempts integer NOT NULL CHECK (max_dispatch_attempts BETWEEN 1 AND 10),
  status text NOT NULL DEFAULT 'awaiting_deposit' CHECK (status IN
    ('awaiting_deposit','funded','settling','settled','unfunded_expired','refunding','refunded','settle_failed')),
  open_tx_signature text, settle_tx_signature text, refund_tx_signature text,
  settle_attempts integer NOT NULL DEFAULT 0 CHECK (settle_attempts >= 0),
  next_attempt_at timestamptz, last_error text CHECK (last_error ~ '^[A-Z0-9_]{1,80}$'),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (call_id, round), CHECK (dispatch_attempt <= max_dispatch_attempts),
  CHECK (deadline_at >= deposit_expires_at)
);
CREATE UNIQUE INDEX call_escrows_one_active_per_buyer_idx ON call_escrows(buyer_wallet)
  WHERE status IN ('awaiting_deposit','funded','settling');
CREATE INDEX call_escrows_work_idx ON call_escrows(status, next_attempt_at);
CREATE TABLE payouts (
  escrow_id uuid NOT NULL REFERENCES call_escrows(id) ON DELETE CASCADE,
  expert_id uuid NOT NULL REFERENCES experts(id), wallet_address text NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0), message_id uuid NOT NULL REFERENCES messages(id),
  PRIMARY KEY (escrow_id, expert_id)
);
ALTER TABLE telegram_messages ADD COLUMN escrow_id uuid REFERENCES call_escrows(id), ADD COLUMN dispatch_attempt integer;
CREATE UNIQUE INDEX telegram_messages_round_attempt_idx ON telegram_messages(escrow_id, dispatch_attempt);
