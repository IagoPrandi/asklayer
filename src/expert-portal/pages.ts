import type { PrivacySettings } from './privacy.js';
import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from '../accounts/copy.js';
import { AUTH_BASE_PATH, SIGN_IN_PATH } from '../accounts/auth.js';
import { shell, type PortalNav } from '../accounts/pages.js';
import { withDate } from '../accounts/app-pages.js';
import { registrationFieldMax, type ProfileField } from '../channels/registration-profile.js';
import { ADDITIONAL_INFORMATION_MAX, PROFESSIONAL_COUNTRY_MAX } from '../interactions/schema.js';
import { WHATSAPP_CONSENT_VERSION } from '../whatsapp/participation-notice.js';
import { agentView, listOf, type AgentViewInput, type Shared } from './agent-view.js';
import { WEB_PARTICIPATION_NOTICE } from './copy.js';
import { countryOptions, formatContactPhone } from './profile-format.js';
import { LINK_CODE_MINUTES, activationComplete, availabilityOf, participationDone, type Availability, type ConflictCode, type ExpertView, type ReviewStatus } from './service.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';

export const EXPERT_PATH = '/expert';
export const SETTINGS_PATH = `${EXPERT_PATH}/settings`;
export const HISTORY_PATH = `${EXPERT_PATH}/history`;
/** The three areas of the portal (D-E26-3); sign-out lives in the header, the agent area is reached from /app. */
const EXPERT_SECTIONS = [
  { id: 'profile', path: EXPERT_PATH, label: 'Profile' },
  { id: 'history', path: HISTORY_PATH, label: 'History' },
  { id: 'settings', path: SETTINGS_PATH, label: 'Settings' },
] as const satisfies readonly { id: string; path: string; label: AccountMessage }[];
export type Section = (typeof EXPERT_SECTIONS)[number]['id'];

export type ExpertPageContext = { language: Language; supportEmail: string; whatsappNumber: string };

const sharedLabels = {
  specialty: 'your specialty', name: 'your name', organization: 'your organization', country: 'your country', email: 'your e-mail', linkedin: 'your LinkedIn',
} as const satisfies Record<Shared, AccountMessage>;

