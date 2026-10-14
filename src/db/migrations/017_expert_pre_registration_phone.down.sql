DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM expert_pre_registrations WHERE phone <> '') THEN
    RAISE EXCEPTION 'Cannot remove phone while registrations contain phone numbers';
  END IF;
END $$;
ALTER TABLE expert_pre_registrations DROP COLUMN phone;
