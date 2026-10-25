-- Existing calls retain their accepted status. New Telegram calls explicitly invite first.
ALTER TABLE calls ADD COLUMN invitation_pending boolean NOT NULL DEFAULT false;
ALTER TABLE calls ADD COLUMN invitation_expires_at timestamptz;

CREATE TABLE consultation_response_windows (
  question_id uuid PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  started_at timestamptz NOT NULL,
  deadline_at timestamptz NOT NULL,
  CHECK(deadline_at > started_at)
);
CREATE TABLE expert_answer_drafts (
  call_id uuid PRIMARY KEY REFERENCES calls(id) ON DELETE CASCADE,
  question_id uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  identity_id uuid NOT NULL REFERENCES expert_channel_identities(id),
  content text NOT NULL CHECK(length(content) BETWEEN 1 AND 4000),
  review_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE consultation_reminders (
  question_id uuid NOT NULL REFERENCES consultation_response_windows(question_id) ON DELETE CASCADE,
  percentage integer NOT NULL CHECK(percentage IN (50,80)),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(question_id,percentage)
);

-- Answered sessions still reserve the specialist. Do not close historical work implicitly.
CREATE OR REPLACE FUNCTION guard_whatsapp_work() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM 1 FROM experts WHERE id=NEW.expert_id FOR UPDATE;
  IF TG_TABLE_NAME='calls' THEN
    IF NEW.status<>'closed' AND (EXISTS(SELECT 1 FROM calls WHERE expert_id=NEW.expert_id AND status<>'closed' AND id<>NEW.id)
      OR EXISTS(SELECT 1 FROM whatsapp_invitations WHERE expert_id=NEW.expert_id
        AND state IN ('pending','accepted') AND expires_at>clock_timestamp())) THEN
      RAISE EXCEPTION 'EXPERT_HAS_OPEN_WORK' USING ERRCODE='23505';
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

ALTER TABLE telegram_notices DROP CONSTRAINT telegram_notices_status_check;
ALTER TABLE telegram_notices ADD CONSTRAINT telegram_notices_status_check
  CHECK(status IN ('pending','sending','sent','uncertain','cancelled'));
