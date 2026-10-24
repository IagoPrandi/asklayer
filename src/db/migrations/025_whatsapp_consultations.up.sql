ALTER TABLE whatsapp_workflow_sessions DROP CONSTRAINT whatsapp_workflow_sessions_kind_check;
ALTER TABLE whatsapp_workflow_sessions ADD CONSTRAINT whatsapp_workflow_sessions_kind_check CHECK(kind IN ('registration','consent','charge','charge_on'));
ALTER TABLE whatsapp_participation_events DROP CONSTRAINT whatsapp_participation_events_kind_check;
ALTER TABLE whatsapp_participation_events ADD CONSTRAINT whatsapp_participation_events_kind_check CHECK(kind IN ('registered','profile_updated','opt_in','stop','charge_off','charge_on','wallet_updated'));
ALTER TABLE whatsapp_invitations DROP CONSTRAINT whatsapp_invitations_state_check;
ALTER TABLE whatsapp_invitations ADD CONSTRAINT whatsapp_invitations_state_check
  CHECK(state IN ('pending','accepted','consumed','expired','cancelled','invalidated'));
ALTER TABLE whatsapp_invitations ADD COLUMN billing text NOT NULL DEFAULT 'free' CHECK(billing IN ('free','paid'));
ALTER TABLE calls ADD COLUMN whatsapp_invitation_id uuid UNIQUE REFERENCES whatsapp_invitations(id);
CREATE FUNCTION validate_whatsapp_consultation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS(SELECT 1 FROM expert_channel_identities WHERE id=NEW.channel_identity_id AND channel='whatsapp')
    AND NOT EXISTS(SELECT 1 FROM whatsapp_invitations v WHERE v.id=NEW.whatsapp_invitation_id
      AND v.state='consumed' AND v.expert_id=NEW.expert_id AND v.identity_id=NEW.channel_identity_id
      AND v.investigation_id=NEW.investigation_id AND v.question=NEW.original_question) THEN
    RAISE EXCEPTION 'WHATSAPP_ACCEPTED_INVITATION_REQUIRED';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER whatsapp_consultation_guard BEFORE INSERT ON calls
  FOR EACH ROW EXECUTE FUNCTION validate_whatsapp_consultation();
CREATE TABLE whatsapp_consultation_outputs (
  source_key text PRIMARY KEY,
  call_id uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  message_id uuid REFERENCES messages(id) ON DELETE CASCADE,
  escrow_id uuid REFERENCES call_escrows(id),
  attempt integer,
  feedback_id uuid REFERENCES feedback_deliveries(id),
  content text,
  shared_text text,
  blocked_reason text,
  content_digest text NOT NULL,
  CHECK((escrow_id IS NULL)=(attempt IS NULL)),
  UNIQUE(escrow_id,attempt)
);
ALTER TABLE channel_inbox_events ADD COLUMN answer_message_id uuid UNIQUE REFERENCES messages(id);
ALTER TABLE channel_outbox ADD COLUMN accepted_at timestamptz;
CREATE TABLE whatsapp_feedback_receipts (
  event_id uuid PRIMARY KEY REFERENCES channel_inbox_events(id),
  delivery_id uuid NOT NULL REFERENCES feedback_deliveries(id),
  received_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE whatsapp_operations (
  business_account_id text PRIMARY KEY REFERENCES baileys_accounts(namespace),
  accepting_work boolean NOT NULL DEFAULT true,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
