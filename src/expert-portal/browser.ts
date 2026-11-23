/** Behavior of the /expert pages. Bundled to dist/accounts/assets/expert.js; the pages never carry inline script. */
import '../accounts/language-picker.js';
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

/** Re-reads the page from the server and swaps the regions that change after an action. */
async function refresh(): Promise<void> {
  const response = await fetch(location.href, { credentials: 'same-origin' });
  if (response.redirected || !response.ok) { location.reload(); return; }
  const next = new DOMParser().parseFromString(await response.text(), 'text/html');
  for (const region of document.querySelectorAll<HTMLElement>('[data-refresh]')) {
    const replacement = next.getElementById(region.id);
    if (replacement) region.replaceWith(document.importNode(replacement, true));
  }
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
      if (linkState() !== 'waiting' || Date.now() > expiresAt + POLL_MILLISECONDS) {
        clearInterval(poll);
        poll = undefined;
        const panel = document.querySelector<HTMLElement>('#link-code');
        if (panel) panel.hidden = true;
        // One last read after the expiry makes the page say what happened (expired, linked or in conflict).
        if (linkState() === 'waiting') await refresh().catch(() => showError(message('NETWORK')));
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

// ---------------------------------------------------------------- the other steps
const done: Record<string, string> = { terms: 'TERMS_ACCEPTED', free: 'FREE_CONFIRMED' };

async function act(button: HTMLButtonElement): Promise<void> {
  const action = button.dataset.action ?? '';
  await run(button, async () => {
    const reply = await send(`/expert/${action}`, action === 'terms' ? { version: button.dataset.version } : {});
    if (!reply.ok) { const text = failureMessage(reply); if (text) showError(text); return; }
    await refresh();
    if (status) status.textContent = message(done[action] ?? 'GENERIC');
    document.getElementById(button.dataset.focus ?? '')?.focus();
  });
}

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
function clearFieldIssues(form: HTMLFormElement): void {
  for (const input of form.querySelectorAll<HTMLInputElement>('[aria-invalid]')) input.removeAttribute('aria-invalid');
  for (const error of form.querySelectorAll<HTMLElement>('.field-error')) { error.textContent = ''; error.hidden = true; }
}

const field = (data: FormData, name: string): string => { const entry = data.get(name); return typeof entry === 'string' ? entry : ''; };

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

async function saveProfile(form: HTMLFormElement): Promise<void> {
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await run(submit, async () => {
    clearFieldIssues(form);
    updatePhone();
    if (linkedin) linkedin.value = completeLinkedinAddress(linkedin.value);
    const data = new FormData(form);
    const payload = Object.fromEntries(['name', 'specialty', 'education', 'country', 'email', 'phone', 'linkedin', 'interactionLanguage', 'additionalInformation'].map(name => [name, field(data, name)]));
    const reply = await send('/expert/profile', payload);
    if (reply.status === 400 && reply.body.error?.code === 'PROFILE_INVALID' && reply.body.fields) {
      showFieldIssues(form, reply.body.fields);
      showError(message('PROFILE_INVALID'));
      return;
    }
    if (!reply.ok) { const text = failureMessage(reply); if (text) showError(text); return; }
    if (status) status.textContent = message('PROFILE_SAVED');
  });
}

async function savePrivacy(form: HTMLFormElement): Promise<void> {
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await run(submit, async () => {
    const names = ['discloseName', 'discloseLocation', 'discloseOrganization', 'acceptDocuments', 'acceptImages', 'acceptAudio', 'discloseEmail', 'discloseLinkedin'];
    const payload = Object.fromEntries(names.map(name => [name, form.querySelector<HTMLInputElement>(`[name="${name}"]`)!.checked]));
    const organization = form.querySelector<HTMLInputElement>('[name="publicOrganization"]')!;
    const reply = await send('/expert/privacy', { ...payload, publicOrganization: organization.value });
    if (!reply.ok) { const error = failureMessage(reply); if (error) showError(error); return; }
    if (status) status.textContent = document.documentElement.lang === 'pt-BR' ? 'Privacidade salva.' : 'Privacy saved.';
  });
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
  else if (button.dataset.action) void act(button);
  else if (button.id === 'sign-out') void signOut(button);
});
document.addEventListener('change', event => {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === 's-invites') void toggleInvitations(target);
  else if (target instanceof HTMLInputElement && target.name === 'discloseName' && target.form?.id === 'privacy-form') {
    // Contact is shared only with the name: the boxes follow it, and the server enforces the same rule.
    for (const name of ['discloseEmail', 'discloseLinkedin']) {
      const box = target.form.querySelector<HTMLInputElement>(`[name="${name}"]`);
      if (box) { box.disabled = !target.checked; if (!target.checked) box.checked = false; }
    }
  }
  else if (target instanceof HTMLSelectElement && target.id === 's-language') void saveConversationLanguage(target);
});
document.addEventListener('submit', event => {
  const form = event.target instanceof HTMLFormElement ? event.target : undefined;
  if (form?.id === 'profile-form') { event.preventDefault(); void saveProfile(form); }
  else if (form?.id === 'privacy-form') { event.preventDefault(); void savePrivacy(form); }
  else if (form?.id === 'deactivate-form') { event.preventDefault(); void deactivate(form); }
});

// A page opened while a code is waiting (a reload, another tab) keeps following it.
const waiting = document.querySelector<HTMLElement>('#link-region[data-link="waiting"]');
if (waiting?.dataset.expires) watchLink(Date.parse(waiting.dataset.expires));
