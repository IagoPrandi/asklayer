-- Refuse rollback while expanded-area applications exist; never rewrite their area.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM expert_pre_registrations WHERE specialty NOT IN ('b2b_saas','retail_operations','logistics','other')) THEN
    RAISE EXCEPTION 'Cannot roll back while expanded-area pre-registrations exist';
  END IF;
END $$;
ALTER TABLE expert_pre_registrations DROP CONSTRAINT expert_pre_registrations_specialty_check;
ALTER TABLE expert_pre_registrations ADD CONSTRAINT expert_pre_registrations_specialty_check
  CHECK (specialty IN ('b2b_saas','retail_operations','logistics','other'));
