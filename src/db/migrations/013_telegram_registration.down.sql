-- Do not silently destroy private profiles, drafts or their audit history.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM expert_registration_drafts)
     OR EXISTS (SELECT 1 FROM expert_profile_events)
     OR EXISTS (SELECT 1 FROM experts WHERE education IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL) THEN
    RAISE EXCEPTION 'TELEGRAM_REGISTRATION_ROLLBACK_REQUIRES_PROFILE_REMOVAL';
  END IF;
END $$;

DROP TABLE expert_profile_events;
DROP TABLE expert_registration_drafts;
ALTER TABLE experts DROP COLUMN education, DROP COLUMN email,
  DROP COLUMN phone, DROP COLUMN profile_updated_at;
