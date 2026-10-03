DROP INDEX telegram_messages_round_attempt_idx;
ALTER TABLE telegram_messages DROP COLUMN dispatch_attempt, DROP COLUMN escrow_id;
DROP TABLE payouts;
DROP TABLE call_escrows;
ALTER TABLE messages DROP COLUMN release_status;
DROP INDEX calls_one_open_per_expert_idx;
CREATE UNIQUE INDEX calls_one_open_per_expert_idx ON calls(expert_id) WHERE status IN ('open', 'awaiting_deposit');
ALTER TABLE experts DROP COLUMN wallet_address, DROP COLUMN wallet_updated_at;
