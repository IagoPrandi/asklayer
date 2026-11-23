import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from '../accounts/copy.js';
import { SIGN_IN_PATH } from '../accounts/auth.js';
import { withDate } from '../accounts/app-pages.js';
import { shell, type PortalNav } from '../accounts/pages.js';
import type { ReviewStatus } from '../expert-portal/service.js';
import type { AuditAction, AuditRow, AuditTarget } from './audit.js';
import { REVIEW_STATUSES, type ExpertDetail, type ExpertPage, type ExpertSummary } from './experts.js';
import type { OperationsView } from './operations.js';
import type { UserDetail, UserPage, UserSummary } from './users.js';

export const ADMIN_PATH = '/admin';
export const ADMIN_SECTIONS = [
  { id: 'queue', path: ADMIN_PATH, label: 'Review queue' },
  { id: 'experts', path: `${ADMIN_PATH}/experts`, label: 'Specialists' },
  { id: 'users', path: `${ADMIN_PATH}/users`, label: 'Accounts' },
  { id: 'operations', path: `${ADMIN_PATH}/operations`, label: 'Operation' },
  { id: 'audit', path: `${ADMIN_PATH}/audit`, label: 'Audit' },
] as const satisfies readonly { id: string; path: string; label: AccountMessage }[];
type Section = (typeof ADMIN_SECTIONS)[number]['id'];

export type AdminContext = { language: Language; supportEmail: string };

/** Messages the page script shows; every answer an action can get has one, so none is swallowed. */
function scriptMessages(language: Language): string {
  return escapeHtml(JSON.stringify({
    NETWORK: text('We could not reach AskHuman. Check your connection and try again.', language),
    GENERIC: text('Something went wrong. Please try again.', language),
    SIGN_OUT: text('Sign-out failed. Please try again.', language),
    DONE: text('Done. The action was recorded in the audit.', language),
    JUSTIFICATION_REQUIRED: text('Write a justification of 10 to 1,000 characters.', language),
    INVALID_REVIEW_TRANSITION: text('This specialist cannot take that decision in their current status. Reload the page.', language),
    ADMIN_ACCOUNT_PROTECTED: text('An administrator account cannot be deactivated here.', language),
    NOT_FOUND: text('This item is no longer available. Reload the page.', language),
    SESSION_ENDED: text('Your administrator session ended. Reload the page.', language),
    ADMIN_REQUIRED: text('Your account is not an administrator.', language),
    NO_ACCOUNT: text('No WhatsApp account is bound, so the intake cannot be changed.', language),
  }));
}

function adminNav(language: Language, current: Section | undefined): PortalNav {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const links = ADMIN_SECTIONS.map(section =>
    `<a href="${section.path}"${section.id === current ? ' aria-current="page"' : ''}>${t(section.label)}</a>`).join('');
  return { label: 'Admin navigation', links };
}

type Frame = { language: Language; supportEmail: string; current?: Section | undefined; title: AccountMessage; body: string; path: string };
function frame({ language, supportEmail, current, title, body, path }: Frame): string {
  const main = `<div id="admin-root" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title, main, script: 'admin.js', nav: adminNav(language, current), wide: true, supportEmail,
    languageHref: lang => `${path}${path.includes('?') ? '&' : '?'}lang=${encodeURIComponent(lang)}` });
}

/** The status line and the error line every page carries; the content region is the one the script refreshes after an action. */
const feedback = `<p class="field-error" id="form-error" role="alert" hidden></p><p class="status" id="status" role="status" aria-live="polite" tabindex="-1"></p>`;
const content = (body: string) => `<div id="admin-content" data-refresh>${body}</div>`;

const statusLabels: Record<ReviewStatus, AccountMessage> = {
  pending_review: 'Pending review', approved: 'Approved', needs_information: 'More information requested', suspended: 'Suspended',
};

type Translate = (message: AccountMessage, params?: Record<string, string>) => string;
const translator = (language: Language): Translate => (message, params) => escapeHtml(text(message, language, params));

function pager(language: Language, path: string, query: URLSearchParams, page: number, hasNext: boolean): string {
  if (page === 1 && !hasNext) return '';
  const t = translator(language);
  const link = (target: number, label: AccountMessage, rel: 'prev' | 'next') => {
    const next = new URLSearchParams(query);
    next.set('page', String(target));
    return `<a rel="${rel}" href="${path}?${escapeHtml(next.toString())}">${t(label)}</a>`;
  };
  return `<nav class="pager" aria-label="${t('Pagination')}">${page > 1 ? link(page - 1, 'Previous page', 'prev') : ''}<span>${t('Page {page}', { page: String(page) })}</span>${hasNext ? link(page + 1, 'Next page', 'next') : ''}</nav>`;
}

// ---------------------------------------------------------------- access pages
export function accessDeniedPage({ language, supportEmail }: AdminContext): string {
  const t = translator(language);
  const body = `<h1>${t('Access denied')}</h1><p class="field-error" role="alert">${t('This area is for AskHuman administrators. Your account is not one.')}</p>
${feedback}<p><button class="button secondary" type="button" id="sign-out">${t('Sign out')}</button></p>`;
  const main = `<div id="admin-root" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title: 'Admin access | AskHuman', main, script: 'admin.js', wide: true, supportEmail, languageHref: lang => `${ADMIN_PATH}?lang=${encodeURIComponent(lang)}` });
}

