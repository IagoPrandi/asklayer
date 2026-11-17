import { PRIVACY_PATH } from '../expert-landing/config.js';
import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from './copy.js';
import { AUTH_BASE_PATH, SIGN_IN_PATH } from './auth.js';

export const ASSET_PATH = '/portal-assets';

/** Sign-in failures reported by Better Auth in the `error` query parameter; unknown codes use the generic message. */
const queryErrors: Record<string, AccountMessage> = {
  INVALID_TOKEN: 'This sign-in link is invalid, expired or already used. Request a new one.',
  TOKEN_EXPIRED: 'This sign-in link is invalid, expired or already used. Request a new one.',
};

export function queryErrorMessage(code: string | undefined, language: Language): string | undefined {
  if (!code) return undefined;
  return text(queryErrors[code] ?? 'Sign-in failed. Please try again.', language);
}

export type SignInPage = { language: Language; next: string; error?: string | undefined; signedInAs?: string | undefined };

export function signInPage({ language, next, error, signedInAs }: SignInPage): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const query = (lang: Language) => `${SIGN_IN_PATH}?lang=${encodeURIComponent(lang)}&next=${encodeURIComponent(next)}`;
  const messages = JSON.stringify({
    EMAIL_DELIVERY_FAILED: text('We couldn’t send the sign-in email. Please try again in a few minutes.', language),
    RATE_LIMITED: text('Too many attempts. Please wait a minute and try again.', language),
    INVALID_EMAIL: text('Enter a valid email address.', language),
    GOOGLE: text('Google sign-in could not start. Please try again.', language),
    NETWORK: text('We could not reach AskHuman. Check your connection and try again.', language),
    SIGN_OUT: text('Sign-out failed. Please try again.', language),
    GENERIC: text('Sign-in failed. Please try again.', language),
  });
  const terms = `<a href="/terms?lang=${language}" target="_blank" rel="noopener noreferrer">${t('Terms of Use')}</a>`;
  const privacy = `<a href="${PRIVACY_PATH}?lang=${language}" target="_blank" rel="noopener noreferrer">${t('Privacy Notice')}</a>`;
  const consent = escapeHtml(text('By continuing, you agree to the {terms} and the {privacy}.', language, { terms: '%%TERMS%%', privacy: '%%PRIVACY%%' }))
    .replace('%%TERMS%%', terms).replace('%%PRIVACY%%', privacy);
  const failure = error ? `<p class="field-error" id="page-error" role="alert">${escapeHtml(error)}</p>` : '';
  const body = signedInAs === undefined
    ? `${failure}<button class="button" type="button" id="google">${t('Continue with Google')}</button>
    <p class="divider" aria-hidden="true"><span>${t('or')}</span></p>
    <form id="email-form" novalidate>
      <label for="email">${t('Email address')}</label>
      <input id="email" name="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" aria-describedby="form-error">
      <button class="button" type="submit" data-sending="${escapeHtml(text('Sending…', language))}">${t('Email me a sign-in link')}</button>
    </form>
    <section id="sent" role="status" aria-live="polite" tabindex="-1" hidden>
      <h2>${t('Check your email')}</h2>
      <p>${t('We sent a sign-in link. It expires in 10 minutes and works once.')}</p>
      <button class="link-button" type="button" id="retry">${t('Use a different email')}</button>
    </section>`
    : `${failure}<p id="signed-in">${escapeHtml(text('You are signed in as {email}.', language, { email: signedInAs }))}</p>
    <p class="actions"><a class="button" href="${escapeHtml(next)}">${t('Continue')}</a>
    <button class="link-button" type="button" id="sign-out">${t('Sign out')}</button></p>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${t('Sign in | AskHuman')}</title>
<link rel="stylesheet" href="${ASSET_PATH}/accounts.css"><script src="${ASSET_PATH}/sign-in.js" defer></script></head>
<body><a class="skip" href="#main">${t('Skip to content')}</a>
<header class="container"><a class="brand" href="/?lang=${language}" aria-label="${t('AskHuman home')}"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30"></a>
<nav aria-label="${t('Language')}"><a href="${escapeHtml(query('en'))}" lang="en"${language === 'en' ? ' aria-current="true"' : ''}>EN</a><a href="${escapeHtml(query('pt-BR'))}" lang="pt-BR"${language === 'pt-BR' ? ' aria-current="true"' : ''}>PT</a></nav></header>
<main id="main" class="container narrow"><h1>${t('Sign in to AskHuman')}</h1><p class="intro">${t('Connect your agent, manage your keys and follow your activity.')}</p>
<div id="panel" data-next="${escapeHtml(next)}" data-language="${language}" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${escapeHtml(messages)}">
${body}
<p class="field-error" id="form-error" role="alert" hidden></p></div>
<noscript><p>${t('Enable JavaScript to sign in.')}</p></noscript>
<p class="micro">${consent}</p></main></body></html>`;
}
