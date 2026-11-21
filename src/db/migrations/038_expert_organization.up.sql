ALTER TABLE expert_privacy_settings
  ADD COLUMN disclose_organization boolean NOT NULL DEFAULT false,
  ADD COLUMN public_organization text CHECK (public_organization IS NULL OR char_length(public_organization) BETWEEN 1 AND 120),
  ADD COLUMN organization_generation integer NOT NULL DEFAULT 0;
ALTER TABLE calls ADD COLUMN privacy_organization_generation integer NOT NULL DEFAULT 0;
CREATE OR REPLACE FUNCTION snapshot_expert_privacy() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT CASE WHEN disclose_name THEN name_generation ELSE -1 END,
         CASE WHEN disclose_location THEN location_generation ELSE -1 END,
         CASE WHEN disclose_organization THEN organization_generation ELSE -1 END
    INTO NEW.privacy_name_generation, NEW.privacy_location_generation, NEW.privacy_organization_generation
    FROM public.expert_privacy_settings WHERE expert_id=NEW.expert_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'EXPERT_PRIVACY_SETTINGS_MISSING'; END IF;
  RETURN NEW;
END $$;
