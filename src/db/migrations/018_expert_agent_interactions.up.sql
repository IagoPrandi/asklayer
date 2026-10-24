-- Existing private education and identity preferences are deliberately untouched.
CREATE TABLE expert_professional_profiles (
  expert_id uuid PRIMARY KEY REFERENCES experts(id) ON DELETE CASCADE,
  draft jsonb NOT NULL DEFAULT '{}', published jsonb NOT NULL DEFAULT '{}',
  version integer NOT NULL DEFAULT 1, previewed_version integer, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE professional_profile_events (
  id bigserial PRIMARY KEY, expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE CASCADE,
  version integer NOT NULL, action text NOT NULL, fields text[] NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE investigations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), owner_hash text NOT NULL,
  request_id uuid NOT NULL, input_hash text NOT NULL, objective text NOT NULL, dossier jsonb NOT NULL,
  state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','active','paused','completed','cancelled')),
  version integer NOT NULL DEFAULT 1, max_rounds integer NOT NULL CHECK (max_rounds BETWEEN 1 AND 100),
  wait_until timestamptz NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_hash, request_id)
);
ALTER TABLE calls ADD COLUMN investigation_id uuid REFERENCES investigations(id) ON DELETE RESTRICT;
CREATE INDEX calls_investigation_idx ON calls(investigation_id);
CREATE TABLE privacy_inspections (
  id uuid PRIMARY KEY, policy text NOT NULL, digest text NOT NULL, content_digest text,
  purpose text NOT NULL, message_id uuid REFERENCES messages(id) ON DELETE CASCADE,
  investigation_id uuid REFERENCES investigations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE call_escrows ADD COLUMN privacy_inspection_id uuid REFERENCES privacy_inspections(id);
ALTER TABLE messages ADD COLUMN version integer NOT NULL DEFAULT 1;
CREATE TABLE investigation_operations (
  investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  request_id uuid NOT NULL, fingerprint text NOT NULL, call_id uuid NOT NULL REFERENCES calls(id) ON DELETE CASCADE,
  message_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE, PRIMARY KEY(investigation_id,request_id)
);
CREATE TABLE answer_feedback (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), investigation_id uuid NOT NULL REFERENCES investigations(id) ON DELETE CASCADE,
  answer_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE, answer_version integer NOT NULL,
  question_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  origin text NOT NULL CHECK (origin IN ('agent','user')), request_id uuid NOT NULL,
  version integer NOT NULL DEFAULT 1,
  input_hash text NOT NULL, assessment jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(investigation_id,request_id), UNIQUE(answer_id,origin,version)
);
CREATE TABLE feedback_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), feedback_id uuid NOT NULL REFERENCES answer_feedback(id) ON DELETE CASCADE,
  request_id uuid NOT NULL UNIQUE, input_hash text NOT NULL, content text NOT NULL,
  inspection_id uuid NOT NULL REFERENCES privacy_inspections(id),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','delivered','failed','delivery_unknown')),
  attempt_count integer NOT NULL DEFAULT 0, claimed_at timestamptz, delivered_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_history_idx ON messages(call_id,created_at,id);
CREATE TABLE free_question_deliveries (
  message_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','delivered','delivery_unknown')),
  telegram_message_id bigint, claimed_at timestamptz, delivered_at timestamptz
);
