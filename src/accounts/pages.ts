import { PRIVACY_PATH } from '../expert-landing/config.js';
import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from './copy.js';
import { AUTH_BASE_PATH, CONSENT_PATH, SIGN_IN_PATH } from './auth.js';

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

export type SignInPage = {
  language: Language; next: string; error?: string | undefined; signedInAs?: string | undefined;
  googleEnabled?: boolean; localMailDirectory?: string | undefined;
  /** Verified signed authorization query: the language links keep it, so the flow survives a language switch. */
  oauthQuery?: string | undefined;
};

export type Shell = {
  language: Language; title: AccountMessage; main: string; script?: string; languageHref: (lang: Language) => string;
  /** Signed-in navigation shown under the header, and the wider column the /app pages need. */
  nav?: string; wide?: boolean;
};

/** Frame shared by every portal page: strict-CSP head, brand, language switch and exactly one external script. */
export function shell({ language, title, main, script, languageHref, nav = '', wide = false }: Shell): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${t(title)}</title>
<link rel="stylesheet" href="${ASSET_PATH}/accounts.css">${script ? `<script src="${ASSET_PATH}/${script}" defer></script>` : ''}</head>
<body><a class="skip" href="#main">${t('Skip to content')}</a>
<header class="container"><a class="brand" href="/?lang=${language}" aria-label="${t('AskHuman home')}"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30"></a>
<nav aria-label="${t('Language')}"><a href="${escapeHtml(languageHref('en'))}" lang="en"${language === 'en' ? ' aria-current="true"' : ''}>EN</a><a href="${escapeHtml(languageHref('pt-BR'))}" lang="pt-BR"${language === 'pt-BR' ? ' aria-current="true"' : ''}>PT</a></nav></header>${nav}
<main id="main" class="container ${wide ? 'wide' : 'narrow'}">${main}</main></body></html>`;
}

export function signInPage({ language, next, error, signedInAs, oauthQuery, googleEnabled = true, localMailDirectory }: SignInPage): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const languageHref = (lang: Language) => oauthQuery === undefined
    ? `${SIGN_IN_PATH}?lang=${encodeURIComponent(lang)}&next=${encodeURIComponent(next)}`
    : `${SIGN_IN_PATH}?${oauthQuery}&lang=${encodeURIComponent(lang)}`;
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
  const google = googleEnabled ? `<button class="button" type="button" id="google">${t('Continue with Google')}</button>
    <p class="divider" aria-hidden="true"><span>${t('or')}</span></p>` : '';
  const delivery = localMailDirectory
    ? escapeHtml(text('Open the latest file for your address in {directory} and follow its link. The link expires in 10 minutes and works once.',
      language, { directory: localMailDirectory }))
    : t('We sent a sign-in link. It expires in 10 minutes and works once.');
  const body = signedInAs === undefined
    ? `${failure}${google}
    <form id="email-form" novalidate>
      <label for="email">${t('Email address')}</label>
      <input id="email" name="email" type="email" required maxlength="254" autocomplete="email" inputmode="email" aria-describedby="form-error">
      <button class="button" type="submit" data-sending="${t(localMailDirectory ? 'Creating…' : 'Sending…')}">${t(localMailDirectory ? 'Generate sign-in link' : 'Email me a sign-in link')}</button>
    </form>
    <section id="sent" role="status" aria-live="polite" tabindex="-1" hidden>
      <h2>${t(localMailDirectory ? 'Open your local sign-in link' : 'Check your email')}</h2>
      <p>${delivery}</p>
      <button class="link-button" type="button" id="retry">${t('Use a different email')}</button>
    </section>`
    : `${failure}<p id="signed-in">${escapeHtml(text('You are signed in as {email}.', language, { email: signedInAs }))}</p>
    <p class="actions"><a class="button" href="${escapeHtml(next)}">${t('Continue')}</a>
    <button class="link-button" type="button" id="sign-out">${t('Sign out')}</button></p>`;
  const main = `<h1>${t('Sign in to AskHuman')}</h1><p class="intro">${t('Connect your agent, manage connected apps and follow your activity.')}</p>
<div id="panel" data-next="${escapeHtml(next)}" data-language="${language}" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${escapeHtml(messages)}">
${body}
<p class="field-error" id="form-error" role="alert" hidden></p></div>
<noscript><p>${t('Enable JavaScript to sign in.')}</p></noscript>
<p class="micro">${consent}</p>`;
  return shell({ language, title: 'Sign in | AskHuman', main, script: 'sign-in.js', languageHref });
}

export const scopeLabels: Readonly<Record<string, AccountMessage>> = {
  openid: 'Confirm who you are',
  profile: 'See your name',
  email: 'See your email address',
  offline_access: 'Stay connected until you revoke access',
};

export type ConsentPage = {
  language: Language;
  /** Verified signed authorization query, sent back unchanged to the consent endpoint. */
  oauthQuery: string;
  clientName: string | undefined;
  /** Where the application sends the browser back, read from the signed request. */
  redirectHost: string;
  scopes: readonly string[];
  email: string;
};

export function consentPage({ language, oauthQuery, clientName, redirectHost, scopes, email }: ConsentPage): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  // An application that registered without a name is identified by the host it returns to.
  const app = clientName ?? redirectHost;
  const messages = JSON.stringify({ FAILED: text('We could not complete the authorization. Please try again.', language) });
  const labels = scopes.map(scope => `<li>${scopeLabels[scope] ? t(scopeLabels[scope]) : escapeHtml(scope)}</li>`).join('');
  const working = escapeHtml(text('Working…', language));
  const main = `<h1>${t('Allow {app} to use AskHuman?', { app })}</h1>
<p class="intro">${t('{app} is asking to connect to your AskHuman account as {email}.', { app, email })}</p>
<div id="consent" data-auth="${AUTH_BASE_PATH}" data-oauth-query="${escapeHtml(oauthQuery)}" data-messages="${escapeHtml(messages)}">
<p>${t('Once connected, it can send consultations to AskHuman experts and read their answers on your behalf. Only allow applications you trust.')}</p>
<p>${t('It will receive:')}</p><ul class="scopes">${labels}</ul>
<p class="micro">${t('It will return you to {host}.', { host: redirectHost })}</p>
<p class="actions"><button class="button" type="button" id="accept" data-working="${working}">${t('Allow')}</button>
<button class="button secondary" type="button" id="deny" data-working="${working}">${t('Deny')}</button></p>
<p class="field-error" id="form-error" role="alert" hidden></p></div>
<noscript><p>${t('Enable JavaScript to authorize this application.')}</p></noscript>`;
  return shell({ language, title: 'Authorize | AskHuman', main, script: 'consent.js',
    languageHref: lang => `${CONSENT_PATH}?${oauthQuery}&lang=${encodeURIComponent(lang)}` });
}

/** A request that cannot proceed: invalid or expired authorization request, or an unknown application. */
export function noticePage({ language, message, path }: { language: Language; message: AccountMessage; path: string }): string {
  const main = `<h1>${escapeHtml(text('Authorization request', language))}</h1><p class="field-error" role="alert">${escapeHtml(text(message, language))}</p>`;
  return shell({ language, title: 'Authorize | AskHuman', main, languageHref: lang => `${path}?lang=${encodeURIComponent(lang)}` });
}