/** Messages the page script shows; every answer it can meet has one, so none is swallowed. */
function scriptMessages(language: Language): string {
  const t = (message: AccountMessage) => text(message, language);
  return escapeHtml(JSON.stringify({
    COPIED: t('Copied'),
    COPY_FAILED: t('Copy failed. Select the text and copy it manually.'),
    NETWORK: t('We could not reach AskHuman. Check your connection and try again.'),
    GENERIC: t('Something went wrong. Please try again.'),
    SIGN_OUT: t('Sign-out failed. Please try again.'),
    EXPERT_LINK_REQUIRED: t('Link your WhatsApp number first.'),
    EXPERT_ALREADY_LINKED: t('This account is already linked to a specialist. Reload the page.'),
    LINK_RATE_LIMITED: t('Too many link codes. Try again later.'),
    LINK_IN_PROGRESS: t('A link code is already being created. Try again.'),
    TERMS_VERSION_CHANGED: t('The terms changed. Reload the page and review them.'),
    PRIVACY_INVALID: t('Enter a valid organization before enabling disclosure.'),
    PRIVACY_CONTACT_REQUIRES_NAME: t('Share your name before sharing your e-mail or LinkedIn.'),
    PERSONAL_CONTACT_NOT_ALLOWED: t('Remove email addresses, phone numbers and links from the organization.'),
    PROFILE_INVALID: t('Check the highlighted fields and try again.'),
    ISSUE_additional: t('The public profile has an invalid value. Check the fields and try again.'),
    ISSUE_control: t('Use a single line without control or invisible characters.'),
    ISSUE_length: t('Enter 1 to {max} characters.'),
    ISSUE_email: t('Enter a valid email address.'),
    ISSUE_phone: t('Enter a valid phone number with its area code. Select your country if needed.'),
    ISSUE_linkedin: t('Enter a LinkedIn profile address such as https://www.linkedin.com/in/your-profile.'),
    CHANGES_SAVED: t('Changes saved.'),
    DATA_SAVED: t('Your details were saved.'),
    VISIBILITY_SAVED: t('Your visibility choices were saved.'),
    DATA_FAILED: t('Your details were not saved: {reason}'),
    VISIBILITY_FAILED: t('Your visibility choices were not saved: {reason}'),
    PARTICIPATION_CONFIRMED: t('Participation confirmed.'),
    ACTIVATION_COMPLETE: t('Activation complete. You can receive invitations.'),
    PAUSED: t('Invitations paused.'),
    RESUMED: t('Invitations resumed.'),
    CODE_READY: t('Your code is ready. Send it on WhatsApp.'),
    INTERACTION_LANGUAGE_INVALID: t('Select a supported language.'),
    LANGUAGE_SAVED: t('Conversation language saved.'),
    EMAIL_CONFIRMATION_MISMATCH: t('The e-mail does not match this account.'),
    ACCOUNT_DEACTIVATED: t('This account is deactivated. Its keys and connected apps were revoked.'),
    HIST_SHOW_ALL: t('Show all'),
    HIST_SHOW_LESS: t('Show less'),
    HIST_EXPAND_ALL: t('Expand all'),
    HIST_COLLAPSE_ALL: t('Collapse all'),
    HIST_ROUNDS_SHOWN: t('Showing {shown} of {total} rounds'),
    UNSAVED: t('You have unsaved changes.'),
    SAVING: t('Saving…'),
    CARD_NAME_EMPTY: t('Your name'),
    CARD_SPECIALTY_EMPTY: t('Your specialty'),
    CARD_HIDDEN: t('Specialist (identity hidden)'),
    CARD_PRIVACY_SHARED: t('Phone and education are never shown.'),
    CARD_PRIVACY_HIDDEN: t('Name and contact are hidden. Phone and education are never shown.'),
    SEES: t('Agents will see {items}. Your education and phone are never shared. You can change this whenever you want in “About you”.'),
    ...Object.fromEntries(Object.entries(sharedLabels).map(([key, label]) => [`SHARED_${key}`, t(label)])),
  }));
}

function expertNav(language: Language, current: Section): PortalNav {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  return { label: 'Specialist navigation', links: EXPERT_SECTIONS.map(section =>
    `<a href="${section.path}"${section.id === current ? ' aria-current="page"' : ''}>${t(section.label)}</a>`).join('') };
}

/** `path` may carry a query (the history filters): the language switch keeps it and only `lang` changes. */
export type Frame = { language: Language; supportEmail: string; current: Section; title: AccountMessage; body: string; path: string };
const withLanguage = (path: string, lang: Language): string => {
  const url = new URL(path, 'https://portal.invalid');
  url.searchParams.set('lang', lang);
  return `${url.pathname}${url.search}`;
};
export function frame({ language, supportEmail, current, title, body, path }: Frame): string {
  const main = `<div id="expert-root" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title, main, script: 'expert.js', nav: expertNav(language, current), wide: true, supportEmail,
    languageHref: lang => withLanguage(path, lang) });
}

const feedback = `<p class="field-error" id="form-error" role="alert" hidden></p><p class="status" id="status" role="status" aria-live="polite"></p>`;

const reviewLabels: Record<ReviewStatus, AccountMessage> = {
  pending_review: 'Pending review', approved: 'Approved', needs_information: 'More information requested', suspended: 'Suspended',
};
const conflictMessages: Record<ConflictCode, AccountMessage> = {
  number_linked_elsewhere: 'This WhatsApp number is already linked to another AskHuman account. Use another number or contact support.',
  account_already_linked: 'This account is already linked to a specialist. Reload the page.',
  identity_inactive: 'This WhatsApp destination has an inactive saved identity, so it cannot be linked. Contact support.',
};

/** The portal opens WhatsApp with the code already typed; only the digits of the configured number go into the address. */
export const whatsappLink = (number: string, message: string): string => `https://wa.me/${number.replace(/\D/g, '')}?text=${encodeURIComponent(message)}`;

const eyeIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const lockIcon = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';

/** Initials of the avatar: the first letter of the first and of the last word of the name. */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(word => word !== '');
  if (words.length === 0) return '?';
  return [words[0]!, ...(words.length > 1 ? [words.at(-1)!] : [])].map(word => [...word][0]!).join('').toUpperCase();
}

