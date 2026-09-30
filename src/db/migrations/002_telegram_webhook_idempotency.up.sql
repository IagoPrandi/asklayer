CREATE TABLE telegram_updates (
  telegram_update_id bigint PRIMARY KEY,
  processed_at timestamptz NOT NULL DEFAULT now()
);
