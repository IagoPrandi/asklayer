DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM channel_inbox_events WHERE business_account_id LIKE 'baileys:%')
    OR EXISTS(SELECT 1 FROM channel_outbox o JOIN expert_channel_identities i ON i.id=o.identity_id
      WHERE i.business_account_id LIKE 'baileys:%') THEN
    RAISE EXCEPTION 'Retain Baileys transport evidence before rollback';
  END IF;
END $$;
DROP INDEX baileys_outbox_message_idx;
ALTER TABLE channel_delivery_evidence DROP COLUMN observed_at;
ALTER TABLE channel_delivery_evidence ALTER COLUMN provider_timestamp SET NOT NULL;
ALTER TABLE channel_inbox_events DROP COLUMN reply_author_jid;
ALTER TABLE channel_inbox_events DROP COLUMN reply_chat_jid;
ALTER TABLE channel_inbox_events DROP COLUMN reply_outbox_id;
