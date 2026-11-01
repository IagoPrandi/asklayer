import { formatCopy, languageCookie, languageCookies, portuguese, preferredLanguage, supportedLanguage, type Language, type Message } from './i18n.js';

export const currentLanguage = (): Language => document.documentElement.lang === 'pt-BR' ? 'pt-BR' : 'en';

export function setMessage(element: HTMLElement, message: Message, params?: Record<string, string>, prefix = ''): void {
  element.dataset.copy = message;
  element.dataset.copyPrefix = prefix;
  if (params) element.dataset.copyParams = JSON.stringify(params);
  else delete element.dataset.copyParams;
  element.textContent = prefix + formatCopy(message, currentLanguage(), params);
}

export function setValidationMessage(element: HTMLElement, message: string): void {
  if (Object.hasOwn(portuguese, message)) {
    element.removeAttribute('lang');
    setMessage(element, message as Message, undefined, '! ');
  } else {
    // Preserve an unexpected server error verbatim rather than hiding its cause.
    delete element.dataset.copy;
    element.lang = 'en';
    element.textContent = `! ${message}`;
  }
}

function remember(language: Language): void {
  for (const cookie of languageCookies(language, location.protocol === 'https:')) document.cookie = cookie;
}

export function applyLanguage(language: Language): void {
  document.documentElement.lang = language;
  document.querySelectorAll<HTMLElement>('[data-copy]').forEach(element => {
    const message = element.dataset.copy as Message;
    const params = element.dataset.copyParams ? JSON.parse(element.dataset.copyParams) as Record<string, string> : undefined;
    element.textContent = (element.dataset.copyPrefix ?? '') + formatCopy(message, language, params);
  });
  for (const attribute of ['placeholder', 'aria-label', 'content'] as const) {
    document.querySelectorAll<HTMLElement>(`[data-copy-${attribute}]`).forEach(element => {
      element.setAttribute(attribute, formatCopy(element.getAttribute(`data-copy-${attribute}`) as Message, language));
    });
  }
  const picker = document.querySelector<HTMLSelectElement>('#language');
  if (picker) picker.value = language;
  document.querySelectorAll<HTMLAnchorElement>('a[data-language-link]').forEach(link => {
    const url = new URL(link.href);
    url.searchParams.set('lang', language);
    link.href = url.href;
  });
  document.dispatchEvent(new Event('askhuman:languagechange'));
}

const picker = document.querySelector<HTMLSelectElement>('#language');
if (picker) {
  const explicit = supportedLanguage(new URLSearchParams(location.search).get('lang') ?? undefined);
  const saved = document.cookie.split(';').map(part => part.trim()).find(part => part.startsWith(`${languageCookie}=`))?.slice(languageCookie.length + 1);
  const detected = preferredLanguage((navigator.languages?.length ? navigator.languages : [navigator.language]).join(','));
  applyLanguage(explicit ?? supportedLanguage(saved) ?? detected);
  if (explicit) remember(explicit);
  picker.addEventListener('change', () => {
    const language = supportedLanguage(picker.value)!;
    remember(language);
    applyLanguage(language);
    const url = new URL(location.href);
    url.searchParams.set('lang', language);
    history.replaceState(null, '', url);
  });
  picker.form?.addEventListener('submit', event => event.preventDefault());
}
