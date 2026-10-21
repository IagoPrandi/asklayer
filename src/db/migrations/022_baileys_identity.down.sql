-- Refuse to discard account bindings or authenticated identity changes.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM baileys_accounts) OR EXISTS(SELECT 1 FROM channel_identity_events)
    OR EXISTS(SELECT 1 FROM channel_link_challenges WHERE target_channel<>'whatsapp' OR replace_identity_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Baileys identity rollback requires explicit reconciliation';
  END IF;
END $$;
DROP TABLE channel_identity_events;
DROP FUNCTION protect_channel_identity_event();
ALTER TABLE calls ALTER COLUMN channel_identity_id DROP NOT NULL;
CREATE OR REPLACE FUNCTION pin_legacy_call_channel() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='UPDATE' THEN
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
ALTER TABLE channel_link_challenges DROP COLUMN replace_identity_id, DROP COLUMN target_channel;
CREATE OR REPLACE FUNCTION sync_legacy_telegram_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO channel_message_mappings(identity_id,expert_id,external_message_id,call_id,source_message_id)
    SELECT channel_identity_id,NEW.expert_id,NEW.telegram_message_id::text,NEW.call_id,NEW.source_message_id
    FROM calls WHERE id=NEW.call_id;
  RETURN NEW;
END $$;
DROP TRIGGER channel_baileys_identity ON expert_channel_identities;
DROP FUNCTION validate_baileys_identity();
DROP TABLE baileys_accounts;
DROP FUNCTION protect_baileys_account();
