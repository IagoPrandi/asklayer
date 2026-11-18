import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from './copy.js';
import { AUTH_BASE_PATH, SIGN_IN_PATH } from './auth.js';
import { shell, scopeLabels } from './pages.js';
import { CREDENTIAL_LIFETIME_DAYS } from '../runtime/public-identity.js';
import { MAX_ACTIVE_KEYS, KEY_LABEL_MAX, type ApiKey } from './keys.js';
import type { ConnectedApp } from './apps.js';
import type { ActivityPage } from './activity.js';
import { mcpResource } from './oauth-urls.js';

export const APP_PATH = '/app';
export const APP_SECTIONS = [
  { id: 'connect', path: APP_PATH, label: 'Connect' },
  { id: 'keys', path: `${APP_PATH}/keys`, label: 'API keys' },
  { id: 'apps', path: `${APP_PATH}/apps`, label: 'Connected apps' },
  { id: 'activity', path: `${APP_PATH}/activity`, label: 'Activity' },
  { id: 'account', path: `${APP_PATH}/account`, label: 'Account' },
] as const satisfies readonly { id: string; path: string; label: AccountMessage }[];
export type AppSection = (typeof APP_SECTIONS)[number]['id'];

const titles: Record<AppSection, AccountMessage> = {
  connect: 'Connect your agent | AskHuman', keys: 'API keys | AskHuman', apps: 'Connected apps | AskHuman',
  activity: 'Activity | AskHuman', account: 'Account | AskHuman',
};

export type AppPageContext = { language: Language; linkedExpert?: boolean | undefined };

const day = (language: Language) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
const moment = (language: Language) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' });
const time = (date: Date, format: Intl.DateTimeFormat, suffix = '') => `<time datetime="${date.toISOString()}">${escapeHtml(format.format(date))}${suffix}</time>`;

/** Fills a message that carries a date: the message is escaped first, then the placeholder becomes a `<time>` element. */
export function withDate(message: AccountMessage, language: Language, date: Date, clock = false): string {
  return escapeHtml(text(message, language, { date: '%%DATE%%' }))
    .replace('%%DATE%%', time(date, clock ? moment(language) : day(language), clock ? ' UTC' : ''));
}

/** Messages the page script shows; every failure it can meet has one, so none is swallowed. */
function scriptMessages(language: Language): string {
  return escapeHtml(JSON.stringify({
    COPIED: text('Copied', language),
    COPY_FAILED: text('Copy failed. Select the text and copy it manually.', language),
    NETWORK: text('We could not reach AskHuman. Check your connection and try again.', language),
    GENERIC: text('Something went wrong. Please try again.', language),
    SIGN_OUT: text('Sign-out failed. Please try again.', language),
    LABEL_INVALID: text('Enter a name of 1 to 60 characters.', language),
    KEY_LIMIT: text('You already have {max} active keys. Revoke one to create another.', language, { max: String(MAX_ACTIVE_KEYS) }),
    EMAIL_MISMATCH: text('The e-mail does not match this account.', language),
    KEY_REVOKED: text('Key revoked.', language),
    APP_REVOKED: text('Application revoked.', language),
  }));
}

function appNav(language: Language, current: AppSection | undefined): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const items = APP_SECTIONS.map(section =>
    `<li><a href="${section.path}"${section.id === current ? ' aria-current="page"' : ''}>${t(section.label)}</a></li>`).join('');
  return `<nav class="app-nav container" aria-label="${t('App navigation')}"><ul>${items}<li><button class="link-button" type="button" id="sign-out">${t('Sign out')}</button></li></ul></nav>`;
}

type Frame = AppPageContext & { current: AppSection | undefined; title: AccountMessage; body: string; languageHref: (language: Language) => string };

function frame({ language, current, title, body, languageHref, linkedExpert }: Frame): string {
  const expertLink = linkedExpert
    ? `<p class="actions-row"><a class="button secondary" href="/expert">${escapeHtml(text('Back to the specialist portal', language))}</a></p>`
    : '';
  const main = `<div id="app-root" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${expertLink}${body}</div>`;
  return shell({ language, title, main, script: 'app.js', languageHref, nav: appNav(language, current), wide: true });
}

