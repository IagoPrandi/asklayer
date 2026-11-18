DO $$ BEGIN
  IF EXISTS (SELECT FROM expert_accounts) OR EXISTS (SELECT FROM expert_review_events)
    OR EXISTS (SELECT FROM expert_web_link_challenges)
    OR EXISTS (SELECT FROM whatsapp_participation_events WHERE origin = 'web')
    OR EXISTS (SELECT FROM experts WHERE review_status <> 'pending_review' OR review_note IS NOT NULL
      OR self_paused_at IS NOT NULL OR linkedin_url IS NOT NULL) THEN
    RAISE EXCEPTION 'EXPERT_PORTAL_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
DROP FUNCTION expert_is_eligible(uuid, text);
DROP FUNCTION expert_can_participate(uuid, text);
ALTER TABLE whatsapp_participation_events DROP CONSTRAINT whatsapp_participation_origin_input;
ALTER TABLE whatsapp_participation_events DROP COLUMN origin;
ALTER TABLE whatsapp_participation_events ALTER COLUMN input_event_id SET NOT NULL;
DROP TABLE expert_web_link_challenges;
DROP TABLE expert_review_events;
DROP FUNCTION expert_review_events_append_only();
DROP TABLE expert_accounts;
ALTER TABLE experts DROP COLUMN linkedin_url, DROP COLUMN self_paused_at, DROP COLUMN review_note, DROP COLUMN review_status;
