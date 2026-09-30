DROP INDEX messages_reply_to_message_id_idx;

ALTER TABLE telegram_messages
  DROP CONSTRAINT telegram_messages_source_message_fk,
  DROP CONSTRAINT telegram_messages_source_message_key,
  DROP COLUMN source_message_id;

ALTER TABLE messages
  DROP CONSTRAINT messages_reply_to_message_fk,
  DROP COLUMN reply_to_message_id;

ALTER TABLE calls
  DROP CONSTRAINT calls_status_pending_message_check,
  DROP CONSTRAINT calls_pending_message_fk,
  DROP CONSTRAINT calls_original_message_fk;

DELETE FROM messages m
USING calls c
WHERE m.id = c.original_message_id;

ALTER TABLE calls
  DROP COLUMN pending_message_id,
  DROP COLUMN original_message_id;

ALTER TABLE messages
  DROP CONSTRAINT messages_id_call_id_key;
