-- A receipt is evidence from the authenticated author, not an operator-set success flag.
CREATE TABLE feedback_delivery_receipts (
  delivery_id uuid PRIMARY KEY REFERENCES feedback_deliveries(id) ON DELETE CASCADE,
  telegram_update_id bigint NOT NULL UNIQUE,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
