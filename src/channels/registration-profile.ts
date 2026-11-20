import type { InteractionLanguage } from './interaction-language.js';
import { z } from 'zod';

export const profileFields = ['name', 'specialty', 'education', 'email', 'phone'] as const;
export type ProfileField = typeof profileFields[number];
export type SpecialistProfile = Record<ProfileField, string | null>;
type Field = ProfileField;
type Profile = SpecialistProfile;

export type FieldIssue = 'control' | 'length' | 'email' | 'phone';
export const registrationFieldMax = (field: Field): number => field === 'education' ? 1000 : field === 'email' ? 200 : field === 'phone' ? 50 : 120;

/** The rule, as a machine-readable issue: the chat and web portal can each localize the message. */
export function checkRegistrationField(field: Field, raw: string): { value: string } | { issue: FieldIssue } {
  // Validate before trimming so control characters cannot silently disappear.
  if (/[\p{Cc}\p{Cf}]/u.test(raw)) return { issue: 'control' };
  const value = raw.trim();
  if (!value || [...value].length > registrationFieldMax(field)) return { issue: 'length' };
  if (field === 'email' && !z.email().safeParse(value).success) return { issue: 'email' };
  if (field === 'phone') {
    if (!/^\+[0-9 ().-]+$/.test(value)) return { issue: 'phone' };
    const phone = value.replace(/[ ().-]/g, '');
    if (!/^\+[1-9][0-9]{7,14}$/.test(phone)) return { issue: 'phone' };
    return { value: phone };
  }
  return { value };
}

export function validateRegistrationField(field: Field, raw: string, language: InteractionLanguage = 'en'): { value: string } | { error: string } {
  const checked = checkRegistrationField(field, raw);
  if ('value' in checked) return checked;
  if (language === 'pt-BR') {
    switch (checked.issue) {
      case 'control': return { error: 'Envie uma única linha sem caracteres de controle ou invisíveis.' };
      case 'length': return { error: `Este campo exige de 1 a ${registrationFieldMax(field).toLocaleString('pt-BR')} caracteres.` };
      case 'email': return { error: 'E-mail inválido. Envie um endereço como nome@exemplo.com.' };
      case 'phone': return { error: 'Telefone inválido. Inclua + e o código do país, seguidos de 8 a 15 dígitos.' };
    }
  }
  switch (checked.issue) {
    case 'control': return { error: 'Send a single line without control or invisible characters.' };
    case 'length': return { error: `This field requires 1 to ${registrationFieldMax(field).toLocaleString('en-US')} characters.` };
    case 'email': return { error: 'Invalid email. Send an address such as name@example.com.' };
    case 'phone': return { error: 'Invalid phone. Include + and the country code, followed by 8 to 15 digits.' };
  }
}

export function profileSummary(profile: Profile, language: InteractionLanguage = 'en'): string {
  if (language === 'pt-BR') return [
    `Nome completo: ${profile.name ?? 'não informado'}`,
    `Especialidade: ${profile.specialty ?? 'não informada'}`,
    `Formação e qualificações: ${profile.education ?? 'não informadas'}`,
    `E-mail de contato: ${profile.email ?? 'não informado'}`,
    `Telefone de contato: ${profile.phone ?? 'não informado'}`,
  ].join('\n');
  return [
    `Full name: ${profile.name ?? 'not provided'}`,
    `Specialty: ${profile.specialty ?? 'not provided'}`,
    `Education and qualifications: ${profile.education ?? 'not provided'}`,
    `Contact email: ${profile.email ?? 'not provided'}`,
    `Contact phone: ${profile.phone ?? 'not provided'}`,
  ].join('\n');
}
