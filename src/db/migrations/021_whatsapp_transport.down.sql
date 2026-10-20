DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM channel_outbox WHERE state IN ('sending','accepted','delivery_unknown')) THEN
    RAISE EXCEPTION 'Reconcile WhatsApp deliveries before transport rollback';
  END IF;
END $$;
DROP TABLE channel_delivery_evidence;
DROP TABLE channel_outbox;
DROP TABLE whatsapp_service_windows;
DROP TABLE channel_inbox_events;