export function sessionExpiredPage({ language, supportEmail }: AdminContext): string {
  const t = translator(language);
  const body = `<h1>${t('Sign in again')}</h1><p class="field-error" role="alert">${t('For safety, an administrator session lasts at most 12 hours. Sign out and sign in again to continue.')}</p>
${feedback}<p><button class="button" type="button" id="sign-out">${t('Sign out and sign in again')}</button></p>`;
  const main = `<div id="admin-root" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title: 'Admin access | AskHuman', main, script: 'admin.js', wide: true, supportEmail, languageHref: lang => `${ADMIN_PATH}?lang=${encodeURIComponent(lang)}` });
}

const noticeMessages: Readonly<Record<string, AccountMessage>> = {
  EXPERT_NOT_FOUND: 'Specialist not found.', USER_NOT_FOUND: 'Account not found.',
  INVALID_FILTER: 'The filter or the page number is invalid.', INVALID_PAGE: 'The filter or the page number is invalid.',
  WHATSAPP_ACCOUNT_UNBOUND: 'No WhatsApp account is bound in the database.',
  WHATSAPP_ACCOUNT_AMBIGUOUS: 'More than one WhatsApp account is bound in the database.',
};
/** A request an administrator made that cannot be answered (a missing record, a bad filter): explicit, never an empty page. */
export function adminNoticePage({ language, supportEmail, code }: AdminContext & { code: string }): string {
  const t = translator(language);
  const body = `<h1>${t('Request not completed')}</h1><p class="field-error" role="alert">${t(noticeMessages[code] ?? 'This request could not be completed.')}</p>${feedback}`;
  return frame({ language, supportEmail, title: 'Review queue | AskHuman', body, path: ADMIN_PATH });
}

// ---------------------------------------------------------------- specialists
function expertRow(expert: ExpertSummary, language: Language): string {
  const t = translator(language);
  const name = expert.profileSaved ? escapeHtml(expert.name) : t('Profile not saved yet');
  const specialty = expert.profileSaved ? ` · ${escapeHtml(expert.specialty)}` : '';
  const linkedin = expert.linkedin ? ` · <a href="${escapeHtml(expert.linkedin)}" target="_blank" rel="noopener noreferrer">${t('LinkedIn profile')}</a>` : '';
  const submitted = expert.submittedAt ? withDate('Submitted {date}', language, expert.submittedAt, true) : t('Checklist not completed yet');
  const badge = (done: boolean, yes: AccountMessage, no: AccountMessage) => `<span class="badge${done ? ' done' : ''}">${t(done ? yes : no)}</span>`;
  const { checklist } = expert;
  return `<li class="row"><div class="row-main"><a href="${ADMIN_PATH}/experts/${expert.id}"><strong>${name}</strong></a>
<span class="meta">${t(statusLabels[expert.status])}${specialty}${linkedin} · ${submitted}</span>
<span class="badges">${badge(checklist.link, 'WhatsApp linked', 'WhatsApp not linked')}${badge(checklist.profile, 'Profile complete', 'Profile incomplete')}${badge(checklist.terms, 'Terms accepted', 'Terms not accepted')}${badge(checklist.free, 'Free mode', 'Charges for answers')}</span></div></li>`;
}

export function queuePage({ language, supportEmail, queue }: AdminContext & { queue: ExpertPage }): string {
  const t = translator(language);
  const rows = queue.items.map(expert => expertRow(expert, language)).join('');
  const body = `<h1>${t('Review queue')}</h1><p class="intro">${t('Specialists waiting for a review, those who finished the checklist first. They stay eligible while they wait. Every decision is recorded in the audit with its justification.')}</p>
${rows ? `<ul class="rows">${rows}</ul>` : `<p>${t('No specialist is waiting for a review.')}</p>`}${pager(language, ADMIN_PATH, new URLSearchParams(), queue.page, queue.hasNext)}`;
  return frame({ language, supportEmail, current: 'queue', title: 'Review queue | AskHuman', body, path: queue.page > 1 ? `${ADMIN_PATH}?page=${queue.page}` : ADMIN_PATH });
}

export function expertsPage({ language, supportEmail, result, status, specialty }: AdminContext & { result: ExpertPage; status: ReviewStatus | undefined; specialty: string }): string {
  const t = translator(language);
  const query = new URLSearchParams();
  if (status) query.set('status', status);
  if (specialty) query.set('specialty', specialty);
  const options = [`<option value=""${status ? '' : ' selected'}>${t('Any status')}</option>`,
    ...REVIEW_STATUSES.map(value => `<option value="${value}"${value === status ? ' selected' : ''}>${t(statusLabels[value])}</option>`)].join('');
  const rows = result.items.map(expert => expertRow(expert, language)).join('');
  const body = `<h1>${t('Search specialists')}</h1><p class="intro">${t('Find specialists by review status and by part of the specialty.')}</p>
<form class="filters" method="get" action="${ADMIN_PATH}/experts">
<label for="f-status">${t('Review status')}</label><select id="f-status" name="status">${options}</select>
<label for="f-specialty">${t('Specialty')}</label><input id="f-specialty" name="specialty" type="search" maxlength="120" autocomplete="off" value="${escapeHtml(specialty)}">
<button class="button" type="submit">${t('Search')}</button></form>
${rows ? `<ul class="rows">${rows}</ul>` : `<p>${t('No specialist matches this search.')}</p>`}${pager(language, `${ADMIN_PATH}/experts`, query, result.page, result.hasNext)}`;
  return frame({ language, supportEmail, current: 'experts', title: 'Specialists | AskHuman', body, path: `${ADMIN_PATH}/experts${query.size ? `?${query.toString()}` : ''}` });
}

const actionLabels: Record<AuditAction, AccountMessage> = {
  expert_approved: 'Specialist approved', expert_information_requested: 'Information requested from the specialist',
  expert_suspended: 'Specialist suspended', expert_reactivated: 'Specialist reactivated',
  user_deactivated: 'Account deactivated by an administrator', credential_revoked: 'Key revoked', app_revoked: 'Application revoked',
  accepting_work_paused: 'Intake paused', accepting_work_resumed: 'Intake resumed',
};
const targetLabels: Record<AuditTarget, AccountMessage> = {
  expert: 'specialist', user: 'account', credential: 'key', app: 'application', whatsapp_account: 'WhatsApp account',
};
const actorLabels: Readonly<Record<string, AccountMessage>> = { expert: 'specialist', admin: 'administrator', system: 'system' };
const eventLabels: Readonly<Record<string, AccountMessage>> = {
  approved: 'approved', needs_information: 'needs_information', suspended: 'suspended', reactivated: 'reactivated', submitted: 'submitted',
  linked: 'linked', claimed: 'claimed', paused: 'paused', resumed: 'resumed',
};

function auditRows(rows: readonly AuditRow[], language: Language, withTarget: boolean): string {
  const t = translator(language);
  return rows.map(row => `<li class="row"><div class="row-main"><strong>${t(actionLabels[row.action])}</strong>
<span class="meta">${withTarget ? `${t(targetLabels[row.targetType])} <code>${escapeHtml(row.targetId)}</code> · ` : ''}${t('by {actor}', { actor: row.actor })} · ${withDate('Created {date}', language, row.createdAt, true)}</span>
<span class="note">${escapeHtml(row.justification)}</span></div></li>`).join('');
}

/** A form that sends one decision with its justification; the script posts it as JSON and refreshes the page. */
function decisionForm(language: Language, o: { path: string; id: string; label: AccountMessage; working: AccountMessage; message?: AccountMessage; danger?: boolean; accepting?: boolean }): string {
  const t = translator(language);
  return `<form class="decision" data-admin-action data-path="${escapeHtml(o.path)}"${o.accepting === undefined ? '' : ` data-accepting="${o.accepting}"`} novalidate>
<label for="${escapeHtml(o.id)}">${t(o.message ?? 'Justification (10 to 1,000 characters). It is recorded in the audit.')}</label>
<textarea id="${escapeHtml(o.id)}" name="reason" rows="3" required maxlength="1000" autocomplete="off"></textarea>
<button class="button${o.danger ? ' danger' : ''}" type="submit" data-working="${escapeHtml(text(o.working, language))}">${t(o.label)}</button></form>`;
}

export function expertPage({ language, supportEmail, expert }: AdminContext & { expert: ExpertDetail }): string {
  const t = translator(language);
  const base = `${ADMIN_PATH}/experts/${expert.id}`;
  const row = (label: AccountMessage, value: string) => `<li class="row"><span class="row-label">${t(label)}</span><span class="row-value">${value}</span></li>`;
  const done = (value: boolean) => `<span class="badge${value ? ' done' : ''}">${t(value ? 'Done' : 'To do')}</span>`;
  const title = expert.profileSaved ? escapeHtml(expert.name) : t('Profile not saved yet');
  const profile = `<ul class="rows">
${row('Specialty', expert.profileSaved ? escapeHtml(expert.specialty) : '—')}
${row('Education', expert.education ? escapeHtml(expert.education) : t('Not provided'))}
${row('LinkedIn profile', expert.linkedin ? `<a href="${escapeHtml(expert.linkedin)}" target="_blank" rel="noopener noreferrer">${escapeHtml(expert.linkedin)}</a>` : t('Not provided'))}
${row('Account e-mail', expert.accountEmail ? escapeHtml(expert.accountEmail) : t('Not provided'))}
${row('Billing', t(expert.charges ? 'Charges for answers' : 'Free mode'))}
${row('Invitations paused by the specialist', expert.pausedAt ? withDate('Paused since {date}', language, expert.pausedAt, true) : t('Not paused'))}
${row('Receives invitations', t(expert.eligible ? 'Yes: listed in the catalog and invited' : 'No: not listed and not invited'))}</ul>`;
  const checklist = `<ul class="rows">
${row('WhatsApp linked', done(expert.checklist.link))}${row('Profile complete', done(expert.checklist.profile))}
${row('Terms accepted', done(expert.checklist.terms))}${row('Free mode', done(expert.checklist.free))}</ul>`;
  const channels = expert.channels.length
    ? `<ul class="rows">${expert.channels.map(channel => `<li class="row"><div class="row-main"><strong>${escapeHtml(channel.channel)}</strong>
<span class="meta">${t('Destination {destination}', { destination: channel.destination })} · ${t(channel.active ? 'Active channel' : 'Inactive channel')}</span>
<span class="meta">${channel.consentAt && channel.consentVersion ? withDate('Consent given {date} (version {version})', language, channel.consentAt, true).replace('{version}', escapeHtml(channel.consentVersion)) : t('No consent')}</span></div></li>`).join('')}</ul>`
    : `<p>${t('No channel is linked.')}</p>`;
  const history = expert.history.length
    ? `<ul class="rows">${expert.history.map(event => `<li class="row"><div class="row-main"><strong>${eventLabels[event.kind] ? t(eventLabels[event.kind]!) : escapeHtml(event.kind)}</strong>
<span class="meta">${t('by {actor}', { actor: actorLabels[event.actor] ? text(actorLabels[event.actor]!, language) : event.actor })} · ${withDate('Created {date}', language, event.createdAt, true)}</span>${event.note ? `<span class="note">${escapeHtml(event.note)}</span>` : ''}</div></li>`).join('')}</ul>`
    : `<p>${t('No review event yet.')}</p>`;
  const forms: string[] = [];
  if (expert.status === 'pending_review' || expert.status === 'needs_information') {
    forms.push(`<section class="decision-box"><h3>${t('Approve')}</h3>${decisionForm(language, { path: `${base}/approve`, id: 'reason-approve', label: 'Approve', working: 'Approving…' })}</section>`);
    forms.push(`<section class="decision-box"><h3>${t('Request information')}</h3>${decisionForm(language, { path: `${base}/request-information`, id: 'reason-information', label: 'Request information', working: 'Requesting…',
      message: 'Message to the specialist (10 to 1,000 characters). It is also the justification in the audit, and the specialist reads it on their page.' })}</section>`);
  }
  if (expert.status !== 'suspended')
    forms.push(`<section class="decision-box"><h3>${t('Suspend')}</h3><p class="hint">${t('Suspending removes the specialist from the catalog and from every invitation at once.')}</p>${decisionForm(language, { path: `${base}/suspend`, id: 'reason-suspend', label: 'Suspend', working: 'Suspending…', danger: true })}</section>`);
  else
    forms.push(`<section class="decision-box"><h3>${t('Reactivate')}</h3><p class="hint">${t('Reactivating approves the specialist again and returns them to the catalog if the checklist is complete.')}</p>${decisionForm(language, { path: `${base}/reactivate`, id: 'reason-reactivate', label: 'Reactivate', working: 'Reactivating…' })}</section>`);
  const body = `<p class="meta"><a href="${ADMIN_PATH}/experts">${t('Specialists')}</a></p><h1>${title}</h1><p class="intro">${t('Self-declared profile and the checklist of one specialist. Contact details are not shown; the specialist is reached through the portal and WhatsApp.')}</p>
${feedback}${content(`<p class="banner ${expert.status === 'suspended' ? 'warn' : 'ok'}" role="status">${t(statusLabels[expert.status])}${expert.note ? ` — ${escapeHtml(expert.note)}` : ''}</p>
<h2>${t('Specialist')}</h2>${profile}<h2>${t('Checklist')}</h2>${checklist}<h2>${t('Channels')}</h2>${channels}
<h2>${t('Decisions')}</h2>${forms.join('')}<h2>${t('Review history')}</h2>${history}
<h2>${t('Audit trail')}</h2>${expert.audit.length ? `<ul class="rows">${auditRows(expert.audit, language, false)}</ul>` : `<p>${t('No action recorded yet.')}</p>`}`)}`;
  return frame({ language, supportEmail, current: 'experts', title: 'Specialist review | AskHuman', body, path: base });
}

// ---------------------------------------------------------------- accounts
function userRow(user: UserSummary, language: Language): string {
  const t = translator(language);
  const state = user.deactivatedAt ? withDate('Deactivated {date}', language, user.deactivatedAt) : user.hasOwner ? t('Active') : t('No MCP owner');
  const counts = withDate('Created {date} · {keys} active keys · {apps} connected apps', language, user.createdAt)
    .replace('{keys}', String(user.activeKeys)).replace('{apps}', String(user.apps));
  return `<li class="row"><div class="row-main"><a href="${ADMIN_PATH}/users/${encodeURIComponent(user.id)}"><strong>${escapeHtml(user.email)}</strong></a>
<span class="meta">${escapeHtml(user.name)} · ${t('Role: {role}', { role: user.role })} · ${state}</span><span class="meta">${counts}</span></div>
${user.expertId ? `<a class="button secondary" href="${ADMIN_PATH}/experts/${user.expertId}">${t('Open the specialist')}</a>` : ''}</li>`;
}

export function usersPage({ language, supportEmail, result, query }: AdminContext & { result: UserPage; query: string }): string {
  const t = translator(language);
  const search = new URLSearchParams();
  if (query) search.set('q', query);
  const rows = result.items.map(user => userRow(user, language)).join('');
  const body = `<h1>${t('Search accounts')}</h1><p class="intro">${t('Find an account by part of its e-mail or by its exact account id. Without a search, the newest accounts are listed.')}</p>
<form class="filters" method="get" action="${ADMIN_PATH}/users">
<label for="f-q">${t('E-mail or account id')}</label><input id="f-q" name="q" type="search" maxlength="254" autocomplete="off" value="${escapeHtml(query)}">
<button class="button" type="submit">${t('Search')}</button></form>
${rows ? `<ul class="rows">${rows}</ul>` : `<p>${t('No account matches this search.')}</p>`}${pager(language, `${ADMIN_PATH}/users`, search, result.page, result.hasNext)}`;
  return frame({ language, supportEmail, current: 'users', title: 'Accounts | AskHuman', body, path: `${ADMIN_PATH}/users${search.size ? `?${search.toString()}` : ''}` });
}

export function userPage({ language, supportEmail, user }: AdminContext & { user: UserDetail }): string {
  const t = translator(language);
  const base = `${ADMIN_PATH}/users/${encodeURIComponent(user.id)}`;
  const row = (label: AccountMessage, value: string) => `<li class="row"><span class="row-label">${t(label)}</span><span class="row-value">${value}</span></li>`;
  const state = user.deactivatedAt ? withDate('Deactivated {date}', language, user.deactivatedAt, true) : user.hasOwner ? t('Active') : t('No MCP owner');
  const profile = `<ul class="rows">${row('E-mail or account id', escapeHtml(user.email))}${row('Name', escapeHtml(user.name))}
${row('Role', t('{role}. Changed only from the command line.', { role: user.role }))}${row('Status', state)}
${user.expertId ? row('Specialist', `<a href="${ADMIN_PATH}/experts/${user.expertId}">${t('Open the specialist')}</a>`) : ''}</ul>`;
  const keys = user.keys.length ? `<ul class="rows">${user.keys.map(key => {
    const name = key.label ?? text('Unnamed key', language);
    const used = key.lastUsedAt ? withDate('Last used {date}', language, key.lastUsedAt, true) : t('Never used');
    return `<li class="row"><div class="row-main"><strong>${escapeHtml(name)}</strong>${key.prefix ? ` <code>${escapeHtml(key.prefix)}…</code>` : ''}
<span class="meta">${withDate('Created {date}', language, key.createdAt)} · ${withDate('Expires {date}', language, key.expiresAt)} · ${used}</span></div>
<details class="inline-action"><summary>${t('Revoke key')}</summary><p class="hint">${t('Revokes the key now. The account keeps its other access.')}</p>
${decisionForm(language, { path: `${base}/keys/${key.id}/revoke`, id: `reason-key-${key.id}`, label: 'Revoke access', working: 'Revoking…', danger: true })}</details></li>`;
  }).join('')}</ul>` : `<p>${t('No active key.')}</p>`;
  const apps = user.connectedApps.length ? `<ul class="rows">${user.connectedApps.map(app => {
    const name = app.name || text('Unnamed application', language);
    const scopes = app.scopes.join(', ');
    return `<li class="row"><div class="row-main"><strong>${escapeHtml(name)}</strong>
<span class="meta">${withDate('Connected {date}', language, app.connectedAt)}</span><span class="meta">${t('Permissions: {scopes}', { scopes })}</span></div>
<details class="inline-action"><summary>${t('Revoke application')}</summary><p class="hint">${t('Revokes the consent and the tokens of this application. Access it already holds stops within 15 minutes.')}</p>
${decisionForm(language, { path: `${base}/apps/${encodeURIComponent(app.consentId)}/revoke`, id: `reason-app-${app.consentId}`, label: 'Revoke access', working: 'Revoking…', danger: true })}</details></li>`;
  }).join('')}</ul>` : `<p>${t('No connected application.')}</p>`;
  let deactivate: string;
  if (user.role === 'admin') deactivate = `<p class="callout">${t('An administrator account cannot be deactivated here. Remove its role from the command line first.')}</p>`;
  else if (user.deactivatedAt) deactivate = `<p class="callout">${t('This account is already deactivated.')}</p>`;
  else if (!user.hasOwner) deactivate = `<p class="callout">${t('No MCP owner')}</p>`;
  else deactivate = `<p class="hint">${t('Deactivating revokes every key and connected app, signs the person out everywhere and stops their agents from reaching AskHuman. Consultation history is kept.')}</p>
${decisionForm(language, { path: `${base}/deactivate`, id: 'reason-deactivate', label: 'Deactivate account', working: 'Deactivating…', danger: true })}`;
  const body = `<p class="meta"><a href="${ADMIN_PATH}/users">${t('Accounts')}</a></p><h1>${escapeHtml(user.email)}</h1><p class="intro">${t('The account, its keys and the apps it allowed. Consultation content is never shown here.')}</p>
${feedback}${content(`${profile}<h2>${t('Active keys')}</h2>${keys}<h2>${t('Connected apps')}</h2>${apps}<h2>${t('Deactivate this account')}</h2>${deactivate}
<h2>${t('Audit trail')}</h2>${user.audit.length ? `<ul class="rows">${auditRows(user.audit, language, false)}</ul>` : `<p>${t('No action recorded yet.')}</p>`}`)}`;
  return frame({ language, supportEmail, current: 'users', title: 'Account detail | AskHuman', body, path: base });
}

// ---------------------------------------------------------------- operation and audit
export function operationsPage({ language, supportEmail, view, runbookUrl }: AdminContext & { view: OperationsView; runbookUrl?: string | undefined }): string {
  const t = translator(language);
  const row = (label: AccountMessage, value: string) => `<li class="row"><span class="row-label">${t(label)}</span><span class="row-value">${value}</span></li>`;
  const yesNo = (value: boolean) => t(value ? 'Yes' : 'No');
  const counts = `<ul class="rows">${row('Accepting new work', yesNo(view.accepting_work))}
${row('Open consultations', String(view.open_calls))}${row('Active invitations', String(view.active_invitations))}
${row('Pending inbound events', String(view.pending_input))}${row('Pending outbound messages', String(view.pending_output))}
${row('Uncertain outbound messages', String(view.uncertain_output))}${row('Open financial rounds', String(view.financial_rounds))}
${row('Blocked notices', String(view.blocked_notices))}${row('Safe to stop the worker', yesNo(view.safeToStop))}
${row('Last inbound WhatsApp activity', view.lastInboundAt ? withDate('Last event {date}', language, view.lastInboundAt, true) : t('No inbound activity recorded.'))}</ul>
<p class="hint">${t('This is only the date of the last event stored in the database. It does not say whether the worker is running.')}</p>${view.changedAt ? `<p class="meta">${withDate('Intake changed {date}', language, view.changedAt, true)}</p>` : ''}`;
  const specialists = `<ul class="rows">${(['pending_review', 'approved', 'needs_information', 'suspended'] as const).map(status => row(statusLabels[status], String(view.specialists[status]))).join('')}</ul>`;
  const toggle = view.accepting_work
    ? `<p class="hint">${t('Pausing stops new work for every specialist. Work already in progress continues.')}</p>${decisionForm(language, { path: `${ADMIN_PATH}/operations/accepting-work`, id: 'reason-intake', label: 'Pause intake', working: 'Pausing…', danger: true, accepting: false })}`
    : decisionForm(language, { path: `${ADMIN_PATH}/operations/accepting-work`, id: 'reason-intake', label: 'Resume intake', working: 'Resuming…', accepting: true });
  const runbook = runbookUrl
    ? `<a href="${escapeHtml(runbookUrl)}" target="_blank" rel="noopener noreferrer">${t('the pre-registration runbook')}</a>`
    : `<code>docs/expert-landing.md</code>`;
  const body = `<h1>${t('Operation')}</h1><p class="intro">${t('Counts from the WhatsApp operation and the intake switch. Nothing here shows a destination, a message or a key.')}</p>
${feedback}${content(`<h2>${t('Intake')}</h2>${counts}<h2>${t('Specialists by review status')}</h2>${specialists}${toggle}`)}
<p>${escapeHtml(text('Pre-registrations from the landing page stay on the command line. The runbook is {runbook}.', language, { runbook: '%%RUNBOOK%%' })).replace('%%RUNBOOK%%', runbook)}</p>`;
  return frame({ language, supportEmail, current: 'operations', title: 'Operation | AskHuman', body, path: `${ADMIN_PATH}/operations` });
}

export function auditPage({ language, supportEmail, audit }: AdminContext & { audit: { items: AuditRow[]; page: number; hasNext: boolean } }): string {
  const t = translator(language);
  const body = `<h1>${t('Audit trail')}</h1><p class="intro">${t('Every action taken here, newest first. Entries are only added; none is changed or removed.')}</p>
${audit.items.length ? `<ul class="rows">${auditRows(audit.items, language, true)}</ul>` : `<p>${t('No action recorded yet.')}</p>`}${pager(language, `${ADMIN_PATH}/audit`, new URLSearchParams(), audit.page, audit.hasNext)}`;
  return frame({ language, supportEmail, current: 'audit', title: 'Audit | AskHuman', body, path: audit.page > 1 ? `${ADMIN_PATH}/audit?page=${audit.page}` : `${ADMIN_PATH}/audit` });
}
