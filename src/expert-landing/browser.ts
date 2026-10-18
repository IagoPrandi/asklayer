import { campaignSources, registrationSchema } from './schema.js';
import { initializeAreaPicker } from './area-picker.js';
import { setMessage, setValidationMessage } from './language.js';

const form = document.querySelector<HTMLFormElement>('#registration')!;
const status = document.querySelector<HTMLDivElement>('#status')!;
const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
const specialty = form.elements.namedItem('specialty') as HTMLInputElement;
const other = form.elements.namedItem('otherSpecialty') as HTMLInputElement;
const sourceParam = new URLSearchParams(location.search).get('utm_source');
const source = campaignSources.find(value => value === sourceParam) ?? 'direct';
let submitting = false;
let retryAt = 0;
let lastPayload = '';
let retryKey = '';
let started = false;
initializeAreaPicker();

function metric(event: 'waitlist_cta_click' | 'waitlist_form_start'): void {
  void fetch('/public/expert-landing-events', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ event, source }),
  }).then(response => {
    if (!response.ok) console.warn('Landing measurement could not be recorded.');
  }).catch(() => console.warn('Landing measurement could not be confirmed.'));
}

document.querySelectorAll<HTMLAnchorElement>('a[href="#expert-waitlist"]').forEach(link => {
  link.addEventListener('click', event => {
    event.preventDefault();
    metric('waitlist_cta_click');
    history.pushState(null, '', '#expert-waitlist');
    const title = document.querySelector<HTMLHeadingElement>('#form-title')!;
    title.scrollIntoView({ block: 'start' });
    title.focus({ preventScroll: true });
  });
});
if (location.hash === '#expert-waitlist') document.querySelector<HTMLHeadingElement>('#form-title')!.focus();
form.addEventListener('input', () => {
  if (!started) { started = true; metric('waitlist_form_start'); }
});
specialty.addEventListener('change', () => {
  const visible = specialty.value === 'other';
  document.querySelector('#other-field')!.toggleAttribute('hidden', !visible);
  other.disabled = !visible;
  other.required = visible;
});

function clearErrors(): void {
  form.querySelectorAll('[aria-invalid]').forEach(element => element.removeAttribute('aria-invalid'));
  form.querySelectorAll<HTMLParagraphElement>('.field-error').forEach(element => { element.hidden = true; element.textContent = ''; delete element.dataset.copy; });
}
function showErrors(fields: Record<string, string>): void {
  let focused = false;
  for (const [name, message] of Object.entries(fields)) {
    const input = name === 'specialty' ? document.querySelector<HTMLInputElement>('#specialty-search') : form.elements.namedItem(name);
    const error = document.getElementById(`${name}-error`);
    if (input instanceof HTMLElement && error) {
      input.setAttribute('aria-invalid', 'true'); setValidationMessage(error, message); error.hidden = false;
      if (!focused) { input.focus(); focused = true; }
    }
  }
  setMessage(status, 'Please check the highlighted fields.');
}
function updateButton(): void {
  const remaining = Math.max(0, Math.ceil((retryAt - Date.now()) / 1000));
  button.disabled = submitting || remaining > 0;
  setMessage(button, submitting ? 'Submitting…' : remaining ? 'Try again in {seconds}s' : 'Pre-register as an expert', { seconds: String(remaining) });
  if (remaining) window.setTimeout(updateButton, 1000);
}

interface ApiResult { saved?: boolean; error?: { code?: string; message?: string; fields?: Record<string, string> } }

form.addEventListener('submit', (event) => {
  event.preventDefault();
  if (submitting || Date.now() < retryAt) return;
  clearErrors();
  const data = new FormData(form);
  const parsed = registrationSchema.safeParse({
    fullName: data.get('fullName'), email: data.get('email'), phone: data.get('phone'), specialty: data.get('specialty'),
    otherSpecialty: specialty.value === 'other' ? data.get('otherSpecialty') : '',
    experience: data.get('experience'), linkedin: data.get('linkedin'), consent: data.get('consent') === 'on',
    source, website: data.get('website'),
  });
  if (!parsed.success) {
    const fields: Record<string, string> = {};
    for (const issue of parsed.error.issues) fields[String(issue.path[0])] ??= issue.message;
    showErrors(fields); return;
  }
  const payload = JSON.stringify(parsed.data);
  if (!window.isSecureContext || typeof crypto.randomUUID !== 'function') {
    setMessage(status, 'A secure connection is required. Open the AskHuman page using HTTPS and try again.');
    return;
  }
  if (payload !== lastPayload || !retryKey) { retryKey = crypto.randomUUID(); lastPayload = payload; }
  submitting = true; form.setAttribute('aria-busy', 'true'); updateButton(); setMessage(status, 'Submitting…');
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15000);
  void (async () => {
    try {
      const response = await fetch('/public/expert-pre-registrations', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': retryKey },
        body: payload, signal: controller.signal,
      });
      const result = await response.json() as ApiResult;
      if (response.ok && result.saved === true) {
        form.hidden = true;
        delete status.dataset.copy;
        const title = document.createElement('h3'); setMessage(title, 'Your pre-registration is saved.');
        const text = document.createElement('p'); setMessage(text, 'Your application will be evaluated and validated. We’ll contact you about the outcome or any additional information needed.');
        status.replaceChildren(title, text); status.focus();
      } else if (response.status === 429) {
        const seconds = Number(response.headers.get('Retry-After'));
        retryAt = Date.now() + (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000;
        setMessage(status, 'Too many attempts. Please wait and try again.');
      } else if (result.error?.fields) showErrors(result.error.fields);
      else if (response.status === 409) {
        retryKey = ''; setMessage(status, 'This retry key conflicts with a previous submission. Submit again with a new key.');
      } else setMessage(status, 'We couldn’t save your pre-registration. Please try again.');
    } catch {
      setMessage(status, 'We couldn’t confirm whether your pre-registration was saved. Retry to confirm.');
    } finally {
      window.clearTimeout(timeout); submitting = false; form.removeAttribute('aria-busy'); updateButton();
    }
  })();
});
