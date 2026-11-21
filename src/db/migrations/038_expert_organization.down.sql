DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM expert_privacy_settings WHERE disclose_organization OR public_organization IS NOT NULL) THEN
    RAISE EXCEPTION 'EXPERT_ORGANIZATION_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
CREATE OR REPLACE FUNCTION snapshot_expert_privacy() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  SELECT CASE WHEN disclose_name THEN name_generation ELSE -1 END,
         CASE WHEN disclose_location THEN location_generation ELSE -1 END
    INTO NEW.privacy_name_generation, NEW.privacy_location_generation
    FROM public.expert_privacy_settings WHERE expert_id=NEW.expert_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'EXPERT_PRIVACY_SETTINGS_MISSING'; END IF;
  RETURN NEW;
END $$;
ALTER TABLE calls DROP COLUMN privacy_organization_generation;
ALTER TABLE expert_privacy_settings DROP COLUMN disclose_organization, DROP COLUMN public_organization, DROP COLUMN organization_generation;
