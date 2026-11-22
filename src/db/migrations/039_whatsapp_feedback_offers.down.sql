DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM whatsapp_feedback_offers) THEN
    RAISE EXCEPTION 'WHATSAPP_FEEDBACK_OFFER_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
ALTER TABLE channel_outbox DROP COLUMN feedback_retry_at;
ALTER TABLE whatsapp_consultation_outputs DROP COLUMN feedback_retry_at;
DROP TABLE whatsapp_feedback_offers;
