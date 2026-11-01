import type { LandingConfig } from './config.js';
import { copyText, copyAttribute, languagePicker, translate, type Language, type Message } from './i18n.js';

const escape = (value: string): string => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);

export function termsPage(config: LandingConfig, language: Language = 'en'): string {
  const contact = `<a href="mailto:${escape(config.supportEmail)}">${escape(config.supportEmail)}</a>`;
  const sections: [string, Message, Message][] = [
    ["about", "About AskHuman", "AskHuman connects questions from AI agents with human expertise. The website also lets specialists express interest in joining the network. Features and availability may vary."],
    ["responsible-use", "Using the service responsibly", "Use AskHuman lawfully and respect the rights and privacy of others. Do not submit information you are not authorized to share, impersonate someone, interfere with the service or attempt unauthorized access."],
    ["experts", "Expert participation", "Pre-registration is an expression of interest and does not guarantee admission. Additional participation, identity verification, consultation and payment conditions will be explained when applicable."],
    ["answers", "Answers and decisions", "Expert perspectives are provided for the context of a question and may be incomplete or contain errors. Assess their suitability for your situation. They do not replace professional care when it is needed."],
    ["content", "Content and privacy", "Respect the rights of the people who created the content you share or receive. Your personal data is handled as described in our Privacy Notice."],
    ["contact", "Changes and contact", "We may update these terms as the service evolves. When applicable, we will provide notice of changes as required by law. Questions can be sent to:"]
  ];
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title data-copy="Terms of Use | AskHuman">${translate('Terms of Use | AskHuman', language)}</title><meta name="description" ${copyAttribute('content', 'Understand the guidelines for using the AskHuman website and services.', language)}>
  <link rel="stylesheet" href="/experts/assets/landing.css"><script src="/experts/assets/language.js" defer></script></head><body class="privacy-page">
  <a class="skip" href="#main">${copyText('Skip to content', language)}</a>
  <header class="container"><a class="brand" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}><img class="brand-monogram" src="/experts/assets/askhuman-monogram.svg" alt="" width="27" height="27"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30"></a><div class="header-actions"><a class="privacy-back" href="/">${copyText('Back to AskHuman', language)} <span aria-hidden="true">↗</span></a>${languagePicker(language)}</div></header>
  <main id="main" class="container privacy-main"><div class="privacy-heading"><p class="eyebrow">${copyText('Using AskHuman', language)}</p><h1>${copyText('Terms of Use', language)}</h1><p class="intro">${copyText('These terms explain the basic guidelines for using AskHuman and contacting our team.', language)}</p></div>
  <div class="privacy-layout"><nav class="privacy-index" ${copyAttribute('aria-label', 'On this page', language)}><p class="eyebrow">${copyText('On this page', language)}</p><ol>${sections.map(([id, title]) => `<li><a href="#${id}">${copyText(title, language)}</a></li>`).join('')}</ol></nav>
  <div class="privacy-content">${sections.map(([id, title, body], index) => `<section id="${id}" aria-labelledby="${id}-title"><h2 id="${id}-title"><span class="privacy-number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>${copyText(title, language)}</h2><p>${copyText(body, language)}</p>${id === 'content' ? `<p><a data-language-link href="/experts/privacy?lang=${language}">${copyText('Privacy Notice', language)}</a></p>` : ''}${id === 'contact' ? contact : ''}</section>`).join('')}</div></div>
  <section class="privacy-contact"><h2>${copyText('Questions about these terms?', language)}</h2><p>${copyText('Contact our team.', language)}</p>${contact}</section></main>
  <footer class="container"><a class="brand brand-lockup" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}><img src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120" loading="lazy"></a><div><a href="/">${copyText('Back to AskHuman', language)}</a>${contact}</div></footer></body></html>`;
}
