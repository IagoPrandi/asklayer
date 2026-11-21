DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM expert_privacy_events) THEN
    RAISE EXCEPTION 'EXPERT_PRIVACY_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
DROP TRIGGER snapshot_expert_privacy ON calls;
DROP FUNCTION snapshot_expert_privacy();
ALTER TABLE calls DROP COLUMN privacy_name_generation, DROP COLUMN privacy_location_generation;
DROP TRIGGER init_expert_privacy_settings ON experts;
DROP FUNCTION init_expert_privacy_settings();
DROP TABLE expert_privacy_events;
DROP FUNCTION expert_privacy_events_append_only();
DROP TABLE expert_privacy_settings;
