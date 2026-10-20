-- Refuse a rollback that would erase WhatsApp-only accounts or their identity evidence.
DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM experts WHERE telegram_user_id IS NULL)
    OR EXISTS(SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp') THEN
    RAISE EXCEPTION 'Channel migration rollback requires explicit account reconciliation';
  END IF;
END $$;
DROP TABLE channel_link_challenges;
DROP TRIGGER telegram_channel_mapping ON telegram_messages;
DROP FUNCTION sync_legacy_telegram_mapping();
DROP TABLE channel_message_mappings;
DROP TRIGGER calls_pin_channel ON calls;
DROP FUNCTION pin_legacy_call_channel();
ALTER TABLE calls DROP CONSTRAINT calls_channel_identity_fk, DROP COLUMN channel_identity_id;
DROP TRIGGER experts_telegram_identity ON experts;
DROP FUNCTION sync_legacy_telegram_identity();
DROP TABLE expert_channel_identities;
DROP FUNCTION protect_channel_destination();
ALTER TABLE experts DROP COLUMN preferred_channel, ALTER COLUMN telegram_user_id SET NOT NULL;