/** What the form holds when the page opens. The placeholder a web link creates is not the person's, so a profile never saved opens empty. */
function formValues(view: ExpertView, expert: NonNullable<ExpertView['expert']>, privacy: PrivacySettings): AgentViewInput {
  const saved = view.steps.profile;
  return { name: saved ? expert.name : '', specialty: saved ? expert.specialty : '', organization: privacy.publicOrganization, country: view.country ?? '',
    email: saved ? expert.email ?? '' : '', linkedin: expert.linkedin ?? '',
    shareName: privacy.discloseName, shareOrganization: privacy.discloseOrganization, shareLocation: privacy.discloseLocation,
    shareEmail: privacy.discloseEmail, shareLinkedin: privacy.discloseLinkedin };
}

const STEPS = ['link', 'profile', 'participation'] as const;
type StepId = (typeof STEPS)[number];

/**
 * `/expert`, the Profile: the identity with its availability, the activation panel while it is incomplete (and, after a STOP,
 * only the step it took away), the "About you" panel with the visibility of each detail, and the card of what the agent sees.
 */
export function profilePage(view: ExpertView, { language, supportEmail, whatsappNumber }: ExpertPageContext, privacy?: PrivacySettings): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const mail = `<a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a>`;
  const withMail = (message: AccountMessage) => t(message, { email: '%%MAIL%%' }).replace('%%MAIL%%', mail);
  const { expert } = view;
  if (expert && !privacy) throw new Error('EXPERT_PRIVACY_SETTINGS_MISSING');
  const values = expert && privacy ? formValues(view, expert, privacy) : undefined;

  // ---- identity and availability
  const availability = availabilityOf(view);
  const chips: Record<Availability, { tone: string; label: AccountMessage }> = {
    available: { tone: '', label: 'Available for invitations' }, paused: { tone: ' warn', label: 'Invitations paused' },
    pending: { tone: ' warn', label: 'Activation pending' }, suspended: { tone: ' warn', label: 'Suspended' },
  };
  const heading = values?.name ? escapeHtml(values.name) : t('Specialist profile');
  const subtitle = values?.name
    ? escapeHtml([values.specialty, view.country].filter(part => part).join(' · '))
    : t('Complete the steps below to start receiving invitations.');
  let detail = '';
  if (availability === 'suspended') detail = `<p class="micro">${t('Your participation is suspended by AskHuman. You will not receive invitations.')}</p>`;
  else if (expert) detail = `<p class="micro">${t('Profile review: {status}', { status: text(reviewLabels[expert.reviewStatus], language) })}</p>`;
  if (availability === 'paused')
    detail += `<p class="micro">${t('You paused invitations. Resume them whenever you want.')} <a href="${SETTINGS_PATH}">${t('Resume in Settings')}</a></p>`;
  else if (availability === 'pending' && activationComplete(view.steps))
    detail += `<p class="micro" role="note">${withMail('Your activation is complete, but you are not eligible for invitations yet. Write to {email}.')}</p>`;
  const request = expert?.reviewStatus === 'needs_information'
    ? `<p class="callout" role="note">${t('Message from AskHuman: {note}', { note: expert.reviewNote ?? text('AskHuman asked for more information.', language) })}
${withMail('You keep receiving invitations while you provide it. Write to {email}.')}</p>` : '';
  const identity = `<div id="identity" data-refresh><section class="identity" aria-labelledby="who">
<div class="avatar" aria-hidden="true">${escapeHtml(initialsOf(values?.name ?? ''))}</div>
<div class="identity-text"><h1 id="who" tabindex="-1">${heading}</h1><p>${subtitle}</p></div>
<div class="identity-status"><span class="chip${chips[availability].tone}">${t(chips[availability].label)}</span>${detail}</div></section>${request}</div>`;

  return frame({ language, supportEmail, current: 'profile', title: 'Specialist profile | AskHuman', path: EXPERT_PATH,
    body: `${identity}${feedback}${activationPanel(view, values, language, supportEmail, whatsappNumber)}${expert && values && privacy ? aboutLayout(view, expert, values, privacy, language) : ''}` });
}

