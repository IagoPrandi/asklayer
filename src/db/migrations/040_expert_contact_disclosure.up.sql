-- E24 M24.3: specialists can authorize the agent to see their registered e-mail and LinkedIn, always with the name.
-- D-E24-2: existing specialists are never switched on silently, so the new columns are created as false for existing
-- rows and only then default to true for the rows the trigger creates from now on.
ALTER TABLE expert_privacy_settings
  ADD COLUMN disclose_email boolean NOT NULL DEFAULT false,
  ADD COLUMN disclose_linkedin boolean NOT NULL DEFAULT false,
  ADD COLUMN email_generation integer NOT NULL DEFAULT 0,
  ADD COLUMN linkedin_generation integer NOT NULL DEFAULT 0;
ALTER TABLE expert_privacy_settings
  ALTER COLUMN disclose_email SET DEFAULT true,
  ALTER COLUMN disclose_linkedin SET DEFAULT true,
  ALTER COLUMN disclose_name SET DEFAULT true;
-- -1 matches no generation: a consultation created before this migration can never show a contact.
ALTER TABLE calls
  ADD COLUMN privacy_email_generation integer NOT NULL DEFAULT -1,
  ADD COLUMN privacy_linkedin_generation integer NOT NULL DEFAULT -1;
CREATE OR REPLACE FUNCTION snapshot_expert_privacy() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT CASE WHEN disclose_name THEN name_generation ELSE -1 END,
         CASE WHEN disclose_location THEN location_generation ELSE -1 END,
         CASE WHEN disclose_organization THEN organization_generation ELSE -1 END,
         CASE WHEN disclose_email THEN email_generation ELSE -1 END,
         CASE WHEN disclose_linkedin THEN linkedin_generation ELSE -1 END
    INTO NEW.privacy_name_generation, NEW.privacy_location_generation, NEW.privacy_organization_generation,
         NEW.privacy_email_generation, NEW.privacy_linkedin_generation
    FROM public.expert_privacy_settings WHERE expert_id=NEW.expert_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'EXPERT_PRIVACY_SETTINGS_MISSING'; END IF;
  RETURN NEW;
END $$;
