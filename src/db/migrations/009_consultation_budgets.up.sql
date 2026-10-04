CREATE TABLE budget_accounts (
  scope text NOT NULL, buyer_wallet text NOT NULL, total_amount bigint NOT NULL CHECK (total_amount > 0),
  PRIMARY KEY(scope,buyer_wallet)
);
CREATE TABLE consultation_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL, buyer_wallet text NOT NULL,
  request_id uuid NOT NULL, objective text NOT NULL CHECK(char_length(objective) BETWEEN 1 AND 2000),
  budget_amount bigint NOT NULL CHECK(budget_amount > 0), max_wait_seconds integer NOT NULL CHECK(max_wait_seconds BETWEEN 1 AND 86400),
  status text NOT NULL DEFAULT 'active' CHECK(status IN ('active','closed')), created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(scope,buyer_wallet) REFERENCES budget_accounts(scope,buyer_wallet), UNIQUE(scope,buyer_wallet,request_id)
);
CREATE TABLE budget_rounds (
  escrow_id uuid PRIMARY KEY REFERENCES call_escrows(id), scope text, session_id uuid REFERENCES consultation_sessions(id),
  amount numeric(40,0) NOT NULL CHECK(amount > 0), state text NOT NULL CHECK(state IN ('reserved','spent','released','needs_review')),
  request_id uuid, fingerprint text,
  deposit_signature text UNIQUE, last_valid_block_height numeric(20,0),
  CHECK((deposit_signature IS NULL) = (last_valid_block_height IS NULL))
);
CREATE UNIQUE INDEX budget_rounds_request_idx ON budget_rounds(scope,request_id) WHERE request_id IS NOT NULL;
-- Preserve all existing costs conservatively until this environment verifies
-- the historical escrow against its program/mint and finalized receipts.
INSERT INTO budget_rounds(escrow_id,amount,state)
SELECT id,fund_amount::numeric + fee_amount::numeric,'needs_review' FROM call_escrows;
