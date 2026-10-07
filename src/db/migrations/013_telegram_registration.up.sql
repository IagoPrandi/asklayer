-- Private, self-declared profile data. Existing experts and preferences stay intact.
ALTER TABLE experts
  ADD COLUMN education text CHECK (char_length(education) BETWEEN 1 AND 1000),
  ADD COLUMN email text CHECK (char_length(email) BETWEEN 3 AND 200),
  ADD COLUMN phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  ADD COLUMN profile_updated_at timestamptz;

-- A draft is not an expert and cannot receive calls. Only confirmation activates it.
CREATE TABLE expert_registration_drafts (
  telegram_user_id bigint PRIMARY KEY CHECK (telegram_user_id > 0),
  step smallint NOT NULL DEFAULT 0 CHECK (step BETWEEN 0 AND 5),
  name text CHECK (char_length(name) BETWEEN 1 AND 120),
  specialty text CHECK (char_length(specialty) BETWEEN 1 AND 120),
  education text CHECK (char_length(education) BETWEEN 1 AND 1000),
  email text CHECK (char_length(email) BETWEEN 3 AND 200),
  phone text CHECK (phone ~ '^\+[1-9][0-9]{7,14}$'),
  last_message_id bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (step < 1 OR name IS NOT NULL),
  CHECK (step < 2 OR specialty IS NOT NULL),
  CHECK (step < 3 OR education IS NOT NULL),
  CHECK (step < 4 OR email IS NOT NULL),
  CHECK (step < 5 OR phone IS NOT NULL)
);

-- Audit operations without copying names, education or contact details.
CREATE TABLE expert_profile_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  telegram_update_id bigint NOT NULL UNIQUE REFERENCES telegram_updates(telegram_update_id),
  action text NOT NULL CHECK (action IN ('created', 'updated')),
  created_at timestamptz NOT NULL DEFAULT now()
);
