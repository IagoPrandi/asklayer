DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM whatsapp_consultation_outputs) OR EXISTS(SELECT 1 FROM calls WHERE whatsapp_invitation_id IS NOT NULL)
    OR EXISTS(SELECT 1 FROM whatsapp_invitations WHERE billing='paid' OR state='consumed')
    OR EXISTS(SELECT 1 FROM whatsapp_workflow_sessions WHERE kind='charge_on')
    OR EXISTS(SELECT 1 FROM whatsapp_participation_events WHERE kind IN ('charge_on','wallet_updated')) THEN
    RAISE EXCEPTION 'Retain WhatsApp consultation and financial evidence before rollback';
  END IF;
END $$;
ALTER TABLE whatsapp_workflow_sessions DROP CONSTRAINT whatsapp_workflow_sessions_kind_check;
ALTER TABLE whatsapp_workflow_sessions ADD CONSTRAINT whatsapp_workflow_sessions_kind_check CHECK(kind IN ('registration','consent','charge'));
ALTER TABLE whatsapp_participation_events DROP CONSTRAINT whatsapp_participation_events_kind_check;
ALTER TABLE whatsapp_participation_events ADD CONSTRAINT whatsapp_participation_events_kind_check CHECK(kind IN ('registered','profile_updated','opt_in','stop','charge_off'));
DROP TABLE whatsapp_operations;
DROP TABLE whatsapp_feedback_receipts;
ALTER TABLE channel_outbox DROP COLUMN accepted_at;
ALTER TABLE channel_inbox_events DROP COLUMN answer_message_id;
DROP TABLE whatsapp_consultation_outputs;
DROP TRIGGER whatsapp_consultation_guard ON calls;
DROP FUNCTION validate_whatsapp_consultation();
ALTER TABLE calls DROP COLUMN whatsapp_invitation_id;
ALTER TABLE whatsapp_invitations DROP COLUMN billing;
-- Refuse rollback when consumed invitations exist; never erase acceptance evidence.
ALTER TABLE whatsapp_invitations DROP CONSTRAINT whatsapp_invitations_state_check;
ALTER TABLE whatsapp_invitations ADD CONSTRAINT whatsapp_invitations_state_check
  CHECK(state IN ('pending','accepted','expired','cancelled','invalidated'));