function codeBlock(language: Language, id: string, what: AccountMessage, content: string): string {
  const label = escapeHtml(text('Copy {what}', language, { what: text(what, language) }));
  return `<div class="code"><pre id="${id}"><code>${escapeHtml(content)}</code></pre>
<button class="button secondary copy" type="button" data-copy="${id}" aria-label="${label}">${escapeHtml(text('Copy', language))}</button></div>`;
}

const steps = (language: Language, items: readonly AccountMessage[]) =>
  `<ol>${items.map(item => `<li>${escapeHtml(text(item, language))}</li>`).join('')}</ol>`;

/** One address for every client (PRD-21 findings 17 and 18); the client names and menu labels are the vendors' own. */
export function connectPage({ language, origin, linkedExpert }: AppPageContext & { origin: string }): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const url = mcpResource(origin);
  const block = (id: string, what: AccountMessage, content: string) => codeBlock(language, id, what, content);
  const section = (open: boolean, name: AccountMessage, content: string) =>
    `<details class="client"${open ? ' open' : ''}><summary>${t(name)}</summary><div class="client-body">${content}</div></details>`;
  const generic = JSON.stringify({ mcpServers: { askhuman: { url } } }, null, 2);
  const withKey = JSON.stringify({ mcpServers: { askhuman: { url, headers: { Authorization: 'Bearer ah_…' } } } }, null, 2);
  const body = `<h1>${t('Connect your agent')}</h1><p class="intro">${t('Add AskHuman to your agent with one address. Most clients sign you in with your AskHuman account; scripts and some tools use an API key.')}</p>
<h2>${t('Your AskHuman MCP address')}</h2>${block('address', 'the MCP address', url)}
${section(true, 'Claude (claude.ai and Desktop)', `${steps(language, ['Open Plugins in the sidebar and find the connectors. If the sidebar says Customize, open Customize, then Connectors. Select Add.', 'Choose Add custom connector and paste the address above.', 'Select Add, then sign in to AskHuman when Claude asks.'])}
<p class="micro">${t('On Team and Enterprise plans, an Owner adds it first in Organization settings, then Connectors. The Free plan allows one custom connector.')}</p>`)}
${section(false, 'ChatGPT', `${steps(language, ['At chatgpt.com, open plugins and select “+”.', 'Choose Add custom MCP server and paste the address above as the Server URL.', 'Set authentication to OAuth, then create and install the server. Sign in to AskHuman when asked.'])}
<p class="micro">${t('ChatGPT does not accept a static API key. It connects with OAuth.')}</p>`)}
${section(false, 'Claude Code', `<p>${t('Add the server, then authenticate from inside Claude Code.')}</p>${block('claude-code-add', 'the command', `claude mcp add --transport http askhuman ${url}`)}
<p>${t('Then run this in Claude Code and sign in to AskHuman:')}</p>${block('claude-code-login', 'the command', '/mcp')}`)}
${section(false, 'Codex', `<p>${t('Add the server, then sign in:')}</p>${block('codex-add', 'the command', `codex mcp add askhuman --url ${url}\ncodex mcp login askhuman`)}
<p>${t('To use an API key instead, create one under API keys, save it in an environment variable and name that variable in your Codex configuration:')}</p>${block('codex-key', 'the configuration', `[mcp_servers.askhuman]\nurl = "${url}"\nbearer_token_env_var = "ASKHUMAN_API_KEY"`)}`)}
${section(false, 'Other clients', `<p>${t('Clients that support OAuth need only the address:')}</p>${block('generic-oauth', 'the configuration', generic)}
<p>${t('Clients that accept a header can send an API key instead:')}</p>${block('generic-key', 'the configuration', withKey)}`)}
<p class="actions-row"><a href="${APP_PATH}/keys">${t('Create an API key')}</a></p>
<p class="field-error" id="form-error" role="alert" hidden></p><p class="status" id="status" role="status" aria-live="polite"></p>`;
  return frame({ language, linkedExpert, current: 'connect', title: titles.connect, body, languageHref: lang => `${APP_PATH}?lang=${encodeURIComponent(lang)}` });
}

