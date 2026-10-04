-- Expert identity and charging preferences. Every existing expert stays anonymous
-- (hidden, no window) and keeps charging on; nobody is exposed by migration.
CREATE TYPE identity_disclosure AS ENUM ('hidden', 'name', 'name_and_contact');

-- Single alias implementation for the backfill below and for every later insert.
-- Probes the whole space from a random start and fails explicitly when it is full.
-- The transaction lock serializes generators so concurrent inserts see each other.
CREATE FUNCTION expert_alias_generate(adjectives text[], nouns text[]) RETURNS text
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  noun_count integer := coalesce(array_length(nouns, 1), 0);
  total integer := coalesce(array_length(adjectives, 1), 0) * coalesce(array_length(nouns, 1), 0);
  start_index integer;
  candidate text;
BEGIN
  PERFORM pg_advisory_xact_lock(1984021111);
  IF total = 0 THEN
    RAISE EXCEPTION 'EXPERT_ALIAS_SPACE_EXHAUSTED' USING ERRCODE = 'P0001';
  END IF;
  start_index := floor(random() * total)::integer;
  FOR offset_index IN 0 .. total - 1 LOOP
    candidate := adjectives[((start_index + offset_index) % total) / noun_count + 1]
      || ' ' || nouns[((start_index + offset_index) % total) % noun_count + 1];
    IF NOT EXISTS (SELECT 1 FROM experts WHERE lower(alias) = lower(candidate)) THEN
      RETURN candidate;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'EXPERT_ALIAS_SPACE_EXHAUSTED' USING ERRCODE = 'P0001';
END $$;

-- Common adjectives and animals only: no given names, no relation to the expert.
CREATE FUNCTION expert_alias_generate() RETURNS text
LANGUAGE sql VOLATILE AS $$
  SELECT expert_alias_generate(
    ARRAY['Agile','Ashen','Azure','Bold','Breezy','Brisk','Calm','Candid','Clever','Cobalt',
      'Cosmic','Crimson','Daring','Deft','Eager','Emerald','Fearless','Fleet','Frosty','Gentle',
      'Gilded','Golden','Granite','Hardy','Humble','Icy','Jolly','Keen','Kind','Lively',
      'Loyal','Lucid','Lunar','Mellow','Mighty','Modest','Nimble','Noble','Placid','Polar',
      'Quick','Quiet','Radiant','Rapid','Russet','Scarlet','Serene','Silent','Silver','Sleek',
      'Solar','Steady','Stellar','Stoic','Sturdy','Swift','Tidal','Tranquil','Valiant','Velvet',
      'Verdant','Vivid','Wise','Witty'],
    ARRAY['Albatross','Antelope','Badger','Beaver','Bison','Bobcat','Buffalo','Caribou','Cheetah','Condor',
      'Cormorant','Coyote','Crane','Dolphin','Egret','Falcon','Ferret','Finch','Gazelle','Gecko',
      'Gull','Hare','Hawk','Hedgehog','Heron','Ibex','Ibis','Jackal','Jaguar','Kestrel',
      'Koala','Lark','Lemur','Leopard','Llama','Lynx','Magpie','Manatee','Marmot','Marten',
      'Mink','Moose','Narwhal','Newt','Ocelot','Orca','Osprey','Otter','Owl','Panda',
      'Pelican','Penguin','Petrel','Plover','Puffin','Quail','Seal','Sparrow','Stoat','Swan',
      'Tapir','Toucan','Walrus','Wombat'])
$$;

ALTER TABLE experts
  ADD COLUMN alias text CHECK (alias ~ '^[A-Z][a-z]+ [A-Z][a-z]+$'),
  ADD COLUMN contact text CHECK (
    contact IS NULL OR (char_length(contact) BETWEEN 3 AND 200 AND contact ~ '^[!-~]+$')
  ),
  ADD COLUMN contact_updated_at timestamptz,
  ADD COLUMN identity_disclosure identity_disclosure NOT NULL DEFAULT 'hidden',
  ADD COLUMN identity_window_expires_at timestamptz,
  ADD COLUMN identity_window_id uuid,
  ADD COLUMN charges boolean NOT NULL DEFAULT true,
  ADD COLUMN preferences_updated_at timestamptz;

CREATE UNIQUE INDEX experts_alias_lower_idx ON experts (lower(alias));

-- One statement per row keeps the backfill independent of statement visibility rules.
DO $$
DECLARE expert_row record;
BEGIN
  FOR expert_row IN SELECT id FROM experts ORDER BY id LOOP
    UPDATE experts SET alias = expert_alias_generate() WHERE id = expert_row.id;
  END LOOP;
END $$;

ALTER TABLE experts
  ALTER COLUMN alias SET DEFAULT expert_alias_generate(),
  ALTER COLUMN alias SET NOT NULL;

ALTER TABLE calls
  ADD COLUMN identity_override identity_disclosure,
  ADD COLUMN charges_override boolean;

