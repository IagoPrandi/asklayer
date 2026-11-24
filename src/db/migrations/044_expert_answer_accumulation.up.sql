-- PRD-27 M27.3: the specialist's answer is everything sent between the question and the confirmation, and it reaches the agent in parts.
-- Only additive columns: the worker still running the previous image keeps working (its INSERT leaves `parts` at 1 and its upsert
-- replaces the content as before). No row is rewritten.
--   expert_answer_drafts.parts       how many messages the draft holds.
--   expert_answer_drafts.updated_at  when the last message was added. It is added with a STABLE default (a constant for the existing
--                                    rows, so the table is not rewritten) and then given the clock_timestamp() default of the other columns.
--   messages.delivered_parts         how many parts of a long expert answer the agent has already read (D-E27-4 and PRD-27 §5.3);
--                                    delivered_to_agent turns true only with the last one.
ALTER TABLE expert_answer_drafts ADD COLUMN parts integer NOT NULL DEFAULT 1 CHECK (parts >= 1);
ALTER TABLE expert_answer_drafts ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE expert_answer_drafts ALTER COLUMN updated_at SET DEFAULT clock_timestamp();
ALTER TABLE messages ADD COLUMN delivered_parts integer NOT NULL DEFAULT 0 CHECK (delivered_parts >= 0);
