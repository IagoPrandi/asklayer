-- Independent journals commit before external side effects, even if the round
-- transaction crashes. No foreign keys: a second connection must not wait for
-- the call/round locks held by the operation recording its intent.
CREATE TABLE payment_dispatches (
  escrow_address text NOT NULL,
  attempt integer NOT NULL CHECK (attempt > 0),
  telegram_message_id bigint,
  sent_at timestamptz,
  PRIMARY KEY (escrow_address, attempt),
  CHECK ((telegram_message_id IS NULL) = (sent_at IS NULL))
);
CREATE TABLE payment_submissions (
  escrow_address text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('settle','refund')),
  signature text NOT NULL UNIQUE,
  wire_transaction text NOT NULL,
  last_valid_block_height bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (escrow_address, kind)
);
