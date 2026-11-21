import { InputError } from '../domain/errors.js';

/** Objective contact-pattern screening is not a contextual review or anonymity guarantee. */
export function assertNoContactDetails(text: string): void {
  const email = /\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/i;
  const link = /\b(?:https?:\/\/|www\.|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b)/i;
  const phone = /(?<!\w)(?:\+?\d[\d\s().-]{7,}\d)(?!\w)/;
  if (email.test(text) || link.test(text) || phone.test(text))
    throw new InputError('PERSONAL_CONTACT_NOT_ALLOWED', 'Remove email addresses, phone numbers and links before sending. This check does not guarantee anonymity.');
}