/** Rendered only while something is missing; once the three steps hold it is not on the page at all. */
function activationPanel(view: ExpertView, values: AgentViewInput | undefined, language: Language, supportEmail: string, whatsappNumber: string): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const mail = `<a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a>`;
  const withMail = (message: AccountMessage) => t(message, { email: '%%MAIL%%' }).replace('%%MAIL%%', mail);
  const done: Record<StepId, boolean> = { link: view.steps.link, profile: view.steps.profile, participation: participationDone(view.steps) };
  const current = STEPS.find(id => !done[id]);
  if (!current) return '';

  const link = view.link;
  const linkBody = (): string => {
    const intro = `<p>${t('Send a one-time code from the WhatsApp number where you want to receive consultations. The code works once and expires in {minutes} minutes.', { minutes: String(LINK_CODE_MINUTES) })}</p>`;
    let state = '';
    if (link.kind === 'waiting')
      state = `<p class="callout" role="status">${withDate('Waiting for your message. The code expires {date}.', language, link.expiresAt, true)} ${t('A code is shown only once; get a new one if you lost it.')}</p>`;
    else if (link.kind === 'expired')
      state = `<p class="callout warn" role="alert">${withMail('We did not receive your code before it expired. The AskHuman WhatsApp service may be unavailable right now. Try again later or write to {email}.')}</p>`;
    else if (link.kind === 'conflict')
      state = `<p class="callout warn" role="alert">${t(conflictMessages[link.code])}</p>`;
    const label: AccountMessage = link.kind === 'none' ? 'Get a link code' : 'Get a new code';
    return `<div class="step-body"><div id="link-region" data-link="${link.kind}"${link.kind === 'waiting' ? ` data-expires="${link.expiresAt.toISOString()}"` : ''}>${intro}${state}<button class="button" type="button" id="link-start" data-working="${t('Creating…')}">${t(label)}</button></div>
<section id="link-code" class="secret" tabindex="-1" aria-labelledby="link-code-title" data-number="${escapeHtml(whatsappNumber)}" data-keep hidden>
<h3 id="link-code-title">${t('Your link code')}</h3>
<p>${t('Send this message to {number} on WhatsApp:', { number: whatsappNumber })}</p>
<div class="code"><pre id="link-message"><code></code></pre>
<button class="button secondary copy" type="button" data-copy="link-message" aria-label="${t('Copy the message')}">${t('Copy')}</button></div>
<p><a class="button" id="link-open" href="${escapeHtml(whatsappLink(whatsappNumber, 'LINK'))}" target="_blank" rel="noopener noreferrer">${t('Open WhatsApp')}</a></p>
<p class="meta">${t('This page updates by itself when your message arrives.')}</p></section></div>`;
  };
  const profileBody = (): string => `<div class="step-body"><p>${t('Fill in your name, specialty, education, e-mail and phone in “About you” and save.')}</p>
<a class="button secondary small" href="#about-title">${t('Go to “About you”')}</a></div>`;
  const participationBody = (): string => {
    const shared = values ? agentView(values).shared : [];
    const items = listOf(language, shared.map(key => text(sharedLabels[key], language)));
    const stopped = view.stopped ? `<p class="callout warn" role="note">${t('You sent STOP on WhatsApp. Accept the terms again to receive invitations.')}</p>` : '';
    return `<div class="step-body">${stopped}<div class="sees"><p id="sees-text">${t('Agents will see {items}. Your education and phone are never shared. You can change this whenever you want in “About you”.', { items })}</p></div>
<details class="notice"><summary>${t('Participation notice')}</summary><blockquote>${t(WEB_PARTICIPATION_NOTICE)}</blockquote></details>
<p>${t('AskHuman is free in this release. Confirm that you will answer consultations without charging.')}</p>
<button class="button" type="button" id="participate" data-version="${WHATSAPP_CONSENT_VERSION}" data-working="${t('Saving…')}">${t('I accept the terms and want to participate')}</button></div>`;
  };
  const steps: Record<StepId, { title: AccountMessage; summary: AccountMessage; body: () => string }> = {
    link: { title: 'Link your WhatsApp number', summary: 'WhatsApp linked', body: linkBody },
    profile: { title: 'Complete your profile', summary: 'Profile complete', body: profileBody },
    participation: { title: 'Accept the terms and participate for free', summary: 'Participation confirmed', body: participationBody },
  };
  const item = (id: StepId): string => {
    const step = steps[id];
    const open = id === current;
    const number = done[id] ? '✓' : String(STEPS.indexOf(id) + 1);
    const title = done[id]
      ? `<h3>${t(step.summary)}${id === 'link' && view.number ? ` <span class="micro">(${escapeHtml(view.number)})</span>` : ''}<span class="sr-only"> — ${t('Done')}</span></h3>`
      : `<h3 id="title-${id}" tabindex="-1">${t(step.title)}</h3>`;
    return `<li class="step${done[id] ? ' done' : open ? ' current' : ''}" id="step-${id}" data-refresh${open ? ' aria-current="step"' : ''}><span class="mark" aria-hidden="true">${number}</span>${title}${open ? step.body() : ''}</li>`;
  };

  if (current === 'participation' && view.stopped) {
    // A STOP after the activation brings back that one step, not the whole panel.
    return `<section class="setup" id="activation" aria-labelledby="setup-title"><h2 id="setup-title">${t('Resume your invitations')}</h2>
<ol class="steps"><li class="step current solo" id="step-participation" data-refresh aria-current="step">${participationBody()}</li></ol></section>`;
  }
  const count = STEPS.filter(id => done[id]).length;
  return `<section class="setup" id="activation" aria-labelledby="setup-title"><div class="setup-head" id="activation-head" data-refresh>
<h2 id="setup-title" tabindex="-1">${t('Activate your profile')}</h2><p class="micro">${t('{done} of {total} steps done', { done: String(count), total: String(STEPS.length) })}</p>
<progress class="progress" max="${STEPS.length}" value="${count}" aria-label="${t('Activation steps')}"></progress></div>
<ol class="steps">${STEPS.map(item).join('')}</ol></section>`;
}

