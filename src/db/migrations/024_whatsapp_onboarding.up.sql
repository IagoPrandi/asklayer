-- Product onboarding is separate from diagnostic fixtures and consultation sends.
CREATE TABLE whatsapp_workflow_sessions (
  business_account_id text NOT NULL REFERENCES baileys_accounts(namespace),
  external_user_id text NOT NULL CHECK(external_user_id ~ '^[0-9]+@(s\.whatsapp\.net|lid)$'),
  revision uuid NOT NULL DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK(kind IN ('registration','consent','charge')),
  step integer NOT NULL DEFAULT 0 CHECK(step BETWEEN 0 AND 5),
  profile jsonb NOT NULL DEFAULT '{}',
  prompt_id uuid,
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '30 minutes'),
  PRIMARY KEY(business_account_id,external_user_id)
);
-- Command responses may precede registration/opt-in. They can only target the
-- authenticated sender of input_event_id, never an API-supplied destination.
CREATE TABLE whatsapp_control_notices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  input_event_id uuid NOT NULL UNIQUE REFERENCES channel_inbox_events(id),
  business_account_id text NOT NULL REFERENCES baileys_accounts(namespace),
  external_user_id text NOT NULL,
  revision uuid,
  content text CHECK(length(content) BETWEEN 1 AND 4096),
  content_digest text NOT NULL,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','accepted','failed','delivery_unknown','cancelled')),
  external_message_id text UNIQUE,
  claimed_at timestamptz,
  expires_at timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '30 minutes'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE whatsapp_workflow_sessions ADD CONSTRAINT whatsapp_workflow_prompt_fk
  FOREIGN KEY(prompt_id) REFERENCES whatsapp_control_notices(id);
CREATE INDEX whatsapp_control_pending_idx ON whatsapp_control_notices(created_at) WHERE state='pending';
CREATE TABLE whatsapp_control_delivery_evidence (
  event_id uuid PRIMARY KEY REFERENCES channel_inbox_events(id),
  notice_id uuid NOT NULL REFERENCES whatsapp_control_notices(id),
  status text NOT NULL CHECK(status IN ('sent','delivered','read','failed')),
  provider_timestamp timestamptz,
  observed_at timestamptz NOT NULL
);
CREATE TABLE whatsapp_participation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  identity_id uuid NOT NULL REFERENCES expert_channel_identities(id),
  input_event_id uuid NOT NULL UNIQUE REFERENCES channel_inbox_events(id),
  kind text NOT NULL CHECK(kind IN ('registered','profile_updated','opt_in','stop','charge_off')),
  policy text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TRIGGER whatsapp_participation_immutable BEFORE UPDATE OR DELETE ON whatsapp_participation_events
  FOR EACH ROW EXECUTE FUNCTION protect_channel_identity_event();

CREATE TABLE whatsapp_invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  investigation_id uuid NOT NULL REFERENCES investigations(id),
  request_id text NOT NULL CHECK(length(request_id) BETWEEN 1 AND 128),
  input_digest text NOT NULL,
  identity_id uuid NOT NULL,
  expert_id uuid NOT NULL REFERENCES experts(id),
  investigation_version integer NOT NULL,
  question text NOT NULL CHECK(length(question) BETWEEN 1 AND 3600),
  question_digest text NOT NULL,
  inspection_id uuid NOT NULL REFERENCES privacy_inspections(id),
  consent_event_id uuid NOT NULL REFERENCES whatsapp_participation_events(id),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','accepted','expired','cancelled','invalidated')),
  expires_at timestamptz NOT NULL,
  accepted_event_id uuid UNIQUE REFERENCES channel_inbox_events(id),
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(investigation_id,request_id),
  FOREIGN KEY(identity_id,expert_id) REFERENCES expert_channel_identities(id,expert_id),
  CHECK((accepted_at IS NULL)=(accepted_event_id IS NULL))
);
CREATE INDEX whatsapp_invitation_expert_idx ON whatsapp_invitations(expert_id,state,expires_at);
-- Both channels serialize new work on the same expert. Accepted invitations
-- reserve availability until consumed by M4, cancelled or expired.
CREATE FUNCTION guard_whatsapp_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM experts WHERE id=NEW.expert_id FOR UPDATE;
  IF TG_TABLE_NAME='calls' THEN
    IF EXISTS(SELECT 1 FROM whatsapp_invitations WHERE expert_id=NEW.expert_id
      AND state IN ('pending','accepted') AND expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'EXPERT_HAS_PENDING_INVITATION' USING ERRCODE='23505';
    END IF;
  ELSIF NEW.state IN ('pending','accepted') THEN
    IF EXISTS(SELECT 1 FROM calls WHERE expert_id=NEW.expert_id AND status<>'closed')
      OR EXISTS(SELECT 1 FROM whatsapp_invitations WHERE expert_id=NEW.expert_id AND id<>NEW.id
        AND state IN ('pending','accepted') AND expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'EXPERT_HAS_OPEN_WORK' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER calls_guard_whatsapp_invitation BEFORE INSERT ON calls
  FOR EACH ROW EXECUTE FUNCTION guard_whatsapp_work();
CREATE TRIGGER whatsapp_invitation_guard BEFORE INSERT OR UPDATE OF state ON whatsapp_invitations
  FOR EACH ROW EXECUTE FUNCTION guard_whatsapp_work();
