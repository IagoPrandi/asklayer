import type { PrivacySettings } from './privacy.js';
import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from '../accounts/copy.js';
import { AUTH_BASE_PATH, SIGN_IN_PATH } from '../accounts/auth.js';
import { shell, type PortalNav } from '../accounts/pages.js';
import { withDate } from '../accounts/app-pages.js';
import { registrationFieldMax, type ProfileField } from '../channels/registration-profile.js';
import { ADDITIONAL_INFORMATION_MAX, PROFESSIONAL_COUNTRY_MAX } from '../interactions/schema.js';
import { WHATSAPP_CONSENT_VERSION } from '../whatsapp/participation-notice.js';
import { WEB_PARTICIPATION_NOTICE } from './copy.js';
import { countryOptions, formatContactPhone } from './profile-format.js';
import { LINK_CODE_MINUTES, type ConflictCode, type ExpertView, type ReviewStatus } from './service.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';

export const EXPERT_PATH = '/expert';
export const SETTINGS_PATH = `${EXPERT_PATH}/settings`;
/** The two areas of the portal; sign-out lives in the header, the agent area is reached from /app. */
const EXPERT_SECTIONS = [
  { id: 'profile', path: EXPERT_PATH, label: 'Profile' },
  { id: 'settings', path: SETTINGS_PATH, label: 'Settings' },
] as const satisfies readonly { id: string; path: string; label: AccountMessage }[];
type Section = (typeof EXPERT_SECTIONS)[number]['id'];

export type ExpertPageContext = { language: Language; supportEmail: string; whatsappNumber: string };

/** Messages the page script shows; every answer it can meet has one, so none is swallowed. */
function scriptMessages(language: Language): string {
  return escapeHtml(JSON.stringify({
    COPIED: text('Copied', language),
    COPY_FAILED: text('Copy failed. Select the text and copy it manually.', language),
    NETWORK: text('We could not reach AskHuman. Check your connection and try again.', language),
    GENERIC: text('Something went wrong. Please try again.', language),
    SIGN_OUT: text('Sign-out failed. Please try again.', language),
    EXPERT_LINK_REQUIRED: text('Link your WhatsApp number first.', language),
    EXPERT_ALREADY_LINKED: text('This account is already linked to a specialist. Reload the page.', language),
    LINK_RATE_LIMITED: text('Too many link codes. Try again later.', language),
    LINK_IN_PROGRESS: text('A link code is already being created. Try again.', language),
    TERMS_VERSION_CHANGED: text('The terms changed. Reload the page and review them.', language),
    PROFESSIONAL_INVALID: text('The public profile has an invalid value. Check the fields and try again.', language),
    PRIVACY_INVALID: language === 'pt-BR' ? 'Informe uma organização válida antes de autorizar a divulgação.' : 'Enter a valid organization before enabling disclosure.',
    PRIVACY_CONTACT_REQUIRES_NAME: language === 'pt-BR' ? 'Compartilhe seu nome antes de compartilhar seu e-mail ou LinkedIn.' : 'Share your name before sharing your e-mail or LinkedIn.',
    PERSONAL_CONTACT_NOT_ALLOWED: language === 'pt-BR' ? 'Retire e-mail, telefone e links da organização.' : 'Remove email addresses, phone numbers and links from the organization.',
    PROFILE_INVALID: text('Check the highlighted fields and try again.', language),
    ISSUE_additional: text('The public profile has an invalid value. Check the fields and try again.', language),
    ISSUE_control: text('Use a single line without control or invisible characters.', language),
    ISSUE_length: text('Enter 1 to {max} characters.', language),
    ISSUE_email: text('Enter a valid email address.', language),
    ISSUE_phone: text('Enter a valid phone number with its area code. Select your country if needed.', language),
    ISSUE_language: text('Select a supported language.', language),
    ISSUE_linkedin: text('Enter a LinkedIn profile address such as https://www.linkedin.com/in/your-profile.', language),
    PROFILE_SAVED: text('Profile saved.', language),
    PUBLIC_SAVED: text('Additional information saved.', language),
    TERMS_ACCEPTED: text('Terms accepted.', language),
    FREE_CONFIRMED: text('Free participation confirmed.', language),
    PAUSED: text('Invitations paused.', language),
    RESUMED: text('Invitations resumed.', language),
    CODE_READY: text('Your code is ready. Send it on WhatsApp.', language),
    INTERACTION_LANGUAGE_INVALID: text('Select a supported language.', language),
    LANGUAGE_SAVED: text('Conversation language saved.', language),
    EMAIL_CONFIRMATION_MISMATCH: text('The e-mail does not match this account.', language),
    ACCOUNT_DEACTIVATED: text('This account is deactivated. Its keys and connected apps were revoked.', language),
  }));
}