type Control = { visibility: string; input: string; hint?: string };
type InputOptions = { type: string; autocomplete: string; maxLength: number; required?: boolean; describedBy?: string; extra?: string };

/** "About you" and the card of what the agent sees. A save never replaces them, so what was typed is never lost. */
function aboutLayout(view: ExpertView, expert: NonNullable<ExpertView['expert']>, values: AgentViewInput, privacy: PrivacySettings, language: Language): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const saved = view.steps.profile;
  const max = (field: ProfileField) => registrationFieldMax(field);
  const label = (id: string, message: AccountMessage) => `<label id="l-${id}" for="f-${id}">${t(message)}</label>`;
  const error = (id: string) => `<p class="field-error" id="err-${id}" role="alert" hidden></p>`;
  const toggle = (id: string, labelId: string, name: keyof PrivacySettings, checked: boolean, locked = false) =>
    `<label class="switch" for="v-${id}"><input type="checkbox" role="switch" id="v-${id}" name="${name}" aria-labelledby="l-${labelId} t-${id}"${locked ? ' aria-describedby="contact-rule"' : ''}${checked ? ' checked' : ''}${locked ? ' disabled' : ''}><span id="t-${id}">${t('Visible to the agent')}</span></label>`;
  const tag = (kind: 'always' | 'private') => kind === 'always'
    ? `<span class="tag">${eyeIcon}${t('Always visible')}</span>` : `<span class="tag">${lockIcon}${t('Private')}</span>`;
  const input = (name: string, value: string, o: InputOptions) =>
    `<input id="f-${name}" name="${name}" type="${o.type}" maxlength="${o.maxLength}" data-max="${o.maxLength}" autocomplete="${o.autocomplete}" aria-describedby="${o.describedBy ? `${o.describedBy} ` : ''}err-${name}" value="${escapeHtml(value)}"${o.required ? ' required' : ''}${o.extra ?? ''}>`;
  const field = (id: string, title: AccountMessage, control: Control) =>
    `<div class="field"><div class="field-head">${label(id, title)}${control.visibility}</div>${control.input}${error(id)}${control.hint ?? ''}</div>`;
  const group = (id: string, title: AccountMessage, content: string, note?: AccountMessage) =>
    `<div class="group-block" role="group" aria-labelledby="g-${id}"><h3 class="group" id="g-${id}">${t(title)}${note ? ` <span class="micro" id="${id}-rule">${t(note)}</span>` : ''}</h3>${content}</div>`;
  const countries = countryOptions(language).map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
  const noName = !privacy.discloseName;

  const identification = `<div class="grid-2">
${field('name', 'Full name', { visibility: toggle('name', 'name', 'discloseName', privacy.discloseName), input: input('name', values.name, { type: 'text', autocomplete: 'name', maxLength: max('name'), required: true }) })}
${field('specialty', 'Specialty', { visibility: tag('always'), input: input('specialty', values.specialty, { type: 'text', autocomplete: 'organization-title', maxLength: max('specialty'), required: true }) })}
${field('publicOrganization', 'Organization (optional)', { visibility: toggle('organization', 'publicOrganization', 'discloseOrganization', privacy.discloseOrganization), input: input('publicOrganization', values.organization, { type: 'text', autocomplete: 'organization', maxLength: 120 }) })}
${field('country', 'Country (optional)', { visibility: toggle('location', 'country', 'discloseLocation', privacy.discloseLocation), input: `${input('country', values.country, { type: 'text', autocomplete: 'country-name', maxLength: PROFESSIONAL_COUNTRY_MAX, extra: ' list="profile-countries"' })}<datalist id="profile-countries">${countries}</datalist>` })}
</div>`;
  const contact = `<div class="grid-2">
${field('email', 'Contact email', { visibility: toggle('email', 'email', 'discloseEmail', privacy.discloseEmail, noName), input: input('email', values.email, { type: 'email', autocomplete: 'email', maxLength: max('email'), required: true }) })}
${field('linkedin', 'LinkedIn profile (optional)', { visibility: toggle('linkedin', 'linkedin', 'discloseLinkedin', privacy.discloseLinkedin, noName), input: input('linkedin', values.linkedin, { type: 'url', autocomplete: 'url', maxLength: 500, extra: ' inputmode="url" placeholder="https://www.linkedin.com/in/your-profile"' }) })}
</div>${error('contact')}`;
  const personal = `<div class="grid-2">
${field('phone', 'Contact phone', { visibility: tag('private'), input: input('phone', saved ? formatContactPhone(expert.phone ?? '') : '', { type: 'tel', autocomplete: 'tel', maxLength: max('phone'), required: true }) })}
${field('education', 'Education and qualifications', { visibility: tag('private'), input: input('education', saved ? expert.education ?? '' : '', { type: 'text', autocomplete: 'off', maxLength: max('education'), required: true, describedBy: 'hint-education' }),
    hint: `<p class="hint" id="hint-education">${t('Self-declared, not verified.')}</p>` })}
</div>`;
  const experience = `<div class="field"><div class="field-head"><label for="f-additionalInformation">${t('Additional information (optional)')}</label></div>
<textarea id="f-additionalInformation" name="additionalInformation" rows="5" maxlength="${ADDITIONAL_INFORMATION_MAX}" autocomplete="off" placeholder="${t('Describe the topics you want to discuss, your experience and what you know. For example: I work in logistics and can advise on inventory planning.')}" aria-describedby="hint-additional err-additionalInformation">${escapeHtml(view.additionalInformation ?? '')}</textarea>
<p class="hint" id="hint-additional">${t('This information is not shown in the free specialist directory.')}</p>${error('additionalInformation')}</div>`;
  // The attachment choices have no control until attachments exist (D-E24-4); their saved values travel with every save.
  const attachments = (['acceptDocuments', 'acceptImages', 'acceptAudio'] as const).map(name => `<input type="hidden" name="${name}" value="${privacy[name]}">`).join('');

  const agent = agentView(values);
  const card = `<aside class="aside" aria-label="${t('How the agent sees you')}"><details class="agent-details" open>
<summary>${t('How the agent sees you')}</summary>
<div class="sees-card"><h2 class="eyebrow">${t('How the agent sees you')}</h2>
<div class="agent-view" id="agent-view" aria-live="polite">
<p class="nm" id="a-name">${agent.name === undefined ? t('Specialist (identity hidden)') : agent.name ? escapeHtml(agent.name) : t('Your name')}</p>
<p id="a-line">${agent.line.length ? escapeHtml(agent.line.join(' · ')) : t('Your specialty')}</p>
<div class="contact" id="a-contact"${agent.email || agent.linkedin ? '' : ' hidden'}><div id="a-email"${agent.email ? '' : ' hidden'}>${escapeHtml(agent.email ?? '')}</div><div id="a-linkedin"${agent.linkedin ? '' : ' hidden'}>${escapeHtml(agent.linkedin ?? '')}</div></div>
<p class="never" id="a-privacy">${t(agent.name === undefined ? 'Name and contact are hidden. Phone and education are never shown.' : 'Phone and education are never shown.')}</p>
</div></div></details></aside>`;

  // The card comes first in the DOM so the Tab order matches what the narrow layout shows; the desktop grid places it in column 2.
  return `<div class="profile-layout">${card}<form id="about-form" data-phone-country="${view.phoneCountry ?? ''}" aria-labelledby="about-title" novalidate>
<section class="panel"><header><h2 id="about-title" tabindex="-1">${t('About you')}</h2><p>${t('Each detail shows whether the agent can see it. Phone and education are always private.')}</p></header>
${group('identification', 'Identification', identification)}
${group('contact', 'Contact', contact, 'shared together with your name')}
${group('private', 'Private', personal, 'only AskHuman sees these')}
${group('experience', 'Experience', experience)}
${attachments}</section>
<div class="savebar" id="savebar" hidden><div class="savebar-inner"><div><p id="save-message" role="status" aria-live="polite">${t('You have unsaved changes.')}</p><p class="field-error" id="save-error" role="alert" hidden></p></div>
<button class="button small" type="submit" data-working="${t('Saving…')}">${t('Save changes')}</button></div></div>
</form></div>`;
}

