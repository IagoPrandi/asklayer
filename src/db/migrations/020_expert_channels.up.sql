-- Additive channel foundation. Legacy Telegram rows remain authoritative during migration.
ALTER TABLE experts ALTER COLUMN telegram_user_id DROP NOT NULL;
ALTER TABLE experts ADD COLUMN preferred_channel text NOT NULL DEFAULT 'telegram'
  CHECK (preferred_channel IN ('telegram','whatsapp'));

CREATE TABLE expert_channel_identities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('telegram','whatsapp')),
  business_account_id text NOT NULL CHECK (length(business_account_id) BETWEEN 1 AND 256),
  external_user_id text NOT NULL CHECK (length(external_user_id) BETWEEN 1 AND 256),
  active boolean NOT NULL DEFAULT true,
  verified_at timestamptz NOT NULL DEFAULT now(),
  invitation_consent_at timestamptz,
  consent_version text,
  UNIQUE(channel,business_account_id,external_user_id),
  UNIQUE(id,expert_id),
  CHECK ((invitation_consent_at IS NULL) = (consent_version IS NULL))
);
CREATE UNIQUE INDEX expert_channel_active_idx ON expert_channel_identities(expert_id,channel) WHERE active;
CREATE FUNCTION protect_channel_destination() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.expert_id,NEW.channel,NEW.business_account_id,NEW.external_user_id,NEW.verified_at)
    IS DISTINCT FROM (OLD.expert_id,OLD.channel,OLD.business_account_id,OLD.external_user_id,OLD.verified_at) THEN
    RAISE EXCEPTION 'A verified channel destination is immutable; link a new identity instead';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER channel_destination_immutable BEFORE UPDATE ON expert_channel_identities
FOR EACH ROW EXECUTE FUNCTION protect_channel_destination();

-- Telegram's legacy installation has one bot. No fictitious WhatsApp/Telegram IDs.
INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
SELECT id,'telegram','legacy',telegram_user_id::text FROM experts WHERE telegram_user_id IS NOT NULL;

CREATE FUNCTION sync_legacy_telegram_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.telegram_user_id IS NOT DISTINCT FROM NEW.telegram_user_id THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.telegram_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'Telegram identity replacement requires an authenticated channel migration';
  END IF;
  IF NEW.telegram_user_id IS NOT NULL THEN
    INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
    VALUES(NEW.id,'telegram','legacy',NEW.telegram_user_id::text);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER experts_telegram_identity AFTER INSERT OR UPDATE OF telegram_user_id ON experts
FOR EACH ROW EXECUTE FUNCTION sync_legacy_telegram_identity();

ALTER TABLE calls ADD COLUMN channel_identity_id uuid;
UPDATE calls c SET channel_identity_id=i.id FROM expert_channel_identities i
WHERE i.expert_id=c.expert_id AND i.channel='telegram';
ALTER TABLE calls ADD CONSTRAINT calls_channel_identity_fk FOREIGN KEY(channel_identity_id,expert_id)
  REFERENCES expert_channel_identities(id,expert_id);

-- Until M3/M4, legacy consultation creation accepts only active Telegram accounts.
CREATE FUNCTION pin_legacy_call_channel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.channel_identity_id IS DISTINCT FROM OLD.channel_identity_id THEN
      RAISE EXCEPTION 'A consultation channel is immutable';
    END IF;
    RETURN NEW;
  END IF;
  IF NEW.channel_identity_id IS NULL THEN
    SELECT id INTO NEW.channel_identity_id FROM expert_channel_identities
      WHERE expert_id=NEW.expert_id AND channel='telegram' AND active;
  END IF;
  IF NEW.channel_identity_id IS NULL THEN RAISE EXCEPTION 'Consultation channel is unavailable'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER calls_pin_channel BEFORE INSERT OR UPDATE OF channel_identity_id ON calls
FOR EACH ROW EXECUTE FUNCTION pin_legacy_call_channel();

CREATE TABLE channel_message_mappings (
  identity_id uuid NOT NULL,
  expert_id uuid NOT NULL,
  external_message_id text NOT NULL,
  call_id uuid NOT NULL,
  source_message_id uuid NOT NULL,
  purpose text NOT NULL DEFAULT 'question' CHECK(purpose='question'),
  PRIMARY KEY(identity_id,external_message_id),
  FOREIGN KEY(identity_id,expert_id) REFERENCES expert_channel_identities(id,expert_id),
  FOREIGN KEY(call_id,expert_id) REFERENCES calls(id,expert_id) ON DELETE CASCADE,
  FOREIGN KEY(source_message_id,call_id) REFERENCES messages(id,call_id) ON DELETE CASCADE
);
-- Paid Telegram retries legitimately have multiple external messages for the same domain question.
CREATE INDEX channel_message_source_idx ON channel_message_mappings(source_message_id);
INSERT INTO channel_message_mappings(identity_id,expert_id,external_message_id,call_id,source_message_id)
SELECT i.id,t.expert_id,t.telegram_message_id::text,t.call_id,t.source_message_id
FROM telegram_messages t JOIN expert_channel_identities i ON i.expert_id=t.expert_id AND i.channel='telegram';
CREATE FUNCTION sync_legacy_telegram_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO channel_message_mappings(identity_id,expert_id,external_message_id,call_id,source_message_id)
  SELECT channel_identity_id,NEW.expert_id,NEW.telegram_message_id::text,NEW.call_id,NEW.source_message_id
    FROM calls WHERE id=NEW.call_id;
  RETURN NEW;
END $$;
CREATE TRIGGER telegram_channel_mapping AFTER INSERT ON telegram_messages
FOR EACH ROW EXECUTE FUNCTION sync_legacy_telegram_mapping();

CREATE TABLE channel_link_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_identity_id uuid NOT NULL REFERENCES expert_channel_identities(id) ON DELETE CASCADE,
  code_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL DEFAULT (now()+interval '10 minutes'),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
  destination_account_id text,
  destination_user_id text,
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','claimed','consumed','revoked')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((destination_account_id IS NULL) = (destination_user_id IS NULL))
);
CREATE INDEX channel_link_source_idx ON channel_link_challenges(source_identity_id,state);
