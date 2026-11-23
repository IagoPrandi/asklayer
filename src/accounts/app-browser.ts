/** Behavior of the /app pages. Bundled to dist/accounts/assets/app.js; the pages never carry inline script. */
import './language-picker.js';
type Messages = Record<'COPIED' | 'COPY_FAILED' | 'NETWORK' | 'GENERIC' | 'SIGN_OUT' | 'LABEL_INVALID' | 'KEY_LIMIT' | 'EMAIL_MISMATCH' | 'KEY_REVOKED' | 'APP_REVOKED', string>;
type Reply = { ok: boolean; status: number; body: { error?: { code?: string }; token?: string } };

const root = document.querySelector<HTMLElement>('#app-root');
if (!root) throw new Error('APP_ROOT_MISSING');
const messages = JSON.parse(root.dataset.messages ?? '{}') as Messages;
const { auth = '/api/auth', signIn = '/sign-in' } = root.dataset;
const failure = document.querySelector<HTMLElement>('#form-error');
const status = document.querySelector<HTMLElement>('#status');

function showError(message: string): void {
  if (!failure) throw new Error(message);
  failure.textContent = message;
  failure.hidden = false;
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
  switch (reply.body.error?.code) {
    case 'API_KEY_LIMIT_REACHED': return messages.KEY_LIMIT;
    case 'API_KEY_LABEL_INVALID': return messages.LABEL_INVALID;
    case 'EMAIL_CONFIRMATION_MISMATCH': return messages.EMAIL_MISMATCH;
    default: return messages.GENERIC;
  }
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
    showError(messages.NETWORK);
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

/** Re-reads the current page from the server and swaps the regions that change after an action. */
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
    if (status) status.textContent = messages.COPIED;
    const label = button.textContent;
    button.textContent = messages.COPIED;
    setTimeout(() => { button.textContent = label; }, 2000);
  } catch {
    showError(messages.COPY_FAILED);
  }
}

async function createKey(form: HTMLFormElement): Promise<void> {
  const input = form.querySelector<HTMLInputElement>('#key-label')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await run(submit, async () => {
    const label = input.value.trim();
    if (label.length < 1 || label.length > 60) { showError(messages.LABEL_INVALID); input.focus(); return; }
    const reply = await send('/app/keys', { label });
    if (!reply.ok || typeof reply.body.token !== 'string') { const message = failureMessage(reply); if (message) showError(message); return; }
    const panel = document.querySelector<HTMLElement>('#new-key')!;
    panel.querySelector('code')!.textContent = reply.body.token;
    panel.hidden = false;
    // The key is announced first; the list behind it is refreshed afterwards.
    panel.focus();
    await refresh();
  });
}

async function revoke(button: HTMLButtonElement, path: string, done: string): Promise<void> {
  await run(button, async () => {
    const reply = await send(path, {});
    if (!reply.ok) { const message = failureMessage(reply); if (message) showError(message); return; }
    await refresh();
    if (status) status.textContent = done;
  });
}

async function deactivate(form: HTMLFormElement): Promise<void> {
  const input = form.querySelector<HTMLInputElement>('#confirm-email')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  await run(submit, async () => {
    const reply = await send('/app/account/deactivate', { email: input.value });
    if (!reply.ok) { const message = failureMessage(reply); if (message) showError(message); return; }
    location.assign(signIn);
  });
}

async function signOut(button: HTMLButtonElement): Promise<void> {
  clearMessages();
  button.disabled = true;
  try {
    const reply = await send(`${auth}/sign-out`, {});
    if (!reply.ok) { showError(messages.SIGN_OUT); return; }
    location.assign(signIn);
  } catch {
    showError(messages.NETWORK);
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target : undefined;
  const button = target?.closest<HTMLButtonElement>('button');
  if (!button) return;
  if (button.dataset.copy) void copy(button);
  else if (button.dataset.revokeKey) void revoke(button, `/app/keys/${encodeURIComponent(button.dataset.revokeKey)}/revoke`, messages.KEY_REVOKED);
  else if (button.dataset.revokeApp) void revoke(button, `/app/apps/${encodeURIComponent(button.dataset.revokeApp)}/revoke`, messages.APP_REVOKED);
  else if (button.id === 'sign-out') void signOut(button);
});
document.addEventListener('submit', event => {
  const form = event.target instanceof HTMLFormElement ? event.target : undefined;
  if (form?.id === 'key-form') { event.preventDefault(); void createKey(form); }
  else if (form?.id === 'deactivate-form') { event.preventDefault(); void deactivate(form); }
});
