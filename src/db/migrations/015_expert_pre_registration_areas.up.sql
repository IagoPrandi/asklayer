-- Preserve historic applications while expanding the suggested area catalog.
ALTER TABLE expert_pre_registrations DROP CONSTRAINT expert_pre_registrations_specialty_check;
ALTER TABLE expert_pre_registrations ADD CONSTRAINT expert_pre_registrations_specialty_check
  CHECK (specialty IN (
    'accounting','law','medicine','software_engineering','biology','chemistry','mathematics',
    'civil_engineering','mechanical_engineering','mechatronics_engineering','economics',
    'software_development','marketing','digital_marketing','human_resources','other',
    'b2b_saas','retail_operations','logistics'
  ));
