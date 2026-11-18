-- Keep the existing professional JSON readable by older catalogue consumers during rollout.
ALTER TABLE expert_professional_profiles ADD COLUMN additional_information text
  CHECK (char_length(additional_information) BETWEEN 1 AND 1000);
