import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text } from './copy.js';

export type OutgoingEmail = { to: string; subject: string; text: string; html: string };
export interface Mailer { send(email: OutgoingEmail): Promise<void> }

export class EmailDeliveryError extends Error {
  constructor(readonly status: number | null) { super('EMAIL_DELIVERY_FAILED'); }
}

/** Resend HTTP API. A failure is explicit (typed error); nothing is retried, swallowed or logged with the address. */
export class ResendMailer implements Mailer {
  constructor(private readonly apiKey: string, private readonly from: string,
    private readonly fetchImpl: typeof fetch = fetch) {}

  async send(email: OutgoingEmail): Promise<void> {
    let response: Response;
    try {
      response = await this.fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${this.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from: this.from, to: [email.to], subject: email.subject, text: email.text, html: email.html }),
        signal: AbortSignal.timeout(8000),
      });
    } catch {
      throw new EmailDeliveryError(null);
    }
    if (!response.ok) throw new EmailDeliveryError(response.status);
  }
}

export function signInEmail(url: string, language: Language): Omit<OutgoingEmail, 'to'> {
  const intro = text('Use this link to sign in to AskHuman. It expires in 10 minutes and works once.', language);
  const ignore = text('If you did not request it, ignore this email.', language);
  return {
    subject: text('Your AskHuman sign-in link', language),
    text: `${intro}\n\n${url}\n\n${ignore}`,
    html: `<p>${escapeHtml(intro)}</p>\n<p><a href="${escapeHtml(url)}">${escapeHtml(text('Sign in to AskHuman', language))}</a></p><p>${escapeHtml(ignore)}</p>`,
  };
}
