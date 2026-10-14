/** Suggestions for pre-registration, not a restriction on admissible expertise. */
export const areaOptions = [
  { code: 'accounting', label: 'Accounting' },
  { code: 'law', label: 'Law' },
  { code: 'medicine', label: 'Medicine' },
  { code: 'software_engineering', label: 'Software Engineering' },
  { code: 'biology', label: 'Biology' },
  { code: 'chemistry', label: 'Chemistry' },
  { code: 'mathematics', label: 'Mathematics' },
  { code: 'civil_engineering', label: 'Civil Engineering' },
  { code: 'mechanical_engineering', label: 'Mechanical Engineering' },
  { code: 'mechatronics_engineering', label: 'Mechatronics Engineering' },
  { code: 'economics', label: 'Economics' },
  { code: 'software_development', label: 'Software Development' },
  { code: 'marketing', label: 'Marketing' },
  { code: 'digital_marketing', label: 'Digital Marketing' },
  { code: 'human_resources', label: 'Human Resources' },
] as const;

export const areaExamples = areaOptions.map(area => area.label);
