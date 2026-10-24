-- Preserve 020/021 and their Telegram backfill. Baileys never shares Cloud API namespaces.
CREATE TABLE baileys_accounts (
  namespace text PRIMARY KEY CHECK(namespace ~ '^baileys:[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
  account_jid text NOT NULL CHECK(account_jid ~ '^[0-9]+@(s\.whatsapp\.net|lid)$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION protect_baileys_account() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'A Baileys session account binding is immutable';
END $$;
CREATE TRIGGER baileys_account_immutable BEFORE UPDATE OR DELETE ON baileys_accounts
FOR EACH ROW EXECUTE FUNCTION protect_baileys_account();

CREATE FUNCTION validate_baileys_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel='whatsapp' AND NEW.business_account_id LIKE 'baileys:%' THEN
    IF NOT EXISTS(SELECT 1 FROM baileys_accounts WHERE namespace=NEW.business_account_id)
      OR NEW.external_user_id !~ '^[0-9]+@(s\.whatsapp\.net|lid)$' THEN
      RAISE EXCEPTION 'A Baileys identity requires a bound session and a canonical individual JID';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER channel_baileys_identity BEFORE INSERT ON expert_channel_identities
FOR EACH ROW EXECUTE FUNCTION validate_baileys_identity();

ALTER TABLE calls ALTER COLUMN channel_identity_id SET NOT NULL;
CREATE OR REPLACE FUNCTION pin_legacy_call_channel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.channel_identity_id IS DISTINCT FROM OLD.channel_identity_id THEN
      RAISE EXCEPTION 'A consultation channel is immutable';
    END IF;
    RETURN NEW;
  END IF;
  -- Every channel and future invitation acceptance must serialize on this same expert.
  PERFORM 1 FROM experts WHERE id=NEW.expert_id FOR UPDATE;
  IF NEW.channel_identity_id IS NULL THEN
    SELECT id INTO NEW.channel_identity_id FROM expert_channel_identities
      WHERE expert_id=NEW.expert_id AND channel='telegram' AND active;
  END IF;
  IF NOT EXISTS(SELECT 1 FROM expert_channel_identities
    WHERE id=NEW.channel_identity_id AND expert_id=NEW.expert_id AND active) THEN
    RAISE EXCEPTION 'Consultation channel is unavailable';
  END IF;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION sync_legacy_telegram_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NOT EXISTS(SELECT 1 FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id
    WHERE c.id=NEW.call_id AND i.expert_id=NEW.expert_id AND i.channel='telegram' AND i.business_account_id='legacy') THEN
    RAISE EXCEPTION 'Telegram mapping requires the pinned Telegram identity';
  END IF;
  INSERT INTO channel_message_mappings(identity_id,expert_id,external_message_id,call_id,source_message_id)
    SELECT channel_identity_id,NEW.expert_id,NEW.telegram_message_id::text,NEW.call_id,NEW.source_message_id
    FROM calls WHERE id=NEW.call_id;
  RETURN NEW;
END $$;

ALTER TABLE channel_link_challenges ADD COLUMN target_channel text NOT NULL DEFAULT 'whatsapp'
  CHECK(target_channel IN ('telegram','whatsapp'));
ALTER TABLE channel_link_challenges ADD COLUMN replace_identity_id uuid REFERENCES expert_channel_identities(id);

-- Private audit records contain identity references, never phone/JID, code, profile or wallet.
CREATE TABLE channel_identity_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expert_id uuid NOT NULL REFERENCES experts(id) ON DELETE CASCADE,
  source_identity_id uuid NOT NULL REFERENCES expert_channel_identities(id),
  target_identity_id uuid NOT NULL REFERENCES expert_channel_identities(id),
  kind text NOT NULL CHECK(kind IN ('linked','replaced','preferred')),
  challenge_id uuid REFERENCES channel_link_challenges(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION protect_channel_identity_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Channel identity events are append-only';
END $$;
CREATE TRIGGER channel_identity_event_immutable BEFORE UPDATE OR DELETE ON channel_identity_events
FOR EACH ROW EXECUTE FUNCTION protect_channel_identity_event();
