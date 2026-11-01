import { formatCopy, portuguese, type Language, type Message } from './i18n.js';

/** Side-effect free, so page scripts can share it without initializing the language picker twice. */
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
