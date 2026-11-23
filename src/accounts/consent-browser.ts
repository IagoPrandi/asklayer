/** Consent page behavior. Bundled to dist/accounts/assets/consent.js; the page never carries inline script. */
import './language-picker.js';
const panel = document.querySelector<HTMLElement>('#consent');
if (!panel) throw new Error('CONSENT_PANEL_MISSING');
const { auth = '/api/auth', oauthQuery = '' } = panel.dataset;
const messages = JSON.parse(panel.dataset.messages ?? '{}') as { FAILED: string };
const failure = document.querySelector<HTMLElement>('#form-error')!;
const buttons = [...document.querySelectorAll<HTMLButtonElement>('#accept, #deny')];
// The server-issued redirect never uses a scheme that runs code in this page.
const forbiddenSchemes = new Set(['javascript:', 'data:', 'vbscript:', 'blob:', 'file:']);

function showError(message: string): void {
  failure.textContent = message;
  failure.hidden = false;
}

async function decide(accept: boolean, button: HTMLButtonElement): Promise<void> {
  failure.hidden = true;
  const labels = buttons.map(item => item.textContent);
  for (const item of buttons) item.disabled = true;
  button.textContent = button.dataset.working ?? button.textContent;
  try {
    const response = await fetch(`${auth}/oauth2/consent`, {
      method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accept, oauth_query: oauthQuery }),
    });
    const body = await response.json().catch(() => ({})) as { url?: unknown };
    const target = response.ok && typeof body.url === 'string' ? new URL(body.url, location.href) : undefined;
    if (!target || forbiddenSchemes.has(target.protocol)) throw new Error('CONSENT_REDIRECT_INVALID');
    location.assign(target.href);
  } catch {
    showError(messages.FAILED);
    buttons.forEach((item, index) => { item.disabled = false; item.textContent = labels[index] ?? item.textContent; });
  }
}

document.querySelector<HTMLButtonElement>('#accept')?.addEventListener('click', event => { void decide(true, event.currentTarget as HTMLButtonElement); });
document.querySelector<HTMLButtonElement>('#deny')?.addEventListener('click', event => { void decide(false, event.currentTarget as HTMLButtonElement); });
