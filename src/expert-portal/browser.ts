/** Behavior of the /expert pages. Bundled to dist/accounts/assets/expert.js; the pages never carry inline script. */
import '../accounts/language-picker.js';
import { agentView, listOf } from './agent-view.js';
import { completeLinkedinAddress, countryCode, formatContactPhone } from './profile-format.js';

type Reply = {
  ok: boolean; status: number;
  body: { error?: { code?: string }; fields?: Record<string, string>; message?: string; url?: string; expiresAt?: string };
};

const root = document.querySelector<HTMLElement>('#expert-root');
if (!root) throw new Error('EXPERT_ROOT_MISSING');
const messages = JSON.parse(root.dataset.messages ?? '{}') as Record<string, string>;
const { signIn = '/sign-in', auth = '/api/auth' } = root.dataset;
const failure = document.querySelector<HTMLElement>('#form-error');
const status = document.querySelector<HTMLElement>('#status');
const POLL_MILLISECONDS = 4000;

const message = (code: string): string => messages[code] ?? messages.GENERIC ?? code;
function showError(text: string, region: HTMLElement | null = failure): void {
  if (!region) throw new Error(text);
  region.textContent = text;
  region.hidden = false;
}
function clearMessages(): void {
  if (failure) { failure.textContent = ''; failure.hidden = true; }
  if (status) status.textContent = '';
}

async function send(path: string, payload: unknown): Promise<Reply> {
  const response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
  const body = await response.json().catch(() => ({})) as Reply['body'];
  return { ok: response.ok, status: response.status, body };
}

/** Every server answer maps to a visible message; none is swallowed. A lost session goes back to sign-in. */
function failureMessage(reply: Reply): string | undefined {
  if (reply.status === 401) { location.assign(`${signIn}?next=${encodeURIComponent(location.pathname)}`); return undefined; }
  const code = reply.body.error?.code;
  return code && messages[code] ? messages[code] : message('GENERIC');
}