export function keysPage({ language, keys, linkedExpert }: AppPageContext & { keys: readonly ApiKey[] }): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const full = keys.length >= MAX_ACTIVE_KEYS;
  const rows = keys.map(key => {
    const name = key.label ?? text('Unnamed key', language);
    const used = key.lastUsedAt ? withDate('Last used {date}', language, key.lastUsedAt, true) : t('Never used');
    return `<li class="row"><div class="row-main"><strong>${escapeHtml(name)}</strong>${key.prefix ? ` <code>${escapeHtml(key.prefix)}…</code>` : ''}
<span class="meta">${withDate('Created {date}', language, key.createdAt)} · ${withDate('Expires {date}', language, key.expiresAt)} · ${used}</span></div>
<button class="button secondary" type="button" data-revoke-key="${escapeHtml(key.id)}" data-working="${escapeHtml(text('Revoking…', language))}" aria-label="${t('Revoke {name}', { name })}">${t('Revoke')}</button></li>`;
  }).join('');
  const body = `<h1>${t('API keys')}</h1><p class="intro">${t('Use a key where OAuth is not available, such as scripts or Codex with an environment variable. Each key works for {days} days, and an account can have {max} active keys.', { days: String(CREDENTIAL_LIFETIME_DAYS), max: String(MAX_ACTIVE_KEYS) })}</p>
<div id="key-create" data-refresh>
<form id="key-form" novalidate>
<label for="key-label">${t('Key name')}</label>
<input id="key-label" name="label" type="text" required maxlength="${KEY_LABEL_MAX}" autocomplete="off" aria-describedby="key-hint form-error"${full ? ' disabled' : ''}>
<p class="hint" id="key-hint">${t('For example, Laptop or CI')}</p>
<button class="button" type="submit" data-working="${escapeHtml(text('Creating…', language))}"${full ? ' disabled' : ''}>${t('Create key')}</button>
</form>
<p class="meta" id="key-count">${t('{count} of {max} keys in use', { count: String(keys.length), max: String(MAX_ACTIVE_KEYS) })}</p>
</div>
<p class="field-error" id="form-error" role="alert" hidden></p>
<section id="new-key" class="secret" tabindex="-1" aria-labelledby="new-key-title" hidden>
<h2 id="new-key-title">${t('Your new key')}</h2><p>${t('Copy it now. It is shown only once and cannot be recovered.')}</p>
${codeBlock(language, 'new-key-value', 'the new key', '')}
</section>
<p class="status" id="status" role="status" aria-live="polite"></p>
<h2>${t('Active keys')}</h2>
<div id="key-list" data-refresh>${rows ? `<ul class="rows">${rows}</ul>` : `<p>${t('You have no active keys.')}</p>`}</div>`;
  return frame({ language, linkedExpert, current: 'keys', title: titles.keys, body, languageHref: lang => `${APP_PATH}/keys?lang=${encodeURIComponent(lang)}` });
}

export function appsPage({ language, apps, linkedExpert }: AppPageContext & { apps: readonly ConnectedApp[] }): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const rows = apps.map(app => {
    const name = app.name || text('Unnamed application', language);
    const scopes = app.scopes.map(scope => scopeLabels[scope] ? text(scopeLabels[scope], language) : scope).join(', ');
    return `<li class="row"><div class="row-main"><strong>${escapeHtml(name)}</strong>
<span class="meta">${withDate('Connected {date}', language, app.connectedAt)}</span>
<span class="meta">${t('Permissions: {scopes}', { scopes })}</span></div>
<button class="button secondary" type="button" data-revoke-app="${escapeHtml(app.consentId)}" data-working="${escapeHtml(text('Revoking…', language))}" aria-label="${t('Revoke {name}', { name })}">${t('Revoke')}</button></li>`;
  }).join('');
  const body = `<h1>${t('Connected apps')}</h1><p class="intro">${t('Applications you allowed to use AskHuman on your behalf.')}</p>
<p>${t('Revoking an application removes your consent and ends its ability to renew access. Access it already holds stops within 15 minutes.')}</p>
<p class="field-error" id="form-error" role="alert" hidden></p><p class="status" id="status" role="status" aria-live="polite"></p>
<div id="app-list" data-refresh>${rows ? `<ul class="rows">${rows}</ul>` : `<p>${t('No application is connected. Applications appear here after you allow them.')}</p>`}</div>`;
  return frame({ language, linkedExpert, current: 'apps', title: titles.apps, body, languageHref: lang => `${APP_PATH}/apps?lang=${encodeURIComponent(lang)}` });
}

