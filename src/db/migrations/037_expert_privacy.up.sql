CREATE TABLE expert_privacy_settings (
  expert_id uuid PRIMARY KEY REFERENCES experts(id) ON DELETE CASCADE,
  disclose_name boolean NOT NULL DEFAULT false,
  disclose_location boolean NOT NULL DEFAULT false,
  accept_documents boolean NOT NULL DEFAULT false,
  accept_images boolean NOT NULL DEFAULT false,
  accept_audio boolean NOT NULL DEFAULT false,
  name_generation integer NOT NULL DEFAULT 0,
  location_generation integer NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
-- Existing experts receive explicit denials; new experts are initialized by the trigger.
INSERT INTO expert_privacy_settings(expert_id) SELECT id FROM experts;
CREATE FUNCTION init_expert_privacy_settings() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  INSERT INTO public.expert_privacy_settings(expert_id) VALUES (NEW.id);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION init_expert_privacy_settings() FROM PUBLIC;
CREATE TRIGGER init_expert_privacy_settings AFTER INSERT ON experts
  FOR EACH ROW EXECUTE FUNCTION init_expert_privacy_settings();
CREATE TABLE expert_privacy_events (
  expert_id uuid NOT NULL, -- Pseudonymous audit key remains after account deletion.
  version integer NOT NULL CHECK (version > 1),
  settings jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(expert_id, version)
);
CREATE FUNCTION expert_privacy_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'expert_privacy_events is append-only';
END $$;
CREATE TRIGGER expert_privacy_events_append_only BEFORE UPDATE OR DELETE ON expert_privacy_events
  FOR EACH ROW EXECUTE FUNCTION expert_privacy_events_append_only();

-- Authorization is frozen at call creation; later revocation or re-authorization cannot reopen old calls.
ALTER TABLE calls ADD COLUMN privacy_name_generation integer NOT NULL DEFAULT 0,
  ADD COLUMN privacy_location_generation integer NOT NULL DEFAULT 0;
CREATE FUNCTION snapshot_expert_privacy() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT CASE WHEN disclose_name THEN name_generation ELSE -1 END,
         CASE WHEN disclose_location THEN location_generation ELSE -1 END
    INTO NEW.privacy_name_generation, NEW.privacy_location_generation
    FROM public.expert_privacy_settings WHERE expert_id=NEW.expert_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'EXPERT_PRIVACY_SETTINGS_MISSING'; END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION snapshot_expert_privacy() FROM PUBLIC;
CREATE TRIGGER snapshot_expert_privacy BEFORE INSERT ON calls FOR EACH ROW EXECUTE FUNCTION snapshot_expert_privacy();
