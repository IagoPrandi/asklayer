CREATE TABLE expert_pre_registrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  full_name text NOT NULL CHECK (char_length(full_name) BETWEEN 2 AND 120),
  email text NOT NULL UNIQUE CHECK (email = lower(btrim(email)) AND char_length(email) <= 254),
  specialty text NOT NULL CHECK (specialty IN ('b2b_saas','retail_operations','logistics','other')),
  other_specialty text NOT NULL DEFAULT '',
  experience text NOT NULL CHECK (experience IN ('under_3','3_5','6_10','11_20','over_20')),
  linkedin text NOT NULL DEFAULT '',
  consent_version text NOT NULL,
  consent_at timestamptz NOT NULL DEFAULT now(),
  copy_version text NOT NULL,
  source text NOT NULL CHECK (source IN ('direct','linkedin','telegram','community','referral')),
  status text NOT NULL DEFAULT 'pending_review' CHECK (status IN ('pending_review','in_review','needs_information','approved','rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  CHECK ((specialty = 'other' AND char_length(other_specialty) BETWEEN 2 AND 120) OR (specialty <> 'other' AND other_specialty = ''))
);
CREATE INDEX expert_pre_registrations_expiry ON expert_pre_registrations(expires_at);
CREATE TABLE expert_pre_registration_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  registration_id uuid NOT NULL REFERENCES expert_pre_registrations(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('in_review','needs_information','approved','rejected')),
  reviewer text NOT NULL CHECK (char_length(btrim(reviewer)) > 0),
  justification text NOT NULL CHECK (char_length(btrim(justification)) > 0),
  evaluated boolean NOT NULL,
  validated boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (status <> 'approved' OR (evaluated AND validated))
);
CREATE FUNCTION guard_expert_pre_registration_review() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' AND NEW.status <> 'pending_review' THEN
    RAISE EXCEPTION 'Pre-registration must start pending review';
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status AND NOT EXISTS (
    SELECT 1 FROM expert_pre_registration_reviews WHERE registration_id = NEW.id AND status = NEW.status
      AND (NEW.status <> 'approved' OR (evaluated AND validated))
  ) THEN RAISE EXCEPTION 'A recorded review is required'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER expert_pre_registration_review_guard BEFORE INSERT OR UPDATE ON expert_pre_registrations
  FOR EACH ROW EXECUTE FUNCTION guard_expert_pre_registration_review();
CREATE TABLE expert_pre_registration_requests (
  idempotency_key uuid PRIMARY KEY,
  payload_hash text NOT NULL,
  registration_id uuid NOT NULL REFERENCES expert_pre_registrations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE expert_landing_rate_limits (
  bucket text PRIMARY KEY,
  attempts integer NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE TABLE expert_landing_metrics (
  day date NOT NULL DEFAULT CURRENT_DATE,
  event text NOT NULL CHECK (event IN ('landing_view','waitlist_cta_click','waitlist_form_start','waitlist_submit_attempt','waitlist_submit_success','waitlist_submit_error')),
  source text NOT NULL CHECK (source IN ('direct','linkedin','telegram','community','referral')),
  outcome text NOT NULL CHECK (outcome IN ('ok','validation','rate_limit','persistence')),
  copy_version text NOT NULL,
  count bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (day,event,source,outcome,copy_version)
);
