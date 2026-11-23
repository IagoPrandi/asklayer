import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from './copy.js';
import { AUTH_BASE_PATH, SIGN_IN_PATH } from './auth.js';
import { shell, scopeLabels, type PortalNav } from './pages.js';
import { CREDENTIAL_LIFETIME_DAYS } from '../runtime/public-identity.js';
import { MAX_ACTIVE_KEYS, KEY_LABEL_MAX, type ApiKey } from './keys.js';
import type { ConnectedApp } from './apps.js';
import type { ActivityPage } from './activity.js';
import { mcpResource } from './oauth-urls.js';

export const APP_PATH = '/app';
const APP_SECTIONS = [
  { id: 'connect', path: APP_PATH, label: 'Connect' },
  { id: 'apps', path: `${APP_PATH}/apps`, label: 'Connected apps' },
  { id: 'activity', path: `${APP_PATH}/activity`, label: 'Activity' },
  { id: 'account', path: `${APP_PATH}/account`, label: 'Account' },
] as const satisfies readonly { id: string; path: string; label: AccountMessage }[];
type AppSection = (typeof APP_SECTIONS)[number]['id'];

const titles: Record<AppSection, AccountMessage> = {
  connect: 'Connect your agent | AskHuman', apps: 'Connected apps | AskHuman',
  activity: 'Activity | AskHuman', account: 'Account | AskHuman',
};

export type AppPageContext = { language: Language; supportEmail: string };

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

function appNav(language: Language, current: AppSection | undefined): PortalNav {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const links = APP_SECTIONS.map(section =>
    `<a href="${section.path}"${section.id === current ? ' aria-current="page"' : ''}>${t(section.label)}</a>`).join('');
  return { label: 'App navigation', links: `${links}<a class="nav-expert" href="/expert?lang=${language}">${t('Specialist portal')}</a>` };
}

type Frame = AppPageContext & { current: AppSection | undefined; title: AccountMessage; body: string; languageHref: (language: Language) => string };

