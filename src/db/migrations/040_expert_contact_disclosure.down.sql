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
ALTER TABLE calls DROP COLUMN privacy_email_generation, DROP COLUMN privacy_linkedin_generation;
ALTER TABLE expert_privacy_settings ALTER COLUMN disclose_name SET DEFAULT false;
ALTER TABLE expert_privacy_settings DROP COLUMN disclose_email, DROP COLUMN disclose_linkedin,
  DROP COLUMN email_generation, DROP COLUMN linkedin_generation;
