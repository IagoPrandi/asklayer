DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM expert_answer_drafts) OR EXISTS(SELECT 1 FROM consultation_response_windows)
    OR EXISTS(SELECT 1 FROM calls WHERE invitation_pending) OR EXISTS(SELECT 1 FROM telegram_notices WHERE status='cancelled') THEN
    RAISE EXCEPTION 'Retain session, draft and response-window evidence before rollback';
  END IF;
END $$;
-- Restore the previous guard from 024 before dropping the new session contract.
CREATE OR REPLACE FUNCTION guard_whatsapp_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM experts WHERE id=NEW.expert_id FOR UPDATE;
  IF TG_TABLE_NAME='calls' THEN
    IF EXISTS(SELECT 1 FROM whatsapp_invitations WHERE expert_id=NEW.expert_id
      AND state IN ('pending','accepted') AND expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'EXPERT_HAS_PENDING_INVITATION' USING ERRCODE='23505';
    END IF;
  ELSIF NEW.state IN ('pending','accepted') THEN
    IF EXISTS(SELECT 1 FROM calls WHERE expert_id=NEW.expert_id AND status<>'closed')
      OR EXISTS(SELECT 1 FROM whatsapp_invitations WHERE expert_id=NEW.expert_id AND id<>NEW.id
        AND state IN ('pending','accepted') AND expires_at>clock_timestamp()) THEN
      RAISE EXCEPTION 'EXPERT_HAS_OPEN_WORK' USING ERRCODE='23505';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DROP TABLE consultation_reminders;
DROP TABLE expert_answer_drafts;
DROP TABLE consultation_response_windows;
ALTER TABLE calls DROP COLUMN invitation_pending, DROP COLUMN invitation_expires_at;

ALTER TABLE telegram_notices DROP CONSTRAINT telegram_notices_status_check;
ALTER TABLE telegram_notices ADD CONSTRAINT telegram_notices_status_check
  CHECK(status IN ('pending','sending','sent','uncertain'));
