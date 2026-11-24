-- PRD-27 M27.2: a specialist may send a text of up to 65,536 characters per message (the WhatsApp maximum) and confirm an answer of up to
-- 200,000 characters. Only wider limits: no row is rewritten, no column is added and the worker still running the previous image keeps working.
-- channel_inbox_events.reason has no CHECK, so `text_too_long` and `unsupported_message` with a sender need no change there.
-- Keep these numbers in step with src/channels/expert-text-limits.ts.
ALTER TABLE channel_inbox_events DROP CONSTRAINT channel_inbox_events_content_check;
ALTER TABLE channel_inbox_events ADD CONSTRAINT channel_inbox_events_content_check CHECK (length(content) <= 65536);
ALTER TABLE messages DROP CONSTRAINT messages_content_check;
-- Questions and every other author keep 4,000; only the specialist's answer may be longer.
ALTER TABLE messages ADD CONSTRAINT messages_content_check
  CHECK (char_length(content) BETWEEN 1 AND 4000 OR (author = 'expert' AND char_length(content) BETWEEN 1 AND 200000));
ALTER TABLE expert_answer_drafts DROP CONSTRAINT expert_answer_drafts_content_check;
ALTER TABLE expert_answer_drafts ADD CONSTRAINT expert_answer_drafts_content_check CHECK (length(content) BETWEEN 1 AND 200000);