function frame({ language, supportEmail, current, title, body, languageHref }: Frame): string {
  const main = `<div id="app-root" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title, main, script: 'app.js', languageHref, supportEmail, nav: appNav(language, current), wide: true });
}

function codeBlock(language: Language, id: string, what: AccountMessage, content: string): string {
  const label = escapeHtml(text('Copy {what}', language, { what: text(what, language) }));
  return `<div class="code"><pre id="${id}"><code>${escapeHtml(content)}</code></pre>
<button class="button secondary copy" type="button" data-copy="${id}" aria-label="${label}">${escapeHtml(text('Copy', language))}</button></div>`;
}

const CLIENTS = [
  { id: 'claude', label: 'Claude', title: 'Connect to Claude' },
  { id: 'chatgpt', label: 'ChatGPT', title: 'Connect to ChatGPT' },
  { id: 'claude-code', label: 'Claude Code', title: 'Connect to Claude Code' },
  { id: 'codex', label: 'Codex', title: 'Connect to Codex' },
  { id: 'other', label: 'Other clients', title: 'Connect another client' },
] as const satisfies readonly { id: string; label: AccountMessage; title: AccountMessage }[];

type ClientId = (typeof CLIENTS)[number]['id'];

/** Query links keep the selected OAuth guide bookmarkable and usable without JavaScript. */
export function connectPage({ language, supportEmail, origin, client }: AppPageContext & { origin: string; client?: unknown }): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const url = mcpResource(origin);
  const selected = CLIENTS.find(item => item.id === client) ?? CLIENTS[0];
  const href = (id: ClientId, lang: Language) => `${APP_PATH}?client=${id}&lang=${lang}`;
  const address = () => codeBlock(language, 'address', 'the MCP address', url);
  const step = (message: AccountMessage, content = '') => `<li><p>${t(message)}</p>${content}</li>`;
  const command = (id: string, value: string) => codeBlock(language, id, 'the command', value);
  let steps: string;
  let action = '';
  let help = '';
  switch (selected.id) {
    case 'claude': {
      const install = new URL('https://claude.ai/customize/connectors');
      install.search = new URLSearchParams({ modal: 'add-custom-connector', connectorName: 'AskHuman', connectorUrl: url }).toString();
      action = `<a class="button connect-primary" href="${escapeHtml(install.href)}" target="_blank" rel="noopener noreferrer">${t('Add AskHuman to Claude')} <span aria-hidden="true">↗</span></a>`;
      steps = step('Open the link to review the prefilled connector in Claude.')
        + step('Continue with the detected OAuth settings. Choose Sign in now, then sign in to AskHuman and allow access.')
        + step('Enable AskHuman from the + menu in your chat.');
      help = `<p class="connect-note">${t('On Team or Enterprise, an owner adds the connector in Organization settings before members can connect.')}</p>
<details class="connect-help"><summary>${t('Set up manually')}</summary><p>${t('In Claude, open Customize → Connectors and choose Add custom connector. Name it AskHuman and paste this address.')}</p>${address()}</details>`;
      break;
    }
    case 'chatgpt':
      steps = step('In ChatGPT on the web, enable developer mode. In Settings → Apps, choose Create. Workspace admins can also create it from Workspace settings → Apps.')
        + step('Name the app AskHuman, paste this MCP address and select OAuth.', address())
        + step('Select Scan Tools and sign in to AskHuman when prompted. Create the app, then select it in your chat.');
      help = `<p class="connect-note">${t('Your plan and workspace permissions determine whether you can create a custom app.')}</p>
<a class="connect-action" href="https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt" target="_blank" rel="noopener noreferrer">${t('Open ChatGPT setup guide')} <span aria-hidden="true">↗</span></a>`;
      break;
    case 'claude-code':
      steps = step('Add AskHuman from your terminal.', command('claude-code-add', `claude mcp add --transport http askhuman ${url}`))
        + step('In Claude Code, open the MCP menu, select AskHuman and sign in to allow access.', command('claude-code-login', '/mcp'));
      break;
    case 'codex':
      steps = step('Run this command in your terminal. Codex opens the sign-in page in your browser.', command('codex-add', `codex mcp add askhuman --url ${url}`))
        + step('Sign in to AskHuman and allow access.');
      help = `<details class="connect-help"><summary>${t('Open sign-in again')}</summary><p>${t('Run this command if the browser did not open or you closed it before finishing.')}</p>${command('codex-login', 'codex mcp login askhuman')}</details>`;
      break;
    case 'other':
      steps = step('In a client that supports OAuth, add a remote MCP server using Streamable HTTP.', address())
        + step('Select OAuth if your client asks for an authentication method. Sign in to AskHuman and allow access.');
      break;
  }
  const clients = CLIENTS.map(item => `<li><a href="${escapeHtml(href(item.id, language))}"${item === selected ? ' aria-current="page"' : ''}>${t(item.label)}</a></li>`).join('');
  const body = `<div class="connect-page">
<div class="connect-hero"><h1>${t('Connect your agent')}</h1>
<p>${t('Choose your client to add AskHuman and sign in to authorize the connection.')}</p></div>
<nav class="connect-clients" aria-label="${t('MCP clients')}"><ul>${clients}</ul></nav>
<section class="connect-guide" aria-labelledby="connect-guide-title">
<h2 id="connect-guide-title">${t(selected.title)}</h2>
${action}<ol class="connect-steps">${steps}</ol>${help}
<p class="field-error" id="form-error" role="alert" hidden></p><p class="status" id="status" role="status" aria-live="polite"></p>
</section></div>`;
  return frame({ language, supportEmail, current: 'connect', title: titles.connect, body, languageHref: lang => href(selected.id, lang) });
}

export function keysPage({ language, supportEmail, keys }: AppPageContext & { keys: readonly ApiKey[] }): string {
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
  return frame({ language, supportEmail, current: undefined, title: 'API keys | AskHuman', body, languageHref: lang => `${APP_PATH}/keys?lang=${encodeURIComponent(lang)}` });
}

export function appsPage({ language, supportEmail, apps }: AppPageContext & { apps: readonly ConnectedApp[] }): string {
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
  return frame({ language, supportEmail, current: 'apps', title: titles.apps, body, languageHref: lang => `${APP_PATH}/apps?lang=${encodeURIComponent(lang)}` });
}

const stateLabels: Readonly<Record<string, AccountMessage>> = {
  draft: 'Draft', active: 'Active', paused: 'Paused', completed: 'Completed', cancelled: 'Cancelled',
};

export function activityPage({ language, supportEmail, activity }: AppPageContext & { activity: ActivityPage }): string {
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
  return frame({ language, supportEmail, current: 'activity', title: titles.activity, body, languageHref: lang => `${APP_PATH}/activity?page=${activity.page}&lang=${encodeURIComponent(lang)}` });
}

export function accountPage({ language, supportEmail, email }: AppPageContext & { email: string }): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const body = `<h1>${t('Account')}</h1><p class="intro">${t('You are signed in as {email}.', { email })}</p>
<p class="actions-row"><a href="${APP_PATH}/keys?lang=${language}">${t('Manage API keys for scripts')}</a></p>
<h2>${t('Deactivate account')}</h2>
<p>${t('Deactivating your account revokes every API key and connected app, signs you out everywhere and stops your agents from reaching AskHuman. Your consultation history is kept.')}</p>
<form id="deactivate-form" novalidate>
<label for="confirm-email">${t('Type {email} to confirm', { email })}</label>
<input id="confirm-email" name="email" type="email" required maxlength="254" autocomplete="off" inputmode="email" aria-describedby="form-error">
<button class="button danger" type="submit" data-working="${escapeHtml(text('Deactivating…', language))}">${t('Deactivate account')}</button>
</form>
<p class="field-error" id="form-error" role="alert" hidden></p>`;
  return frame({ language, supportEmail, current: 'account', title: titles.account, body, languageHref: lang => `${APP_PATH}/account?lang=${encodeURIComponent(lang)}` });
}

/** Every /app page of a deactivated account: nothing to manage, only the way out. */
export function deactivatedPage({ language, supportEmail }: AppPageContext): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const body = `<h1>${t('Account deactivated')}</h1><p class="field-error" role="alert">${t('This account is deactivated. Its keys and connected apps were revoked.')}</p>
<p class="field-error" id="form-error" role="alert" hidden></p>
<p><button class="button secondary" type="button" id="sign-out">${t('Sign out')}</button></p>`;
  const main = `<div id="app-root" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title: 'Account deactivated | AskHuman', main, script: 'app.js', wide: true, supportEmail,
    languageHref: lang => `${APP_PATH}?lang=${encodeURIComponent(lang)}` });
}
