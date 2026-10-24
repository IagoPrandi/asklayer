DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM whatsapp_workflow_sessions) OR EXISTS(SELECT 1 FROM whatsapp_control_notices)
    OR EXISTS(SELECT 1 FROM whatsapp_participation_events) OR EXISTS(SELECT 1 FROM whatsapp_invitations) THEN
    RAISE EXCEPTION 'Retain WhatsApp onboarding, consent and invitation evidence before rollback';
  END IF;
END $$;
DROP TRIGGER calls_guard_whatsapp_invitation ON calls;
DROP TABLE whatsapp_invitations;
DROP FUNCTION guard_whatsapp_work();
DROP TABLE whatsapp_participation_events;
ALTER TABLE whatsapp_workflow_sessions DROP CONSTRAINT whatsapp_workflow_prompt_fk;
DROP TABLE whatsapp_control_delivery_evidence;
DROP TABLE whatsapp_control_notices;
DROP TABLE whatsapp_workflow_sessions;
