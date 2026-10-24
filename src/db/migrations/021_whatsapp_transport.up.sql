CREATE TABLE channel_inbox_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  channel text NOT NULL DEFAULT 'whatsapp' CHECK(channel='whatsapp'),
  business_account_id text NOT NULL,
  event_key text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('text','status','unsupported')),
  external_message_id text,
  external_user_id text,
  reply_to_external_id text,
  content text CHECK(length(content)<=4096),
  link_code_hash text,
  provider_status text CHECK(provider_status IN ('sent','delivered','read','failed')),
  provider_timestamp timestamptz,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','processed','unsupported','needs_reconciliation')),
  reason text,
  attempts integer NOT NULL DEFAULT 0,
  received_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  UNIQUE(channel,business_account_id,event_key)
);
CREATE INDEX channel_inbox_pending_idx ON channel_inbox_events(received_at) WHERE state='pending';
CREATE TABLE whatsapp_service_windows (
  business_account_id text NOT NULL,
  external_user_id text NOT NULL,
  last_message_at timestamptz NOT NULL,
  PRIMARY KEY(business_account_id,external_user_id)
);
CREATE TABLE channel_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES expert_channel_identities(id) ON DELETE RESTRICT,
  operation_key text NOT NULL UNIQUE,
  source_key text NOT NULL UNIQUE,
  purpose text NOT NULL CHECK(purpose IN ('question','notice')),
  content text NOT NULL CHECK(length(content) BETWEEN 1 AND 4096),
  envelope_digest text NOT NULL,
  inspection_id uuid NOT NULL,
  inspection_policy text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','failed','delivery_unknown','cancelled')),
  external_message_id text,
  provider_status text CHECK(provider_status IN ('sent','delivered','read')),
  provider_failed boolean NOT NULL DEFAULT false,
  failure_code text,
  claimed_at timestamptz,
  claim_token uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(identity_id,external_message_id)
);
CREATE INDEX channel_outbox_pending_idx ON channel_outbox(created_at) WHERE state IN ('pending','sending');
-- Persistent evidence is separate from the delivery projection and domain answer state.
CREATE TABLE channel_delivery_evidence (
  event_id uuid PRIMARY KEY REFERENCES channel_inbox_events(id) ON DELETE RESTRICT,
  outbox_id uuid NOT NULL REFERENCES channel_outbox(id) ON DELETE CASCADE,
  status text NOT NULL CHECK(status IN ('sent','delivered','read','failed')),
  provider_timestamp timestamptz NOT NULL
);