function expertNav(language: Language, current: Section): PortalNav {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  return { label: 'Specialist navigation', links: EXPERT_SECTIONS.map(section =>
    `<a href="${section.path}"${section.id === current ? ' aria-current="page"' : ''}>${t(section.label)}</a>`).join('') };
}

type Frame = { language: Language; supportEmail: string; current: Section; title: AccountMessage; body: string; path: string };
function frame({ language, supportEmail, current, title, body, path }: Frame): string {
  const main = `<div id="expert-root" data-auth="${AUTH_BASE_PATH}" data-sign-in="${SIGN_IN_PATH}" data-messages="${scriptMessages(language)}">${body}</div>`;
  return shell({ language, title, main, script: 'expert.js', nav: expertNav(language, current), wide: true, supportEmail,
    languageHref: lang => `${path}?lang=${encodeURIComponent(lang)}` });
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

/**
 * `/expert`, the Profile. PROVISIONAL composition of M24.2 (the redesign is M24.4): the status, the activation checklist, the
 * profile form and the privacy choices of the former Overview and Profile pages, on one page. Pause and resume moved to Settings.
 */
export function profilePage(view: ExpertView, { language, supportEmail, whatsappNumber }: ExpertPageContext, privacy?: PrivacySettings): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const working = (message: AccountMessage) => escapeHtml(text(message, language));
  const mail = `<a href="mailto:${escapeHtml(supportEmail)}">${escapeHtml(supportEmail)}</a>`;
  const badge = (done: boolean) => `<span class="badge${done ? ' done' : ''}">${t(done ? 'Done' : 'To do')}</span>`;
  const head = (key: string, title: AccountMessage, done: boolean) => `<div class="step-head"><h3 id="title-${key}" tabindex="-1">${t(title)}</h3>${badge(done)}</div>`;
  const linked = view.steps.link;
  const locked = linked ? '' : ' disabled';
  const lockedHint = linked ? '' : `<p class="hint">${t('Link your WhatsApp number first.')}</p>`;

  // ---- status
  const expert = view.expert;
  let banner: { tone: 'ok' | 'warn'; message: AccountMessage };
  if (expert?.reviewStatus === 'suspended') banner = { tone: 'warn', message: 'Your participation is suspended by AskHuman. You will not receive invitations.' };
  else if (expert?.pausedAt) banner = { tone: 'warn', message: 'You paused invitations. Resume them whenever you want.' };
  else if (view.stopped && !view.steps.terms) banner = { tone: 'warn', message: 'You sent STOP on WhatsApp, so invitations are off. Accept the terms again to resume.' };
  else if (!view.eligible) banner = { tone: 'warn', message: 'Complete the steps below to start receiving invitations.' };
  else banner = { tone: 'ok', message: 'You are eligible: agents can invite you to consultations.' };
  const reviewRow = expert
    ? `<li class="row"><span class="row-label">${t('Review')}</span><span class="row-value">${t(reviewLabels[expert.reviewStatus])}</span></li>` : '';
  const request = expert?.reviewStatus === 'needs_information'
    ? `<p class="callout" role="note">${t('Message from AskHuman: {note}', { note: expert.reviewNote ?? text('AskHuman asked for more information.', language) })}
${t('You keep receiving invitations while you provide it. Write to {email}.', { email: '%%MAIL%%' }).replace('%%MAIL%%', mail)}</p>` : '';
  const status = `<section id="status-section" data-refresh aria-labelledby="status-title"><h2 id="status-title" tabindex="-1">${t('Your status')}</h2>
<p class="banner ${banner.tone}" role="status">${t(banner.message)}</p>
<ul class="rows">${reviewRow}</ul>${request}</section>`;

  // ---- step 1: link
  const link = view.link;
  let linkBody: string;
  if (link.kind === 'linked') {
    linkBody = `<p>${view.number ? t('Linked: {number}.', { number: view.number }) : t('WhatsApp number linked.')}</p>`;
  } else {
    const intro = `<p>${t('Send a one-time code from the WhatsApp number where you want to receive consultations. The code works once and expires in {minutes} minutes.', { minutes: String(LINK_CODE_MINUTES) })}</p>`;
    let state = '';
    if (link.kind === 'waiting')
      state = `<p class="callout" role="status">${withDate('Waiting for your message. The code expires {date}.', language, link.expiresAt, true)} ${t('A code is shown only once; get a new one if you lost it.')}</p>`;
    else if (link.kind === 'expired')
      state = `<p class="callout warn" role="alert">${t('We did not receive your code before it expired. The AskHuman WhatsApp service may be unavailable right now. Try again later or write to {email}.', { email: '%%MAIL%%' }).replace('%%MAIL%%', mail)}</p>`;
    else if (link.kind === 'conflict')
      state = `<p class="callout warn" role="alert">${t(conflictMessages[link.code])}</p>`;
    const label: AccountMessage = link.kind === 'none' ? 'Get a link code' : 'Get a new code';
    linkBody = `${intro}${state}<button class="button" type="button" id="link-start" data-working="${working('Creating…')}">${t(label)}</button>`;
  }
  const linkStep = `<li class="step" id="step-link"><div id="link-region" data-refresh data-link="${link.kind}"${link.kind === 'waiting' ? ` data-expires="${link.expiresAt.toISOString()}"` : ''}>${head('link', 'Link your WhatsApp number', linked)}<div class="step-body">${linkBody}</div></div>
<section id="link-code" class="secret" tabindex="-1" aria-labelledby="link-code-title" data-number="${escapeHtml(whatsappNumber)}" hidden>
<h3 id="link-code-title">${t('Your link code')}</h3>
<p>${t('Send this message to {number} on WhatsApp:', { number: whatsappNumber })}</p>
<div class="code"><pre id="link-message"><code></code></pre>
<button class="button secondary copy" type="button" data-copy="link-message" aria-label="${t('Copy the message')}">${t('Copy')}</button></div>
<p><a class="button" id="link-open" href="${escapeHtml(whatsappLink(whatsappNumber, 'LINK'))}" target="_blank" rel="noopener noreferrer">${t('Open WhatsApp')}</a></p>
<p class="meta">${t('This page updates by itself when your message arrives.')}</p></section></li>`;

  // ---- step 2: profile
  const profileStep = `<li class="step" id="step-profile" data-refresh>${head('profile', 'Complete your profile', view.steps.profile)}<div class="step-body">
<p>${t(view.steps.profile ? 'Profile saved.' : 'Add your name, specialty, education, email and phone.')}</p>
${linked ? `<a class="button secondary" href="#basic-title">${t(view.steps.profile ? 'Edit profile' : 'Open the profile form')}</a>` : lockedHint}</div></li>`;

  // ---- step 3: terms
  const accepted = view.consentedAt && view.steps.terms
    ? `<p>${withDate('Accepted {date}.', language, view.consentedAt, true)}</p>` : '';
  const notice = `<details class="notice"${view.steps.terms ? '' : ' open'}><summary>${t('Participation notice')}</summary>
<blockquote>${t(WEB_PARTICIPATION_NOTICE)}</blockquote></details>`;
  const stopped = view.stopped && !view.steps.terms ? `<p class="callout warn" role="note">${t('You sent STOP on WhatsApp. Accept the terms again to receive invitations.')}</p>` : '';
  const termsStep = `<li class="step" id="step-terms" data-refresh>${head('terms', 'Accept the participation terms', view.steps.terms)}<div class="step-body">${stopped}${notice}${accepted}${view.steps.terms ? '' :
    `<button class="button" type="button" data-action="terms" data-focus="title-terms" data-version="${WHATSAPP_CONSENT_VERSION}" data-working="${working('Saving…')}"${locked}>${t('I accept the terms')}</button>${lockedHint}`}</div></li>`;

  // ---- step 4: free mode
  const freeStep = `<li class="step" id="step-free" data-refresh>${head('free', 'Participate for free', view.steps.free)}<div class="step-body">
<p>${t(view.steps.free ? 'Free participation confirmed.' : 'AskHuman is free in this release. Confirm that you will answer consultations without charging.')}</p>${view.steps.free ? '' :
    `<button class="button" type="button" data-action="free" data-focus="title-free" data-working="${working('Saving…')}"${locked}>${t('Confirm free participation')}</button>${lockedHint}`}</div></li>`;

  const pt = language === 'pt-BR';
  const privacyForm = privacy ? `<section aria-labelledby="privacy-title"><h2 id="privacy-title">${pt ? 'Privacidade' : 'Privacy'}</h2>
<p>${pt ? 'Escolha quais dados seus podem ser divulgados. As alterações valem para a próxima consulta; a revogação também é aplicada nas leituras posteriores.' : 'Choose which of your details may be disclosed. Changes apply to the next consultation; revocation also applies to later reads.'}</p>
<form id="privacy-form"><fieldset><legend>${pt ? 'Divulgação dos seus dados' : 'Disclosure of your details'}</legend>
<label class="check"><input type="checkbox" name="discloseName"${privacy.discloseName ? ' checked' : ''}> ${pt ? 'Nome' : 'Name'}</label>
<label class="check"><input type="checkbox" name="discloseEmail"${privacy.discloseEmail ? ' checked' : ''}${privacy.discloseName ? '' : ' disabled'}> ${pt ? 'E-mail de cadastro (só com o nome)' : 'Registered e-mail (only with your name)'}</label>
<label class="check"><input type="checkbox" name="discloseLinkedin"${privacy.discloseLinkedin ? ' checked' : ''}${privacy.discloseName ? '' : ' disabled'}> ${pt ? 'LinkedIn (só com o nome)' : 'LinkedIn (only with your name)'}</label>
<label class="check"><input type="checkbox" name="discloseLocation"${privacy.discloseLocation ? ' checked' : ''}> ${pt ? 'Localização do perfil público' : 'Public profile location'}</label>
<label for="public-organization">${pt ? 'Organização profissional para divulgação' : 'Professional organization for disclosure'}</label>
<input id="public-organization" name="publicOrganization" maxlength="120" value="${escapeHtml(privacy.publicOrganization)}" autocomplete="organization">
<label class="check"><input type="checkbox" name="discloseOrganization"${privacy.discloseOrganization ? ' checked' : ''}> ${pt ? 'Divulgar organização' : 'Disclose organization'}</label></fieldset>
<fieldset><legend>${pt ? 'Anexos que você aceita receber quando disponíveis' : 'Attachments you accept when available'}</legend>
<p>${pt ? 'O envio de anexos ainda não está disponível.' : 'Attachments are not available yet.'}</p>
<label class="check"><input type="checkbox" name="acceptDocuments"${privacy.acceptDocuments ? ' checked' : ''}> ${pt ? 'Documentos' : 'Documents'}</label>
<label class="check"><input type="checkbox" name="acceptImages"${privacy.acceptImages ? ' checked' : ''}> ${pt ? 'Imagens' : 'Images'}</label>
<label class="check"><input type="checkbox" name="acceptAudio"${privacy.acceptAudio ? ' checked' : ''}> ${pt ? 'Áudio' : 'Audio'}</label></fieldset>
<button class="button" type="submit">${pt ? 'Salvar privacidade' : 'Save privacy'}</button></form></section>` : '';
  const body = `<h1>${t('Specialist profile')}</h1><p class="intro">${t('Finish four steps and AskHuman starts offering you consultations from agents. An administrator reviews your profile afterwards.')}</p>
${status}<h2>${t('Checklist')}</h2><ol class="steps">${linkStep}${profileStep}${termsStep}${freeStep}</ol>${view.expert ? profileForm(view, view.expert, language) : ''}${privacyForm}${feedback}`;
  return frame({ language, supportEmail, current: 'profile', title: 'Specialist profile | AskHuman', body, path: EXPERT_PATH });
}

