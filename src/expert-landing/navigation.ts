import { copyAttribute, copyText, languagePicker, type Language } from './i18n.js';

export function connectAgentLink(language: Language, secondary = false): string {
  return `<a class="button${secondary ? ' button-secondary' : ''}" data-language-link href="/sign-in?next=/app&amp;lang=${language}">${copyText('Connect your agent', language)}</a>`;
}

export function landingHeader(language: Language, links: readonly string[]): string {
  return `<header class="container landing-header">
    <a class="brand" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}><img class="brand-monogram" src="/experts/assets/askhuman-monogram.svg" alt="" width="27" height="27"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30"></a>
    <div class="header-actions"><div class="header-links">${links.join('')}</div>${languagePicker(language)}
      <details class="header-menu"><summary aria-label="Menu"><svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 6h16M4 12h16M4 18h16"/></svg></summary>
        <ul>${links.map(link => `<li>${link}</li>`).join('')}</ul></details></div>
  </header>`;
}
