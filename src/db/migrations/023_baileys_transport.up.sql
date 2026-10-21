-- Exact Reply context is private and never reconstructed from a telephone number.
ALTER TABLE channel_inbox_events ADD COLUMN reply_author_jid text;
ALTER TABLE channel_inbox_events ADD COLUMN reply_chat_jid text;
ALTER TABLE channel_inbox_events ADD COLUMN reply_outbox_id uuid REFERENCES channel_outbox(id) ON DELETE RESTRICT;
-- Baileys does not always supply a timestamp on status updates. Keep observation separate.
ALTER TABLE channel_delivery_evidence ALTER COLUMN provider_timestamp DROP NOT NULL;
ALTER TABLE channel_delivery_evidence ADD COLUMN observed_at timestamptz;
UPDATE channel_delivery_evidence d SET observed_at=e.received_at
  FROM channel_inbox_events e WHERE e.id=d.event_id;
ALTER TABLE channel_delivery_evidence ALTER COLUMN observed_at SET NOT NULL;
CREATE UNIQUE INDEX baileys_outbox_message_idx ON channel_outbox(external_message_id)
  WHERE external_message_id LIKE 'AHB%';
