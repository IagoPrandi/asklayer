ALTER TABLE expert_pre_registrations DROP CONSTRAINT expert_pre_registrations_experience_check;
ALTER TABLE expert_pre_registrations ADD CONSTRAINT expert_pre_registrations_experience_check
  CHECK (experience IN ('under_5','5_10','11_20','over_20','under_3','3_5','6_10'));
