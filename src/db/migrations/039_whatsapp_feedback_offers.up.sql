CREATE TABLE whatsapp_feedback_offers (
  call_id uuid PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
  choice text CHECK (choice IN ('accepted','declined')),
  decided_at timestamptz,
  decision_event_id uuid UNIQUE REFERENCES channel_inbox_events(id) ON DELETE SET NULL,
  CHECK ((choice IS NULL)=(decided_at IS NULL))
);
CREATE INDEX whatsapp_feedback_offers_accepted_idx ON whatsapp_feedback_offers(call_id) WHERE choice='accepted';
ALTER TABLE whatsapp_consultation_outputs ADD COLUMN feedback_retry_at timestamptz;
ALTER TABLE channel_outbox ADD COLUMN feedback_retry_at timestamptz;
