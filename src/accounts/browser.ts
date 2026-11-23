/** Sign-in page behavior. Bundled to dist/accounts/assets/sign-in.js; the page never carries inline script. */
import './language-picker.js';
type Messages = Record<'EMAIL_DELIVERY_FAILED' | 'RATE_LIMITED' | 'INVALID_EMAIL' | 'GOOGLE' | 'NETWORK' | 'SIGN_OUT' | 'GENERIC', string>;
type Reply = { ok: boolean; status: number; body: Record<string, unknown> };

const panel = document.querySelector<HTMLElement>('#panel');
if (!panel) throw new Error('SIGN_IN_PANEL_MISSING');
const messages = JSON.parse(panel.dataset.messages ?? '{}') as Messages;
const { next = '/app', language = 'en', auth = '/api/auth', signIn = '/sign-in' } = panel.dataset;
const failure = document.querySelector<HTMLElement>('#form-error')!;
const errorCallback = `${signIn}?next=${encodeURIComponent(next)}`;

function showError(message: string): void {
  failure.textContent = message;
  failure.hidden = false;
}
function clearError(): void {
  failure.textContent = '';
  failure.hidden = true;
  document.querySelector('#page-error')?.remove();
}

async function post(path: string, payload: unknown): Promise<Reply> {
  const response = await fetch(`${auth}${path}`, {
    method: 'POST', credentials: 'same-origin',
    headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const body = await response.json().catch(() => ({})) as Record<string, unknown>;
  return { ok: response.ok, status: response.status, body };
}

/** Every server failure maps to a visible message; none is swallowed. */
function failureMessage(reply: Reply): string {
  if (reply.body.code === 'EMAIL_DELIVERY_FAILED') return messages.EMAIL_DELIVERY_FAILED;
  if (reply.status === 429) return messages.RATE_LIMITED;
  if (reply.status === 400 && reply.body.code === 'VALIDATION_ERROR') return messages.INVALID_EMAIL;
  return messages.GENERIC;
}

const retry = document.querySelector<HTMLButtonElement>('#retry');
const sent = document.querySelector<HTMLElement>('#sent');
const form = document.querySelector<HTMLFormElement>('#email-form');
const google = document.querySelector<HTMLButtonElement>('#google');
const signOut = document.querySelector<HTMLButtonElement>('#sign-out');
const divider = document.querySelector<HTMLElement>('.divider');

function showSent(visible: boolean): void {
  sent!.hidden = !visible;
  form!.hidden = visible;
  if (google) google.hidden = visible;
  if (divider) divider.hidden = visible;
}

async function requestLink(form: HTMLFormElement): Promise<void> {
  clearError();
  const email = form.querySelector<HTMLInputElement>('#email')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  if (!email.value.trim() || !email.checkValidity()) { showError(messages.INVALID_EMAIL); email.focus(); return; }
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = submit.dataset.sending ?? label;
  try {
    const reply = await post('/sign-in/magic-link', {
      email: email.value.trim(), callbackURL: next, newUserCallbackURL: next, errorCallbackURL: errorCallback, metadata: { language },
    });
    if (!reply.ok) { showError(failureMessage(reply)); return; }
    showSent(true);
    sent!.focus();
  } catch {
    showError(messages.NETWORK);
  } finally {
    submit.disabled = false;
    submit.textContent = label;
  }
}

async function startGoogle(button: HTMLButtonElement): Promise<void> {
  clearError();
  button.disabled = true;
  try {
    const reply = await post('/sign-in/social', { provider: 'google', callbackURL: next, newUserCallbackURL: next, errorCallbackURL: errorCallback });
    const url = typeof reply.body.url === 'string' ? new URL(reply.body.url) : undefined;
    // The authorization URL must belong to Google; anything else is reported, never followed.
    if (!reply.ok || !url || url.origin !== 'https://accounts.google.com') { showError(reply.status === 429 ? messages.RATE_LIMITED : messages.GOOGLE); return; }
    location.assign(url.href);
  } catch {
    showError(messages.NETWORK);
  } finally {
    button.disabled = false;
  }
}

async function endSession(button: HTMLButtonElement): Promise<void> {
  clearError();
  button.disabled = true;
  try {
    const reply = await post('/sign-out', {});
    if (!reply.ok) { showError(messages.SIGN_OUT); return; }
    location.assign(errorCallback);
  } catch {
    showError(messages.NETWORK);
  } finally {
    button.disabled = false;
  }
}

form?.addEventListener('submit', event => { event.preventDefault(); void requestLink(form); });
retry?.addEventListener('click', () => { showSent(false); form!.querySelector<HTMLInputElement>('#email')!.focus(); });
google?.addEventListener('click', () => { void startGoogle(google); });
signOut?.addEventListener('click', () => { void endSession(signOut); });
