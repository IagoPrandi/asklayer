DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM expert_professional_profiles WHERE additional_information IS NOT NULL) THEN
    RAISE EXCEPTION 'Cannot remove saved specialist additional information';
  END IF;
END $$;
ALTER TABLE expert_professional_profiles DROP COLUMN additional_information;
