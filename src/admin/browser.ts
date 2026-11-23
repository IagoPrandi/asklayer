/** Behavior of the /admin pages. Bundled to dist/accounts/assets/admin.js; the pages never carry inline script. */
import '../accounts/language-picker.js';
type Messages = Record<'NETWORK' | 'GENERIC' | 'SIGN_OUT' | 'DONE' | 'JUSTIFICATION_REQUIRED' | 'INVALID_REVIEW_TRANSITION' | 'ADMIN_ACCOUNT_PROTECTED'
  | 'NOT_FOUND' | 'SESSION_ENDED' | 'ADMIN_REQUIRED' | 'NO_ACCOUNT', string>;
type Reply = { ok: boolean; status: number; body: { error?: { code?: string } } };

const root = document.querySelector<HTMLElement>('#admin-root');
if (!root) throw new Error('ADMIN_ROOT_MISSING');
const messages = JSON.parse(root.dataset.messages ?? '{}') as Messages;
const { signIn = '/sign-in' } = root.dataset;
const failure = document.querySelector<HTMLElement>('#form-error');
const status = document.querySelector<HTMLElement>('#status');
const REASON_MIN = 10;
const REASON_MAX = 1000;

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

/** Every server answer maps to a visible message; none is swallowed. A lost or expired session reloads the page, which says what to do. */
function failureMessage(reply: Reply): string | undefined {
  if (reply.status === 401) { location.reload(); return undefined; }
  switch (reply.body.error?.code) {
    case 'JUSTIFICATION_REQUIRED': return messages.JUSTIFICATION_REQUIRED;
    case 'INVALID_REVIEW_TRANSITION': return messages.INVALID_REVIEW_TRANSITION;
    case 'ADMIN_ACCOUNT_PROTECTED': return messages.ADMIN_ACCOUNT_PROTECTED;
    case 'ADMIN_REQUIRED': return messages.ADMIN_REQUIRED;
    case 'EXPERT_NOT_FOUND': case 'USER_NOT_FOUND': case 'API_KEY_NOT_FOUND': case 'APP_NOT_FOUND': case 'ACCOUNT_DEACTIVATED': case 'OWNER_NOT_FOUND':
      return messages.NOT_FOUND;
    case 'WHATSAPP_ACCOUNT_UNBOUND': case 'WHATSAPP_ACCOUNT_AMBIGUOUS': return messages.NO_ACCOUNT;
    default: return messages.GENERIC;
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

/** One decision: the justification is checked here for the message, and again by the server, which is the authority. */
async function decide(form: HTMLFormElement): Promise<void> {
  const reason = form.querySelector<HTMLTextAreaElement>('textarea[name="reason"]')!;
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
  clearMessages();
  const text = reason.value.replace(/\r\n/g, '\n').trim();
  const length = [...text].length;
  if (length < REASON_MIN || length > REASON_MAX) {
    reason.setAttribute('aria-invalid', 'true');
    showError(messages.JUSTIFICATION_REQUIRED);
    reason.focus();
    return;
  }
  reason.removeAttribute('aria-invalid');
  const label = submit.textContent;
  submit.disabled = true;
  submit.textContent = submit.dataset.working ?? label;
  try {
    const payload: Record<string, unknown> = { reason: text };
    if (form.dataset.accepting !== undefined) payload.accepting = form.dataset.accepting === 'true';
    const reply = await send(form.dataset.path ?? '', payload);
    if (!reply.ok) { const message = failureMessage(reply); if (message) showError(message); return; }
    await refresh();
    if (status) { status.textContent = messages.DONE; status.focus(); }
  } catch {
    showError(messages.NETWORK);
  } finally {
    // The form may have been replaced by the refresh; the old button is only restored if it is still on the page.
    if (submit.isConnected) { submit.disabled = false; submit.textContent = label; }
  }
}

async function signOut(button: HTMLButtonElement): Promise<void> {
  clearMessages();
  button.disabled = true;
  try {
    const reply = await send('/admin/sign-out', {});
    if (!reply.ok) { showError(messages.SIGN_OUT); return; }
    location.assign(`${signIn}?next=${encodeURIComponent('/admin')}`);
  } catch {
    showError(messages.NETWORK);
  } finally {
    button.disabled = false;
  }
}

document.addEventListener('click', event => {
  const target = event.target instanceof Element ? event.target : undefined;
  const button = target?.closest<HTMLButtonElement>('button');
  if (button?.id === 'sign-out') void signOut(button);
});
document.addEventListener('submit', event => {
  const form = event.target instanceof HTMLFormElement ? event.target : undefined;
  if (form?.dataset.adminAction !== undefined) { event.preventDefault(); void decide(form); }
});