/** Runs an action on a button: the label shows progress, an error is shown, the button is always restored. */
async function run(button: HTMLButtonElement, action: () => Promise<void>): Promise<void> {
  clearMessages();
  const label = button.textContent;
  button.disabled = true;
  button.textContent = button.dataset.working ?? label;
  try {
    await action();
  } catch {
    showError(message('NETWORK'));
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

/**
 * Re-reads the page from the server and swaps the regions that change after an action. A node marked `data-keep` is the script's
 * own (the link code, shown only once) and moves into the new region. The activation panel is not on the page once it is complete.
 */
async function refresh(): Promise<void> {
  const response = await fetch(location.href, { credentials: 'same-origin' });
  if (response.redirected || !response.ok) { location.reload(); return; }
  const next = new DOMParser().parseFromString(await response.text(), 'text/html');
  for (const region of document.querySelectorAll<HTMLElement>('[data-refresh]')) {
    const replacement = next.getElementById(region.id);
    if (!replacement) continue;
    const copy = document.importNode(replacement, true);
    const kept = region.querySelector('[data-keep]');
    if (kept) copy.querySelector('[data-keep]')?.replaceWith(kept);
    region.replaceWith(copy);
  }
  if (!next.getElementById('activation')) document.getElementById('activation')?.remove();
  renderAgentView();
}

async function copy(button: HTMLButtonElement): Promise<void> {
  const source = document.getElementById(button.dataset.copy ?? '');
  clearMessages();
  try {
    if (!source) throw new Error('COPY_SOURCE_MISSING');
    await navigator.clipboard.writeText(source.textContent ?? '');
    if (status) status.textContent = message('COPIED');
    const label = button.textContent;
    button.textContent = message('COPIED');
    setTimeout(() => { button.textContent = label; }, 2000);
  } catch {
    showError(message('COPY_FAILED'));
  }
}

// ---------------------------------------------------------------- the link: wait for the message from WhatsApp
let poll: ReturnType<typeof setInterval> | undefined;
const linkState = () => document.querySelector<HTMLElement>('#link-region')?.dataset.link;
const linked = () => document.querySelector('#step-link')?.classList.contains('done') === true;

/** Refreshes the page while a code is waiting: the worker links the number when the message arrives, with no action here. */
function watchLink(expiresAt: number): void {
  if (poll !== undefined) clearInterval(poll);
  poll = setInterval(() => {
    void (async () => {
      try {
        await refresh();
        if (failure && failure.textContent === message('NETWORK')) { failure.textContent = ''; failure.hidden = true; }
      } catch {
        showError(message('NETWORK'));
        return;
      }
      if (linked()) {
        // The profile panel exists only for a linked specialist: load the page again so that it is there.
        clearInterval(poll);
        poll = undefined;
        location.reload();
        return;
      }
      if (linkState() !== 'waiting' || Date.now() > expiresAt + POLL_MILLISECONDS) {
        clearInterval(poll);
        poll = undefined;
        const panel = document.querySelector<HTMLElement>('#link-code');
        if (panel) panel.hidden = true;
        // One last read after the expiry makes the page say what happened (expired, linked or in conflict).
        if (linkState() === 'waiting') await refresh().catch(() => showError(message('NETWORK')));
        if (linked()) location.reload();
      }
    })();
  }, POLL_MILLISECONDS);
}

async function startLink(button: HTMLButtonElement): Promise<void> {
  await run(button, async () => {
    const reply = await send(`/expert/link?lang=${encodeURIComponent(document.documentElement.lang)}`, {});
    if (!reply.ok || typeof reply.body.message !== 'string' || typeof reply.body.url !== 'string' || typeof reply.body.expiresAt !== 'string') {
      const text = failureMessage(reply);
      if (text) showError(text);
      return;
    }
    const panel = document.querySelector<HTMLElement>('#link-code')!;
    panel.querySelector('code')!.textContent = reply.body.message;
    panel.querySelector<HTMLAnchorElement>('#link-open')!.href = reply.body.url;
    panel.hidden = false;
    panel.focus();
    if (status) status.textContent = message('CODE_READY');
    await refresh();
    watchLink(Date.parse(reply.body.expiresAt));
  });
}

// ---------------------------------------------------------------- the last step of the activation: terms and free participation
async function participate(button: HTMLButtonElement): Promise<void> {
  await run(button, async () => {
    const reply = await send('/expert/participation', { version: button.dataset.version });
    if (!reply.ok) { const text = failureMessage(reply); if (text) showError(text); return; }
    await refresh();
    const complete = document.getElementById('activation') === null;
    if (status) status.textContent = message(complete ? 'ACTIVATION_COMPLETE' : 'PARTICIPATION_CONFIRMED');
    (complete ? document.getElementById('who') : document.querySelector<HTMLElement>('#activation [aria-current="step"] h3'))?.focus();
  });
}

// ---------------------------------------------------------------- "About you": data, visibility and the card of what the agent sees
function showFieldIssues(form: HTMLFormElement, fields: Record<string, string>): void {
  let first: HTMLInputElement | undefined;
  for (const [name, issue] of Object.entries(fields)) {
    const input = form.querySelector<HTMLInputElement>(`[name="${name}"]`);
    const error = document.getElementById(`err-${name}`);
    if (!input || !error) continue;
    error.textContent = message(`ISSUE_${issue}`).replace('{max}', input.dataset.max ?? '');
    error.hidden = false;
    input.setAttribute('aria-invalid', 'true');
    first ??= input;
  }
  first?.focus();
}
function showIssue(form: HTMLFormElement, name: string, errorId: string, text: string): void {
  const error = document.getElementById(errorId);
  if (!error) return;
  error.textContent = text;
  error.hidden = false;
  form.querySelector(`[name="${name}"]`)?.setAttribute('aria-invalid', 'true');
}
function clearFieldIssues(form: HTMLFormElement): void {
  for (const input of form.querySelectorAll<HTMLInputElement>('[aria-invalid]')) input.removeAttribute('aria-invalid');
  for (const error of form.querySelectorAll<HTMLElement>('.field-error')) { error.textContent = ''; error.hidden = true; }
}

const about = document.querySelector<HTMLFormElement>('#about-form');
const control = (name: string): HTMLInputElement => {
  const element = about?.elements.namedItem(name);
  if (!(element instanceof HTMLInputElement) && !(element instanceof HTMLTextAreaElement)) throw new Error(`ABOUT_CONTROL_MISSING:${name}`);
  return element as HTMLInputElement;
};
/** A visibility choice: a switch, or the saved value of an attachment choice that has no control (D-E24-4). */
const flag = (name: string): boolean => { const element = control(name); return element.type === 'hidden' ? element.value === 'true' : element.checked; };

const DATA_FIELDS = ['name', 'specialty', 'education', 'country', 'email', 'phone', 'linkedin', 'additionalInformation'] as const;
const FLAGS = ['discloseName', 'discloseLocation', 'discloseOrganization', 'acceptDocuments', 'acceptImages', 'acceptAudio', 'discloseEmail', 'discloseLinkedin'] as const;
const dataValues = () => Object.fromEntries(DATA_FIELDS.map(name => [name, control(name).value]));
const privacyValues = () => ({ ...Object.fromEntries(FLAGS.map(name => [name, flag(name)])), publicOrganization: control('publicOrganization').value });

// What the server holds for each part; a part that saved becomes the new baseline, a part that failed stays different.
let savedData = about ? dataValues() : {};
let savedPrivacy = about ? privacyValues() : {};
const same = (left: object, right: object) => JSON.stringify(left) === JSON.stringify(right);
const isDirty = () => about !== null && (!same(dataValues(), savedData) || !same(privacyValues(), savedPrivacy));

const phone = document.querySelector<HTMLInputElement>('#f-phone');
const country = document.querySelector<HTMLInputElement>('#f-country');
const linkedin = document.querySelector<HTMLInputElement>('#f-linkedin');
function updatePhone(): void {
  if (!phone || !country) return;
  const countryName = country.value.trim();
  const inferred = phone.form?.dataset.phoneCountry || (document.documentElement.lang === 'pt-BR' ? 'BR' : '');
  const formatted = formatContactPhone(phone.value, countryCode(countryName || inferred));
  if (formatted !== phone.value) phone.value = formatted;
}
phone?.addEventListener('input', event => {
  if (!(event instanceof InputEvent) || event.isComposing || event.inputType.startsWith('delete') ||
    phone.selectionStart !== phone.value.length) return;
  updatePhone();
});
phone?.addEventListener('change', updatePhone);
country?.addEventListener('change', updatePhone);
linkedin?.addEventListener('change', () => { linkedin.value = completeLinkedinAddress(linkedin.value); });

/** Contact is shared only with the name: the switches follow it (and the server enforces the same rule). Turning the name back on restores them. */
const remembered = new Map<string, boolean>();
function applyContactRule(): void {
  const name = flag('discloseName');
  for (const field of ['discloseEmail', 'discloseLinkedin']) {
    const box = control(field);
    if (!name && !box.disabled) { remembered.set(field, box.checked); box.checked = false; box.disabled = true; }
    else if (name && box.disabled) { box.disabled = false; box.checked = remembered.get(field) ?? false; remembered.delete(field); }
  }
}

const element = (id: string): HTMLElement => { const found = document.getElementById(id); if (!found) throw new Error(`PAGE_ELEMENT_MISSING:${id}`); return found; };
/** The card of what the agent sees and the sentence of the last activation step: one rule (agent-view.ts), updated on every change. */
function renderAgentView(): void {
  if (!about) return;
  const view = agentView({
    name: control('name').value, specialty: control('specialty').value, organization: control('publicOrganization').value, country: control('country').value,
    email: control('email').value, linkedin: control('linkedin').value, shareName: flag('discloseName'), shareOrganization: flag('discloseOrganization'),
    shareLocation: flag('discloseLocation'), shareEmail: flag('discloseEmail'), shareLinkedin: flag('discloseLinkedin'),
  });
  element('a-name').textContent = view.name === undefined ? message('CARD_HIDDEN') : view.name || message('CARD_NAME_EMPTY');
  element('a-line').textContent = view.line.length > 0 ? view.line.join(' · ') : message('CARD_SPECIALTY_EMPTY');
  for (const [id, value] of [['a-email', view.email], ['a-linkedin', view.linkedin]] as const) {
    const line = element(id);
    line.textContent = value ?? '';
    line.hidden = value === undefined;
  }
  element('a-contact').hidden = view.email === undefined && view.linkedin === undefined;
  element('a-privacy').textContent = message(view.name === undefined ? 'CARD_PRIVACY_HIDDEN' : 'CARD_PRIVACY_SHARED');
  const sees = document.getElementById('sees-text');
  if (sees) sees.textContent = message('SEES').replace('{items}', listOf(document.documentElement.lang, view.shared.map(key => message(`SHARED_${key}`))));
}

const savebar = document.querySelector<HTMLElement>('#savebar');
const saveMessage = document.querySelector<HTMLElement>('#save-message');
const saveError = document.querySelector<HTMLElement>('#save-error');
const saveButton = savebar?.querySelector<HTMLButtonElement>('button[type="submit"]');
const CONFIRMATION_MILLISECONDS = 4000;
let confirmation: ReturnType<typeof setTimeout> | undefined;
/** The bar is on the page only while something changed (and, briefly, to say that the changes were saved). */
function updateBar(): void {
  if (!savebar || !saveMessage || !saveButton) return;
  if (isDirty()) {
    clearTimeout(confirmation);
    confirmation = undefined;
    saveMessage.textContent = message('UNSAVED');
    saveButton.hidden = false;
    savebar.hidden = false;
  } else if (confirmation === undefined) savebar.hidden = true;
}
function confirmSaved(): void {
  if (!savebar || !saveMessage || !saveButton) return;
  saveMessage.textContent = message('CHANGES_SAVED');
  saveButton.hidden = true;
  savebar.hidden = false;
  clearTimeout(confirmation);
  confirmation = setTimeout(() => { confirmation = undefined; updateBar(); }, CONFIRMATION_MILLISECONDS);
}

type Outcome = { ok: true } | { ok: false; reason: string };
const reasonOf = (reply: Reply): string => failureMessage(reply) ?? message('GENERIC');

async function sendData(form: HTMLFormElement, values: Record<string, string>): Promise<Outcome> {
  try {
    const reply = await send('/expert/profile', values);
    if (reply.status === 400 && reply.body.error?.code === 'PROFILE_INVALID' && reply.body.fields) {
      showFieldIssues(form, reply.body.fields);
      return { ok: false, reason: message('PROFILE_INVALID') };
    }
    return reply.ok ? { ok: true } : { ok: false, reason: reasonOf(reply) };
  } catch {
    return { ok: false, reason: message('NETWORK') };
  }
}
async function sendPrivacy(form: HTMLFormElement, values: object): Promise<Outcome> {
  try {
    const reply = await send('/expert/privacy', values);
    if (reply.ok) return { ok: true };
    const reason = reasonOf(reply);
    const code = reply.body.error?.code;
    if (code === 'PRIVACY_CONTACT_REQUIRES_NAME') showIssue(form, 'discloseName', 'err-contact', reason);
    else if (code === 'PRIVACY_INVALID' || code === 'PERSONAL_CONTACT_NOT_ALLOWED') showIssue(form, 'publicOrganization', 'err-publicOrganization', reason);
    return { ok: false, reason };
  } catch {
    return { ok: false, reason: message('NETWORK') };
  }
}

/** One click saves the details and the visibility. Each part is sent on its own and answered on its own: what was typed stays on the form. */
async function saveAbout(form: HTMLFormElement): Promise<void> {
  if (!saveButton || !saveError) return;
  await run(saveButton, async () => {
    clearFieldIssues(form);
    saveError.hidden = true;
    updatePhone();
    if (linkedin) linkedin.value = completeLinkedinAddress(linkedin.value);
    const data = dataValues();
    const privacy = privacyValues();
    const outcomes: { data?: Outcome; privacy?: Outcome } = {};
    if (!same(data, savedData)) outcomes.data = await sendData(form, data);
    if (!same(privacy, savedPrivacy)) outcomes.privacy = await sendPrivacy(form, privacy);
    if (outcomes.data?.ok) savedData = data;
    if (outcomes.privacy?.ok) { savedPrivacy = privacy; remembered.clear(); }
    const parts: string[] = [];
    if (outcomes.data) parts.push(outcomes.data.ok ? message('DATA_SAVED') : message('DATA_FAILED').replace('{reason}', outcomes.data.reason));
    if (outcomes.privacy) parts.push(outcomes.privacy.ok ? message('VISIBILITY_SAVED') : message('VISIBILITY_FAILED').replace('{reason}', outcomes.privacy.reason));
    const failed = Object.values(outcomes).some(outcome => !outcome.ok);
    if (failed) { saveError.textContent = parts.join(' '); saveError.hidden = false; }
    updateBar();
    if (!failed) confirmSaved();
    // The header and the activation steps follow what was saved; the form and the card are never replaced.
    if (Object.values(outcomes).some(outcome => outcome.ok)) await refresh();
  });
}

// The card is open beside the form on a wide screen and folded above it on a narrow one.
const agentDetails = document.querySelector<HTMLDetailsElement>('.agent-details');
if (agentDetails) {
  const wide = matchMedia('(min-width: 901px)');
  const fit = () => { agentDetails.open = wide.matches; };
  fit();
  wide.addEventListener('change', fit);
}

// ---------------------------------------------------------------- Settings: each change is saved on its own and answered on the page
async function toggleInvitations(input: HTMLInputElement): Promise<void> {
  const on = input.checked;
  const state = document.getElementById('invites-state');
  clearMessages();
  input.disabled = true;
  try {
    const reply = await send(`/expert/${on ? 'resume' : 'pause'}`, {});
    if (!reply.ok) { input.checked = !on; const text = failureMessage(reply); if (text) showError(text); return; }
    if (state) state.textContent = (on ? state.dataset.on : state.dataset.off) ?? '';
    if (status) status.textContent = message(on ? 'RESUMED' : 'PAUSED');
  } catch {
    input.checked = !on;
    showError(message('NETWORK'));
  } finally {
    input.disabled = false;
  }
}

async function saveConversationLanguage(select: HTMLSelectElement): Promise<void> {
  const chosen = select.value;
  clearMessages();
  select.disabled = true;
  try {
    const reply = await send('/expert/settings', { interactionLanguage: chosen });
    if (!reply.ok) { select.value = select.dataset.saved ?? chosen; const text = failureMessage(reply); if (text) showError(text); return; }
    select.dataset.saved = chosen;
    if (status) status.textContent = message('LANGUAGE_SAVED');
  } catch {
    select.value = select.dataset.saved ?? chosen;
    showError(message('NETWORK'));
  } finally {
    select.disabled = false;
  }
}

async function deactivate(form: HTMLFormElement): Promise<void> {
  const input = form.querySelector<HTMLInputElement>('#confirm-email')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  const error = document.getElementById('deactivate-error');
  clearMessages();
  if (error) { error.textContent = ''; error.hidden = true; }
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = submit.dataset.working ?? label;
  try {
    const reply = await send('/expert/account/deactivate', { email: input.value });
    if (!reply.ok) { const text = failureMessage(reply); if (text) showError(text, error); return; }
    location.assign(signIn);
  } catch {
    showError(message('NETWORK'), error);
  } finally {
    submit.disabled = false;
    submit.textContent = label;
  }
}

async function signOut(button: HTMLButtonElement): Promise<void> {
  clearMessages();
  button.disabled = true;
  try {
    const reply = await send(`${auth}/sign-out`, {});
    if (!reply.ok) { showError(message('SIGN_OUT')); return; }
    location.assign(signIn);
  } catch {
    showError(message('NETWORK'));
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target : undefined;
  const button = target?.closest<HTMLButtonElement>('button');
  if (!button) return;
  if (button.dataset.copy) void copy(button);
  else if (button.id === 'link-start') void startLink(button);
  else if (button.id === 'participate') void participate(button);
  else if (button.id === 'sign-out') void signOut(button);
});
const onAboutChange = (event: Event): void => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) || target.form?.id !== 'about-form') return;
  if (target.name === 'discloseName') applyContactRule();
  renderAgentView();
  updateBar();
};
document.addEventListener('input', onAboutChange);
document.addEventListener('change', event => {
  const target = event.target;
  onAboutChange(event);
  if (target instanceof HTMLInputElement && target.id === 's-invites') void toggleInvitations(target);
  else if (target instanceof HTMLSelectElement && target.id === 's-language') void saveConversationLanguage(target);
});
document.addEventListener('submit', event => {
  const form = event.target instanceof HTMLFormElement ? event.target : undefined;
  if (form?.id === 'about-form') { event.preventDefault(); void saveAbout(form); }
  else if (form?.id === 'deactivate-form') { event.preventDefault(); void deactivate(form); }
});

