import * as z from 'zod';
import { areaOptions } from './areas.js';

// Historical codes remain valid for saved applications and in-flight retries.
export const specialties = [...areaOptions.map(area => area.code), 'other', 'b2b_saas', 'retail_operations', 'logistics'] as const;
// Old ranges retain their original meaning for existing records and retries.
export const experienceRanges = ['under_5', '5_10', '11_20', 'over_20', 'under_3', '3_5', '6_10'] as const;
export const campaignSources = ['direct', 'linkedin', 'telegram', 'community', 'referral'] as const;
export const events = ['landing_view', 'waitlist_cta_click', 'waitlist_form_start',
  'waitlist_submit_attempt', 'waitlist_submit_success', 'waitlist_submit_error'] as const;
const email = z.string().trim().max(254, 'Use no more than 254 characters.').pipe(z.email('Enter a valid email address.')).transform(value => value.toLowerCase());
const consent = z.literal(true, { error: 'Please agree to the Privacy Notice to continue.' });
const website = z.string().max(0, 'Unable to accept this submission.').default('');
export const registrationSchema = z.strictObject({
  fullName: z.string().trim().min(2, 'Enter your full name.').max(120, 'Use no more than 120 characters.'),
  email,
  phone: z.string().trim().max(40, 'Use no more than 40 characters.').default('').refine(value =>
    !value || (/^\+?[0-9() .-]+$/.test(value) && value.replace(/\D/g, '').length >= 7 &&
      value.replace(/\D/g, '').length <= 15), 'Enter a valid phone number, including your country code.'),
  specialty: z.enum(specialties, { error: 'Select your area of expertise.' }),
  otherSpecialty: z.string().trim().max(120, 'Use no more than 120 characters.').default(''),
  experience: z.enum(experienceRanges, { error: 'Select your experience range.' }),
  linkedin: z.string().trim().max(500, 'Use no more than 500 characters.').default('').refine(value => {
    if (!value) return true;
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && ['linkedin.com', 'www.linkedin.com'].includes(url.hostname) &&
        !url.username && !url.password && !url.port && !url.search && !url.hash && /^\/in\/[^/\s]+\/?$/.test(url.pathname);
    } catch { return false; }
  }, 'Enter a valid LinkedIn profile URL.'),
  consent,
  source: z.enum(campaignSources).default('direct'),
  website,
}).superRefine((value, ctx) => {
  if (value.specialty === 'other' && value.otherSpecialty.length < 2)
    ctx.addIssue({ code: 'custom', path: ['otherSpecialty'], message: 'Enter your area of expertise.' });
  if (value.specialty !== 'other' && value.otherSpecialty)
    ctx.addIssue({ code: 'custom', path: ['otherSpecialty'], message: 'Use this field only for Other.' });
});
export type Registration = z.infer<typeof registrationSchema>;
/** The language lets the access notice use the visitor's chosen language. */
export const mcpWaitlistSchema = z.strictObject({ email, language: z.enum(['en', 'pt-BR']), consent, website });
export type McpWaitlistEntry = z.infer<typeof mcpWaitlistSchema>;