/** The form of the basic profile (the five chat fields, country, LinkedIn, interaction language and additional information). */
function profileForm(view: ExpertView, expert: NonNullable<ExpertView['expert']>, language: Language): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  // The placeholder a number linked from the web carries until the first save is not shown as if it were the person's.
  const saved = view.steps.profile;
  const value = (field: string | null | undefined) => escapeHtml(saved ? field ?? '' : '');
  const field = (name: ProfileField, label: AccountMessage, type: string, autocomplete: string, current: string | null, extra = '') =>
    `<label for="f-${name}">${t(label)}</label><input id="f-${name}" name="${name}" type="${type}" required maxlength="${registrationFieldMax(name)}" data-max="${registrationFieldMax(name)}" autocomplete="${autocomplete}" aria-describedby="err-${name}" value="${value(current)}"${extra}>
<p class="field-error" id="err-${name}" role="alert" hidden></p>`;
  const countries = countryOptions(language).map(name => `<option value="${escapeHtml(name)}"></option>`).join('');
  return `<h2 id="basic-title" tabindex="-1">${t('Basic information')}</h2>
<p>${t('Your education, email and phone stay private. Privacy settings control the name and location shown in free consultations. Your specialty helps agents find you.')}</p>
<form id="profile-form" aria-labelledby="basic-title" data-phone-country="${view.phoneCountry ?? ''}" novalidate>
${field('name', 'Full name', 'text', 'name', expert.name)}
${field('specialty', 'Specialty', 'text', 'organization-title', expert.specialty)}
${field('education', 'Education and qualifications (self-declared, not verified)', 'text', 'off', expert.education)}
<label for="f-country">${t('Country (optional)')}</label><input id="f-country" name="country" type="text" list="profile-countries" maxlength="${PROFESSIONAL_COUNTRY_MAX}" data-max="${PROFESSIONAL_COUNTRY_MAX}" autocomplete="country-name" aria-describedby="err-country" value="${escapeHtml(view.country ?? '')}">
<datalist id="profile-countries">${countries}</datalist>
<p class="field-error" id="err-country" role="alert" hidden></p>
${field('email', 'Contact email', 'email', 'email', expert.email)}
${field('phone', 'Contact phone', 'tel', 'tel', formatContactPhone(expert.phone ?? ''))}
<label for="f-interactionLanguage">${t('Preferred interaction language')}</label>
<select id="f-interactionLanguage" name="interactionLanguage" aria-describedby="interaction-language-hint err-interactionLanguage">
<option value="en"${expert.interactionLanguage === 'en' ? ' selected' : ''}>${t('English')}</option>
<option value="pt-BR"${expert.interactionLanguage === 'pt-BR' ? ' selected' : ''}>${t('Portuguese (Brazil)')}</option>
</select>
<p class="hint" id="interaction-language-hint">${t('AskHuman will use this language for your WhatsApp interactions.')}</p>
<p class="field-error" id="err-interactionLanguage" role="alert" hidden></p>
<label for="f-linkedin">${t('LinkedIn profile (optional)')}</label><input id="f-linkedin" name="linkedin" type="url" maxlength="500" autocomplete="url" inputmode="url" aria-describedby="err-linkedin" value="${escapeHtml(expert.linkedin ?? '')}" placeholder="https://www.linkedin.com/in/your-profile">
<p class="field-error" id="err-linkedin" role="alert" hidden></p>
<label for="p-additional">${t('Additional information (optional)')}</label>
<textarea id="p-additional" name="additionalInformation" rows="6" maxlength="${ADDITIONAL_INFORMATION_MAX}" autocomplete="off" placeholder="${t('Describe the topics you want to discuss, your experience and what you know. For example: I work in logistics and can advise on inventory planning.')}" aria-describedby="public-hint err-additionalInformation">${escapeHtml(view.additionalInformation ?? '')}</textarea>
<p class="hint" id="public-hint">${t('This information is not shown in the free specialist directory.')}</p>
<p class="field-error" id="err-additionalInformation" role="alert" hidden></p>
<button class="button" type="submit" data-working="${escapeHtml(text('Saving…', language))}">${t('Save profile')}</button>
</form>`;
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
