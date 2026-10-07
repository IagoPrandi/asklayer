-- Downgrade would erase the consent trail and paid identity windows. Refuse while either exists.
DO $$ BEGIN IF EXISTS(SELECT 1 FROM expert_preference_events) OR EXISTS(SELECT 1 FROM expert_identity_payment_requests)
  THEN RAISE EXCEPTION 'Preference and identity payment history must be retained; downgrade is unsafe'; END IF; END $$;
DROP TABLE expert_preference_events;
DROP FUNCTION expert_preference_events_append_only();
ALTER TABLE experts
  DROP CONSTRAINT experts_identity_hidden_without_window_check,
  DROP CONSTRAINT experts_identity_window_check,
  DROP CONSTRAINT experts_identity_window_fk;
DROP TABLE expert_identity_payment_requests;
DROP TABLE expert_identity_windows;
ALTER TABLE calls DROP COLUMN charges_override, DROP COLUMN identity_override;
DROP INDEX experts_alias_lower_idx;
ALTER TABLE experts
  DROP COLUMN preferences_updated_at,
  DROP COLUMN charges,
  DROP COLUMN identity_window_id,
  DROP COLUMN identity_window_expires_at,
  DROP COLUMN identity_disclosure,
  DROP COLUMN contact_updated_at,
  DROP COLUMN contact,
  DROP COLUMN alias;
DROP FUNCTION expert_alias_generate();
DROP FUNCTION expert_alias_generate(text[], text[]);
DROP TYPE identity_disclosure;