// ---------------------------------------------------------------- History: the filters, the summary and the long sessions (PRD-26)
// The pages are complete without this script: a GET form, links and whole texts. It adds what needs the browser.
const historyTools = document.querySelector<HTMLFormElement>('.hist-tools');
historyTools?.addEventListener('change', event => { if (event.target instanceof HTMLSelectElement) historyTools.requestSubmit(); });

// The summary is open beside the list on a wide screen and folded above it on a narrow one.
const historySummaryDetails = document.querySelector<HTMLDetailsElement>('.hist-sum');
if (historySummaryDetails) {
  const wide = matchMedia('(min-width: 901px)');
  const fitSummary = () => { historySummaryDetails.open = wide.matches; };
  fitSummary();
  wide.addEventListener('change', fitSummary);
}

/**
 * A long text is folded to the lines its `data-clamp` says, and the button to unfold it exists only when the text really overflows
 * (measured, never guessed from the length). A folded text that fits shows no button.
 */
const foldedTexts = [...document.querySelectorAll<HTMLElement>('[data-clamp]')];
const foldButton = (text: HTMLElement): HTMLButtonElement => text.nextElementSibling as HTMLButtonElement;
function setFold(text: HTMLElement, open: boolean): void {
  const button = foldButton(text);
  text.classList.toggle('open', open);
  button.setAttribute('aria-expanded', String(open));
  button.textContent = message(open ? 'HIST_SHOW_LESS' : 'HIST_SHOW_ALL');
}
/** Measures a text folded (an open one is folded for the measurement and unfolded again) and shows the button only when it overflows. */
function fitFolds(): void {
  for (const text of foldedTexts) {
    if (text.offsetParent === null) continue;
    const wasOpen = text.classList.contains('open');
    text.classList.remove('open');
    const over = text.scrollHeight > text.clientHeight + 1;
    if (wasOpen) text.classList.add('open');
    text.classList.toggle('over', over);
    foldButton(text).hidden = !over;
  }
}
for (const text of foldedTexts) {
  text.classList.add('hist-fold');
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'hist-more';
  button.hidden = true;
  text.after(button);
  setFold(text, false);
  button.addEventListener('click', () => { setFold(text, !text.classList.contains('open')); });
}
if (foldedTexts.length > 0) {
  fitFolds();
  addEventListener('resize', fitFolds);
}