const stateLabels: Readonly<Record<string, AccountMessage>> = {
  draft: 'Draft', active: 'Active', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled',
};

export function activityPage({ language, activity, linkedExpert }: AppPageContext & { activity: ActivityPage }): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const rows = activity.items.map(item => `<li class="row"><div class="row-main"><span class="objective">${escapeHtml(item.objective)}</span>
<span class="meta"><span class="state">${stateLabels[item.state] ? t(stateLabels[item.state]!) : escapeHtml(item.state)}</span> · ${withDate('Started {date}', language, item.createdAt, true)}</span></div></li>`).join('');
  const link = (page: number, label: AccountMessage, rel: 'prev' | 'next') =>
    `<a rel="${rel}" href="${APP_PATH}/activity?page=${page}">${t(label)}</a>`;
  const pager = activity.page > 1 || activity.hasNext
    ? `<nav class="pager" aria-label="${t('Pagination')}">${activity.page > 1 ? link(activity.page - 1, 'Previous page', 'prev') : ''}<span>${t('Page {page}', { page: String(activity.page) })}</span>${activity.hasNext ? link(activity.page + 1, 'Next page', 'next') : ''}</nav>`
    : '';
  const body = `<h1>${t('Activity')}</h1><p class="intro">${t('Your consultations from connected agents, newest first. This list is read only.')}</p>
${rows ? `<ul class="rows">${rows}</ul>` : `<p>${t('No consultations yet. They appear here after your agent starts one.')}</p>`}${pager}`;
  return frame({ language, linkedExpert, current: 'activity', title: titles.activity, body, languageHref: lang => `${APP_PATH}/activity?page=${activity.page}&lang=${encodeURIComponent(lang)}` });
}

export function accountPage({ language, email, linkedExpert }: AppPageContext & { email: string }): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const body = `<h1>${t('Account')}</h1><p class="intro">${t('You are signed in as {email}.', { email })}</p>
<h2>${t('Deactivate account')}</h2>
<p>${t('Deactivating your account revokes every API key and connected app, signs you out everywhere and stops your agents from reaching AskHuman. Your consultation history is kept.')}</p>
<form id="deactivate-form" novalidate>
<label for="confirm-email">${t('Type {email} to confirm', { email })}</label>
<input id="confirm-email" name="email" type="email" required maxlength="254" autocomplete="off" inputmode="email" aria-describedby="form-error">
<button class="button danger" type="submit" data-working="${escapeHtml(text('Deactivating…', language))}">${t('Deactivate account')}</button>
</form>
<p class="field-error" id="form-error" role="alert" hidden></p>`;
  return frame({ language, linkedExpert, current: 'account', title: titles.account, body, languageHref: lang => `${APP_PATH}/account?lang=${encodeURIComponent(lang)}` });
}

/** Every /app page of a deactivated account: nothing to manage, only the way out. */
export function deactivatedPage({ language }: AppPageContext): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const body = `<h1>${t('Account deactivated')}</h1><p class="field-error" role="alert">${t('This account is deactivated. Its keys and connected apps were revoked.')}</p>
<p class="field-error" id="form-error" role="alert" hidden></p>
<p><button class="button secondary" type="button" id="sign-out">${t('Sign out')}</button></p>`;
  const main = `<div id="app-root" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title: 'Account deactivated | AskHuman', main, script: 'app.js', wide: true,
    languageHref: lang => `${APP_PATH}?lang=${encodeURIComponent(lang)}` });
}