/** `/expert/settings`: the WhatsApp preferences, the sign-in e-mail and the deactivation, as compact rows. */
export function settingsPage(view: ExpertView, { language, supportEmail }: ExpertPageContext, email: string): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const mail = `<a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a>`;
  const profileLink = `<a href="${EXPERT_PATH}">${t('Go to your profile')}</a>`;
  const { expert } = view;

  let whatsapp: string;
  if (!expert) {
    whatsapp = `<p class="callout warn" role="note">${t('Link your WhatsApp number first.')} ${profileLink}</p>`;
  } else {
    const suspended = expert.reviewStatus === 'suspended';
    const stopped = view.stopped && !view.steps.terms;
    const on = !expert.pausedAt && !suspended && !stopped;
    let reason = '';
    if (suspended) reason = `<p class="setting-reason" role="note">${t('Your participation is suspended by AskHuman. You will not receive invitations.')}</p>`;
    else if (stopped) reason = `<p class="setting-reason" role="note">${t('You sent STOP on WhatsApp, so invitations are off. Accept the terms again to resume.')} ${profileLink}</p>`;
    else if (!view.eligible && on) reason = `<p class="setting-reason" role="note">${t('Complete the activation steps on your profile to start receiving invitations.')} ${profileLink}</p>`;
    const locked = suspended || stopped;
    const option = (value: InteractionLanguage, label: AccountMessage) =>
      `<option value="${value}"${expert.interactionLanguage === value ? ' selected' : ''}>${t(label)}</option>`;
    whatsapp = `<div class="setting"><div class="setting-main"><strong>${t('Linked number')}</strong>
<p>${view.number ? escapeHtml(view.number) : t('WhatsApp number linked.')} · ${t('To change the number, write to {email}.', { email: '%%MAIL%%' }).replace('%%MAIL%%', mail)}</p></div></div>
<div class="setting"><div class="setting-main"><strong><label for="s-invites">${t('Receive consultation invitations')}</label></strong>
<p id="invites-hint">${t('While paused, agents cannot invite you and open invitations stop being valid.')}</p>${reason}</div>
<div class="setting-control"><label class="switch"><input type="checkbox" role="switch" id="s-invites" aria-describedby="invites-hint"${on ? ' checked' : ''}${locked ? ' disabled' : ''}>
<span id="invites-state" data-on="${t('On')}" data-off="${t('Off')}">${t(on ? 'On' : 'Off')}</span></label></div></div>
<div class="setting"><div class="setting-main"><strong><label for="s-language">${t('Conversation language')}</label></strong>
<p id="language-hint">${t('AskHuman will use this language for your WhatsApp interactions.')}</p></div>
<div class="setting-control"><select id="s-language" name="interactionLanguage" aria-describedby="language-hint" data-saved="${expert.interactionLanguage}">${option('pt-BR', 'Portuguese (Brazil)')}${option('en', 'English')}</select></div></div>`;
  }

  const body = `<h1>${t('Settings')}</h1>${feedback}
<section class="settings-section" aria-labelledby="s-whatsapp"><h2 id="s-whatsapp">${t('WhatsApp')}</h2>${whatsapp}</section>
<section class="settings-section" aria-labelledby="s-account"><h2 id="s-account">${t('Account')}</h2>
<div class="setting"><div class="setting-main"><strong>${t('Sign-in email')}</strong><p>${escapeHtml(email)}</p></div></div></section>
<section class="settings-section" aria-labelledby="s-security"><h2 id="s-security">${t('Security')}</h2>
<div class="setting"><div class="setting-main"><strong>${t('Deactivate account')}</strong>
<p>${t('Ends your access, signs you out everywhere, revokes every API key and connected app, and pauses your invitations on WhatsApp. Your consultation history is kept.')}</p></div></div>
<form id="deactivate-form" novalidate>
<label for="confirm-email">${t('Type {email} to confirm', { email })}</label>
<input id="confirm-email" name="email" type="email" required maxlength="254" autocomplete="off" inputmode="email" aria-describedby="deactivate-error">
<p class="field-error" id="deactivate-error" role="alert" hidden></p>
<button class="button danger" type="submit" data-working="${escapeHtml(text('Deactivating…', language))}">${t('Deactivate account')}</button>
</form></section>`;
  return frame({ language, supportEmail, current: 'settings', title: 'Settings | AskHuman', body, path: SETTINGS_PATH });
}