// The session fills the height of the window below whatever is above it: the header is taller on a phone, so its real position is measured.
const historySession = document.querySelector<HTMLElement>('.hist-session');
if (historySession) {
  const fitSession = () => { historySession.style.setProperty('--hist-top', `${Math.round(historySession.getBoundingClientRect().top + scrollY)}px`); };
  fitSession();
  addEventListener('resize', fitSession);
}

// A long session has a toolbar: unfold or fold every text, and keep only the rounds with points of attention.
const historyToolbar = document.querySelector<HTMLElement>('.hist-toolbar');
if (historyToolbar) {
  historyToolbar.hidden = false;
  const turns = [...document.querySelectorAll<HTMLElement>('.hist-turn')];
  const counter = historyToolbar.querySelector<HTMLElement>('p[data-total]')!;
  let allOpen = false;
  historyToolbar.querySelector<HTMLButtonElement>('[data-action="expand"]')?.addEventListener('click', event => {
    allOpen = !allOpen;
    for (const text of foldedTexts) if (!foldButton(text).hidden || text.classList.contains('open')) setFold(text, allOpen);
    const button = event.currentTarget as HTMLButtonElement;
    button.textContent = message(allOpen ? 'HIST_COLLAPSE_ALL' : 'HIST_EXPAND_ALL');
    button.setAttribute('aria-pressed', String(allOpen));
  });
  historyToolbar.querySelector<HTMLButtonElement>('[data-action="attention"]')?.addEventListener('click', event => {
    const button = event.currentTarget as HTMLButtonElement;
    const only = button.getAttribute('aria-pressed') !== 'true';
    button.setAttribute('aria-pressed', String(only));
    for (const turn of turns) turn.hidden = only && turn.dataset.attention !== '1';
    counter.textContent = only ? message('HIST_ROUNDS_SHOWN').replace('{shown}', counter.dataset.attention ?? '').replace('{total}', counter.dataset.total ?? '') : counter.dataset.base ?? '';
    fitFolds();
  });
}

// A page opened while a code is waiting (a reload, another tab) keeps following it.
const waiting = document.querySelector<HTMLElement>('#link-region[data-link="waiting"]');
if (waiting?.dataset.expires) watchLink(Date.parse(waiting.dataset.expires));
