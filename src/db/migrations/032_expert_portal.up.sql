-- PRD-21 M21.5: specialist portal. Review status for every specialist, the web account of a specialist,
-- the code that proves a WhatsApp number from the web, and the single eligibility rule used by the catalog and invitations.

ALTER TABLE experts
  ADD COLUMN review_status text NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('pending_review', 'approved', 'needs_information', 'suspended')),
  ADD COLUMN review_note text CHECK (review_note IS NULL OR char_length(review_note) BETWEEN 1 AND 1000),
  ADD COLUMN self_paused_at timestamptz,
  ADD COLUMN linkedin_url text CHECK (linkedin_url IS NULL OR
    (char_length(linkedin_url) <= 500 AND linkedin_url ~ '^https://(www\.)?linkedin\.com/in/[^/\s?#]+/?$'));

-- One web account per specialist and one specialist per web account. Created only by the worker, after the WhatsApp
-- number proved by the code belongs to the person who started the link.
CREATE TABLE expert_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL UNIQUE REFERENCES "user"(id) ON DELETE RESTRICT,
  expert_id uuid NOT NULL UNIQUE REFERENCES experts(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

-- Append-only history of a specialist's review and participation status. Rows are never changed or removed.
CREATE TABLE expert_review_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('linked', 'claimed', 'submitted', 'paused', 'resumed',
    'approved', 'needs_information', 'suspended', 'reactivated')),
  actor text NOT NULL CHECK (actor IN ('expert', 'admin', 'system')),
  from_status text CHECK (from_status IN ('pending_review', 'approved', 'needs_information', 'suspended')),
  to_status text CHECK (to_status IN ('pending_review', 'approved', 'needs_information', 'suspended')),
  note text CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX expert_review_events_expert_idx ON expert_review_events (expert_id, created_at);
CREATE FUNCTION expert_review_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'expert_review_events is append-only';
END $$;
CREATE TRIGGER expert_review_events_append_only BEFORE UPDATE OR DELETE ON expert_review_events
  FOR EACH ROW EXECUTE FUNCTION expert_review_events_append_only();

-- A link started on the web. Only the hash of the code is stored; the code expires in 10 minutes, tolerates five
-- messages and is used once. The worker resolves it when the code arrives from WhatsApp.
CREATE TABLE expert_web_link_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE CHECK (code_hash ~ '^[a-f0-9]{64}$'),
  account_hint text NOT NULL CHECK (char_length(account_hint) BETWEEN 1 AND 100),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'claimed', 'consumed', 'revoked')),
  expires_at timestamptz NOT NULL DEFAULT clock_timestamp() + interval '10 minutes',
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  destination_account_id text,
  destination_user_id text,
  expert_id uuid REFERENCES experts(id) ON DELETE RESTRICT,
  outcome text CHECK (outcome IN ('linked', 'claimed', 'conflict')),
  conflict_code text CHECK (conflict_code IS NULL OR conflict_code IN
    ('number_linked_elsewhere', 'account_already_linked', 'identity_inactive')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  resolved_at timestamptz,
  CHECK ((destination_account_id IS NULL) = (destination_user_id IS NULL)),
  CHECK ((state = 'consumed') = COALESCE(outcome IN ('linked', 'claimed'), false)),
  CHECK (COALESCE(outcome IN ('linked', 'claimed'), false) = (expert_id IS NOT NULL)),
  CHECK ((outcome IS NOT DISTINCT FROM 'conflict') = (conflict_code IS NOT NULL))
);
CREATE UNIQUE INDEX expert_web_link_one_open_idx ON expert_web_link_challenges (user_id) WHERE state IN ('pending', 'claimed');
CREATE INDEX expert_web_link_user_idx ON expert_web_link_challenges (user_id, created_at DESC);

-- Participation recorded from the web has no WhatsApp message behind it.
ALTER TABLE whatsapp_participation_events ALTER COLUMN input_event_id DROP NOT NULL;
ALTER TABLE whatsapp_participation_events ADD COLUMN origin text NOT NULL DEFAULT 'whatsapp' CHECK (origin IN ('whatsapp', 'web'));
ALTER TABLE whatsapp_participation_events ADD CONSTRAINT whatsapp_participation_origin_input
  CHECK ((origin = 'whatsapp') = (input_event_id IS NOT NULL));

-- The one rule for "may receive consultations through the pinned WhatsApp account". Everything except the billing mode
-- lives in expert_can_participate; expert_is_eligible adds the free-release condition (charges off). Invitations and the
-- catalog call these functions, so no caller restates the rule.
CREATE FUNCTION expert_can_participate(p_expert_id uuid, p_namespace text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM experts e
    JOIN expert_channel_identities i ON i.expert_id = e.id
    WHERE e.id = p_expert_id
      AND e.preferred_channel = 'whatsapp'
      AND e.review_status <> 'suspended'
      AND e.self_paused_at IS NULL
      AND e.profile_updated_at IS NOT NULL
      AND char_length(btrim(e.name)) > 0 AND char_length(btrim(e.specialty)) > 0
      AND char_length(btrim(e.education)) > 0 AND char_length(btrim(e.email)) > 0 AND char_length(btrim(e.phone)) > 0
      AND i.channel = 'whatsapp' AND i.business_account_id = p_namespace AND i.active
      AND i.invitation_consent_at IS NOT NULL AND i.consent_version = 'whatsapp-participation-1'
  )
$$;
CREATE FUNCTION expert_is_eligible(p_expert_id uuid, p_namespace text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT expert_can_participate(p_expert_id, p_namespace)
    AND EXISTS (SELECT 1 FROM experts e WHERE e.id = p_expert_id AND NOT e.charges)
$$;
-- Callable only by the roles that the install* functions grant (portal, API, worker), never by PUBLIC.
REVOKE ALL ON FUNCTION expert_can_participate(uuid, text), expert_is_eligible(uuid, text) FROM PUBLIC;
