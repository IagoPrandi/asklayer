import { z } from 'zod';

export const profileFields = ['name', 'specialty', 'education', 'email', 'phone'] as const;
export type ProfileField = typeof profileFields[number];
export type SpecialistProfile = Record<ProfileField, string | null>;
type Field = ProfileField;
type Profile = SpecialistProfile;

/** Validate before trimming so control characters cannot silently disappear. */
export function validateRegistrationField(field: Field, raw: string): { value: string } | { error: string } {
  if (/[\p{Cc}\p{Cf}]/u.test(raw)) return { error: 'Send a single line without control or invisible characters.' };
  const value = raw.trim();
  const max = field === 'education' ? 1000 : field === 'email' ? 200 : field === 'phone' ? 50 : 120;
  if (!value || [...value].length > max) return { error: `This field requires 1 to ${max.toLocaleString('en-US')} characters.` };
  if (field === 'email' && !z.email().safeParse(value).success)
    return { error: 'Invalid email. Send an address such as name@example.com.' };
  if (field === 'phone') {
    if (!/^\+[0-9 ().-]+$/.test(value)) return { error: 'Invalid phone. Include + and the country code, followed by 8 to 15 digits.' };
    const phone = value.replace(/[ ().-]/g, '');
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) return { error: 'Invalid phone. Include + and the country code, followed by 8 to 15 digits.' };
    return { value: phone };
  }
  return { value };
}

export function profileSummary(profile: Profile): string {
  return [
    `Full name: ${profile.name ?? 'not provided'}`,
    `Specialty: ${profile.specialty ?? 'not provided'}`,
    `Education and qualifications: ${profile.education ?? 'not provided'}`,
    `Contact email: ${profile.email ?? 'not provided'}`,
    `Contact phone: ${profile.phone ?? 'not provided'}`,
  ].join('\n');
}
