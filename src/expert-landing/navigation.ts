import { PRIVACY_PATH } from './config.js';
import { copyAttribute, copyText, escapeCopy, languagePicker, type Language } from './i18n.js';

export function becomeExpertLink(language: Language, secondary = false): string {
  return `<a class="button${secondary ? ' button-secondary' : ''}" data-language-link href="/sign-in?next=/expert&amp;lang=${language}">${copyText('Become an expert', language)}</a>`;
}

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

/** `howItWorks` is false off the landing: the anchor exists only on its pages (the portal reuses this footer). */
export function landingFooter(language: Language, supportEmail: string, { howItWorks = true }: { howItWorks?: boolean } = {}): string {
  const email = escapeCopy(supportEmail);
  return `<footer class="container landing-footer">
    <div class="landing-footer-brand"><a class="brand brand-lockup" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}><img src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120" loading="lazy"></a><p class="micro" lang="en">Connecting human expertise and artificial intelligence.</p></div>
    <nav ${copyAttribute('aria-label', 'Footer navigation', language)}>
      ${howItWorks ? `<a href="#how-it-works">${copyText('How it works', language)}</a>` : ''}
      <a data-language-link href="/experts?lang=${language}">${copyText('For experts', language)}</a>
      <a data-language-link href="${PRIVACY_PATH}?lang=${language}">${copyText('Privacy', language)}</a>
      <a data-language-link href="/terms?lang=${language}">${copyText('Terms of use', language)}</a>
      <a href="mailto:${email}">${email}</a>
    </nav>
  </footer>`;
}
