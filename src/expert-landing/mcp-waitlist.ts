import { mcpWaitlistSchema } from './schema.js';
import { currentLanguage, setMessage, setValidationMessage } from './messages.js';

const form = document.querySelector<HTMLFormElement>('#mcp-waitlist-form')!;
const status = document.querySelector<HTMLDivElement>('#mcp-waitlist-status')!;
const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
let submitting = false;
let retryAt = 0;

function clearErrors(): void {
  form.querySelectorAll('[aria-invalid]').forEach(element => element.removeAttribute('aria-invalid'));
  form.querySelectorAll<HTMLParagraphElement>('.field-error').forEach(element => { element.hidden = true; element.textContent = ''; delete element.dataset.copy; });
}
function showErrors(fields: Record<string, string>): void {
  let focused = false;
  for (const [name, message] of Object.entries(fields)) {
    const input = form.elements.namedItem(name);
    const error = document.getElementById(`mcp-${name}-error`);
    if (input instanceof HTMLElement && error) {
      input.setAttribute('aria-invalid', 'true'); setValidationMessage(error, message); error.hidden = false;
      if (!focused) { input.focus(); focused = true; }
    }
  }
  setMessage(status, focused ? 'Please check the highlighted fields.' : 'We couldn’t add you to the waitlist. Please try again.');
}
function updateButton(): void {
  const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
  button.disabled = submitting || remaining > 0;
  setMessage(button, submitting ? 'Submitting…' : remaining ? 'Try again in {seconds}s' : 'Join the waitlist', { seconds: String(remaining) });
  if (remaining) window.setTimeout(updateButton, 1000);
}

interface ApiResult { saved?: boolean; error?: { fields?: Record<string, string> } }

form.addEventListener('submit', event => {
  event.preventDefault();
  if (submitting || Date.now() < retryAt) return;
  clearErrors();
  const data = new FormData(form);
  const parsed = mcpWaitlistSchema.safeParse({
    email: data.get('email'), language: currentLanguage(), consent: data.get('consent') === 'on', website: data.get('website'),
  });
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[String(issue.path[0])] ??= issue.message;
    showErrors(fields); return;
  }
  submitting = true; form.setAttribute('aria-busy', 'true'); updateButton(); setMessage(status, 'Submitting…');
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  void (async () => {
    try {
      const response = await fetch('/public/mcp-waitlist', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(parsed.data), signal: controller.signal,
      });
      const result = await response.json() as ApiResult;
      if (response.ok && result.saved === true) {
        form.hidden = true;
        const title = document.createElement('h4'); setMessage(title, 'You’re on the MCP waitlist.');
        const text = document.createElement('p'); setMessage(text, 'We’ll email you when access for your agent is ready.');
        status.replaceChildren(title, text); status.focus();
      } else if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'));
        retryAt = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
        setMessage(status, 'Too many attempts. Please wait and try again.');
      } else if (result.error?.fields) showErrors(result.error.fields);
      else setMessage(status, 'We couldn’t add you to the waitlist. Please try again.');
    } catch {
      setMessage(status, 'We couldn’t confirm whether you joined the waitlist. Please try again.');
    } finally {
      window.clearTimeout(timeout); submitting = false; form.removeAttribute('aria-busy'); updateButton();
    }
  })();
});