CREATE TABLE expert_identity_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  starts_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  expired_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, expert_id),
  CHECK (expires_at > starts_at)
);
CREATE UNIQUE INDEX expert_identity_windows_one_open_idx
  ON expert_identity_windows (expert_id) WHERE expired_at IS NULL;

-- The current window is the expert's only unmaterialized window. Disclosure can
-- differ from hidden only while such a window exists (D1, D8).
ALTER TABLE experts
  ADD CONSTRAINT experts_identity_window_fk
    FOREIGN KEY (identity_window_id, id) REFERENCES expert_identity_windows (id, expert_id),
  ADD CONSTRAINT experts_identity_window_check
    CHECK ((identity_window_id IS NULL) = (identity_window_expires_at IS NULL)),
  ADD CONSTRAINT experts_identity_hidden_without_window_check
    CHECK (identity_window_id IS NOT NULL OR identity_disclosure = 'hidden');

-- Terms are copied from configuration when the request is created; the expert
-- never supplies them. A request is credited only by a matching finalized transaction.
CREATE TABLE expert_identity_payment_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  payer_wallet text NOT NULL,
  reference text NOT NULL UNIQUE,
  mint text NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  destination_owner text NOT NULL,
  period_seconds integer NOT NULL CHECK (period_seconds BETWEEN 1 AND 31536000),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'credited', 'expired')),
  request_expires_at timestamptz NOT NULL,
  tx_blockhash text,
  tx_last_valid_block_height bigint,
  tx_message text,
  signature text UNIQUE,
  window_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  credited_at timestamptz,
  UNIQUE (id, expert_id),
  FOREIGN KEY (window_id, expert_id) REFERENCES expert_identity_windows (id, expert_id),
  CHECK ((status = 'credited') = (signature IS NOT NULL)),
  CHECK ((status = 'credited') = (window_id IS NOT NULL)),
  CHECK ((status = 'credited') = (credited_at IS NOT NULL)),
  CHECK (num_nulls(tx_blockhash, tx_last_valid_block_height, tx_message) IN (0, 3))
);
CREATE UNIQUE INDEX expert_identity_payment_requests_one_pending_idx
  ON expert_identity_payment_requests (expert_id) WHERE status = 'pending';

-- Consent trail. Contact content is never recorded, only set/cleared (D15).
CREATE TABLE expert_preference_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE RESTRICT,
  call_id uuid,
  setting text NOT NULL CHECK (setting IN ('identity', 'charges', 'contact', 'identity_window')),
  old_value text,
  new_value text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('expert', 'system')),
  telegram_update_id bigint UNIQUE,
  window_id uuid,
  payment_request_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (call_id, expert_id) REFERENCES calls (id, expert_id),
  FOREIGN KEY (window_id, expert_id) REFERENCES expert_identity_windows (id, expert_id),
  FOREIGN KEY (payment_request_id, expert_id) REFERENCES expert_identity_payment_requests (id, expert_id),
  CHECK (setting <> 'identity' OR (
    new_value IN ('hidden', 'name', 'name_and_contact', 'default')
    AND (old_value IS NULL OR old_value IN ('hidden', 'name', 'name_and_contact', 'default')))),
  CHECK (setting <> 'charges' OR (
    new_value IN ('on', 'off', 'default') AND (old_value IS NULL OR old_value IN ('on', 'off', 'default')))),
  CHECK (setting <> 'contact' OR (
    call_id IS NULL AND new_value IN ('set', 'cleared') AND (old_value IS NULL OR old_value IN ('set', 'cleared')))),
  CHECK (setting <> 'identity_window' OR (
    call_id IS NULL AND old_value IS NULL
    AND (new_value IN ('started', 'extended', 'expired') OR new_value ~ '^rejected:[A-Z_]{1,60}$')))
);
CREATE INDEX expert_preference_events_expert_idx ON expert_preference_events (expert_id, id);
-- Each window expires once and each request is credited once, even under retries.
CREATE UNIQUE INDEX expert_preference_events_window_expired_idx ON expert_preference_events (window_id)
  WHERE setting = 'identity_window' AND new_value = 'expired';
CREATE UNIQUE INDEX expert_preference_events_request_credit_idx ON expert_preference_events (payment_request_id)
  WHERE setting = 'identity_window' AND new_value IN ('started', 'extended');
CREATE UNIQUE INDEX expert_preference_events_request_rejection_idx ON expert_preference_events (payment_request_id, new_value)
  WHERE setting = 'identity_window' AND new_value LIKE 'rejected:%';

CREATE FUNCTION expert_preference_events_append_only() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'expert_preference_events is append-only';
END $$;
CREATE TRIGGER expert_preference_events_append_only
  BEFORE UPDATE OR DELETE ON expert_preference_events
  FOR EACH ROW EXECUTE FUNCTION expert_preference_events_append_only();
