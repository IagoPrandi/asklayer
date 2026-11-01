import type { LandingConfig } from './config.js';
import { copyAttribute, copyText, escapeCopy, languagePicker, translate, type Language, type Message } from './i18n.js';

type Entry = readonly [Message, Message];
type Icon = keyof typeof glyphs;

/** Line glyphs drawn on a 48-unit grid inside an engraved double ring. */
const glyphs = {
  connect: 'M20 13v6M28 13v6M16 19h16v4a8 8 0 0 1-16 0zM24 31v5',
  ask: 'M15 15h18a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-8l-6 5v-5h-4a2 2 0 0 1-2-2V17a2 2 0 0 1 2-2zM19.5 22h.01M24 22h.01M28.5 22h.01',
  receive: 'M34 13c-9 1-15 8-17 18l-2 4M34 13c0 8-6 14-15 15M17 31l8-8',
  business: 'M12 20l12-7 12 7zM15 20v12M21 20v12M27 20v12M33 20v12M12 35h24',
  technology: 'M24 13v2M22 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0M23 19l-7 17M25 19l7 17M19 29h10',
  research: 'M24 17c-3-2-7-3-11-3v18c4 0 8 1 11 3c3-2 7-3 11-3V14c-4 0-8 1-11 3zM24 17v18',
  law: 'M24 12v23M18 35h12M13 17h22M13 17l-4 9h8zM35 17l-4 9h8z',
  health: 'M24 36V21M24 27c-6 0-9-4-9-10c6 0 9 4 9 10zM24 23c5 0 8-3 8-9c-5 0-8 3-8 9z',
  reviewed: 'M24 11l3 3h4v4l3 3-3 3v4h-4l-3 3-3-3h-4v-4l-3-3 3-3v-4h4zM20 21l3 3 5-6M19 31l-2 6 4-2 3 3M29 31l2 6-4-2-3 3',
  privacy: 'M17 23h14v12H17zM20 23v-4a4 4 0 0 1 8 0v4M24 27v4',
  authorship: 'M13 30c3-6 5-6 6-2s3 4 5-1s3-5 4 0s3 3 7 1M13 35h22',
  payments: 'M15 17a9 3.5 0 1 0 18 0a9 3.5 0 1 0-18 0M15 17v6c0 2 4 3.5 9 3.5s9-1.5 9-3.5v-6M15 23v6c0 2 4 3.5 9 3.5s9-1.5 9-3.5v-6',
  evaluated: 'M13 21a8 8 0 1 0 16 0a8 8 0 1 0-16 0M27 27l8 8M17.5 21l2.5 2.5 4.5-5',
} as const;

const medallion = (icon: Icon): string => `<svg class="medallion" viewBox="0 0 48 48" width="56" height="56" aria-hidden="true" focusable="false"><circle class="medallion-ring" cx="24" cy="24" r="23"/><circle class="medallion-stipple" cx="24" cy="24" r="20"/><path d="${glyphs[icon]}"/></svg>`;

export function institutionalPage(config: LandingConfig, language: Language = 'en'): string {
  const text = (message: Message): string => copyText(message, language);
  const expertLink = (label: Message, button = false): string => `<a data-language-link href="/experts?lang=${language}"${button ? ' class="button institutional-secondary"' : ''}>${text(label)}<span aria-hidden="true">↗</span></a>`;
  const connect = (): string => `<a class="button" href="#connect">${text('Connect your agent')}<span aria-hidden="true">↗</span></a>`;
  const heading = (eyebrow: Message, title: Message): string => `<div class="section-heading"><p class="eyebrow">${text(eyebrow)}</p><h2>${text(title)}</h2></div>`;
  const items = (entries: readonly (readonly [Icon, Message, Message])[]): string => entries.map(([icon, title, body]) => `<article>${medallion(icon)}<div><h3>${text(title)}</h3><p>${text(body)}</p></div></article>`).join('');
  const brand = `<img class="brand-monogram" src="/experts/assets/askhuman-monogram.svg" alt="" width="27" height="27"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30">`;
  const dots = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';
  type Scene = readonly [question: Message, field: Message, expert: Message, answer: Message, closing: Message, contact?: Message];
  const scenes: Scene[] = [
    ['My creatinine went from 0.9 to 1.5 mg/dL between two tests. The lab only flagged the result as abnormal. Should I be worried?', 'Consulting an expert · Clinical medicine', 'Jéssica · General practitioner · 12 years of experience',
      'The increase compared with the previous result deserves attention, even if you feel well. I need to know the interval between the tests, your glomerular filtration rate, whether you were dehydrated and whether you recently took anti-inflammatory drugs. This information can change the interpretation considerably. I recommend talking to your doctor without waiting for your next routine appointment.',
      'The doctor identified points that need clarification. I can organize this information for a new consultation. You can also talk to your own doctor or contact Dr. Jéssica directly:', 'authorized professional contact'],
    ['Our software vendor breached the SLA for six weeks, but the contract sets a penalty of 12 monthly fees for cancellation. Can we terminate without paying?', 'Consulting an expert · Contract law', 'Miguel · Contract lawyer · 9 years of experience',
      'The main question is whether the vendor’s breach justifies termination and whether you followed the procedure set out in the contract. I would examine the severity of the failures, the notices sent, the deadline given for correction and the exceptions to the penalty. A hasty termination can weaken a favorable legal position. There are possible arguments, but I would need to analyze these clauses before recommending cancellation.',
      'Miguel pointed out the conditions that may determine whether the penalty applies. I can organize the clauses and the history of breaches to deepen the analysis. You can also contact him directly:', 'Miguel’s authorized professional contact'],
    ['Our backup storage was public for 47 minutes. We found no suspicious downloads in the application logs. Can we conclude there was no leak?', 'Consulting an expert · Information security', 'Hidden · Information security specialist · 10 years of experience',
      'No. Application logs may not record access made directly to the storage. I would reconstruct the permissions for that period, identify which files were accessible and cross-check the provider’s records with other available evidence. Without this analysis, the absence of recorded access does not mean the absence of exposure. If personal data is involved, the incident must also be assessed with those responsible for privacy.',
      'The specialist identified a gap in the investigation. I will add it to the analysis and organize the next steps to assess the scope of the exposure.'],
  ];
  const steps: [Icon, Message, Message][] = [
    ['connect', 'Connect your agent', 'Add AskHuman to your AI app via MCP. A single connection gives your agent access to the entire expert network.'],
    ['ask', 'Ask naturally', 'Talk to your agent as usual. When a question calls for specialized knowledge, it finds professionals with relevant experience and prepares the question with the right context. You approve the terms and costs before it is sent.'],
    ['receive', 'Receive it in your conversation', 'The expert responds and your agent incorporates the contribution into its analysis. Ask follow-up questions and deepen your investigation without switching apps.'],
  ];
  const areas: [Icon, Message][] = [
    ['business', 'Business and strategy'], ['technology', 'Technology and engineering'], ['research', 'Research and academia'],
    ['law', 'Finance and law'], ['health', 'Health and well-being'],
  ];
  const trust: [Icon, Message, Message][] = [
    ['reviewed', 'Reviewed experts', 'Profiles undergo review and validation before joining the network.'],
    ['privacy', 'Privacy comes first', 'Each consultation shares only the context the question needs.'],
    ['authorship', 'Authorship preserved', 'Each answer stays linked to its author, respecting the expert’s identification choices.'],
    ['payments', 'Transparent payments', 'Amounts are protected by smart contracts on Solana, with release and refund terms defined in advance.'],
    ['evaluated', 'Evaluated answers', 'Each contribution is checked for relevance to the question.'],
  ];
  const expertBenefits: Entry[] = [
    ['Build your reputation and visibility', 'Free answers also demonstrate your expertise and create new professional connections.'],
    ['Earn from what you know', 'The amount and terms are set before each consultation.'],
    ['Participate on your terms', 'Answer via WhatsApp or Telegram without disrupting your routine.'],
  ];
  const questions: Entry[] = [
    ['Which AI apps can I connect?', 'Any MCP-compatible agent or app.'],
    ['Do I need to talk directly to the expert?', 'No. Your agent conducts the consultation and presents the answer in your conversation.'],
    ['Are all consultations paid?', 'No. Experts offer free or paid answers. The price and terms appear before your authorization.'],
    ['Can I trust the answers?', 'Answers are human contributions, attributed and traceable, and are evaluated for relevance. No answer is an absolute guarantee of correctness: consider it in context and verify it when necessary.'],
  ];
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title data-copy="Wisdom, a prompt away.">${escapeCopy(translate('Wisdom, a prompt away.', language))}</title>
  <meta name="description" ${copyAttribute('content', 'Artificial intelligence has access to a wealth of information. With AskHuman, it also has access to people who truly understand the subject.', language)}>
  <link rel="stylesheet" href="/experts/assets/landing.css"><link rel="stylesheet" href="/experts/assets/institutional.css"><script src="/experts/assets/language.js" defer></script><script src="/experts/assets/institutional.js" defer></script><script src="/experts/assets/mcp-waitlist.js" defer></script></head>
  <body class="institutional"><a class="skip" href="#main">${text('Skip to content')}</a>
  <header class="container institutional-header"><a class="brand" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}>${brand}</a>
    <nav ${copyAttribute('aria-label', 'Main navigation', language)}><a href="#how-it-works">${text('How it works')}</a><a href="#applications">${text('Who it is for')}</a><a href="#for-experts">${text('For experts')}</a><a href="#faq">${text('Frequently asked questions')}</a></nav>
    <div class="header-actions">${connect()}${languagePicker(language)}</div>
  </header>
  <main id="main"><section class="hero" aria-labelledby="hero-title">
    <div class="hero-art" aria-hidden="true"><img class="painting hero-backdrop" src="/experts/assets/athens-hero-backdrop-1280.webp" srcset="/experts/assets/athens-hero-backdrop-640.webp 640w, /experts/assets/athens-hero-backdrop-1280.webp 1280w, /experts/assets/athens-hero-backdrop-2560.webp 2560w" sizes="100vw" alt="" width="2560" height="2004" decoding="async"><img class="painting hero-figures" src="/experts/assets/athens-band-trimmed-1280.webp" srcset="/experts/assets/athens-band-trimmed-640.webp 640w, /experts/assets/athens-band-trimmed-1280.webp 1280w, /experts/assets/athens-band-trimmed-2560.webp 2560w, /experts/assets/athens-band-trimmed-3840.webp 3840w" sizes="104vw" alt="" width="1350" height="455" decoding="async"></div>
    <div class="container hero-inner"><div class="hero-copy"><div class="hero-heading"><p class="eyebrow">${text('Artificial intelligence, human knowledge.')}</p><h1 id="hero-title">${text('Wisdom, a prompt away.')}</h1></div>
    <p class="intro">${text('Artificial intelligence has access to a wealth of information. With AskHuman, it also has access to people who truly understand the subject.')}</p></div>
    <div class="hero-side"><figure class="conversation">
      <div class="conversation-bar"><img src="/experts/assets/askhuman-monogram.svg" alt="" width="20" height="20"><span>AskHuman</span></div>
      <div class="scenes" role="region" tabindex="0" ${copyAttribute('aria-label', 'Example conversation', language)}>${scenes.map(([question, field, expert, answer, closing, contact], index) => `<div class="scene${index === 0 ? ' is-active' : ''}">
        <div class="turn turn-user" data-step><p class="speaker">${text('You')}</p><p data-question>${text(question)}</p></div>
        <div class="turn-agent"><div class="agent-head" data-step data-typing="630" data-reading="0.5">${dots}<p class="speaker">${text('Your agent')}</p><p class="consulting"><span class="pulse" aria-hidden="true"></span>${text(field)}</p></div>
          <blockquote class="expert-answer" data-step data-typing="1260" data-reading="0.15">${dots}<p class="speaker">${text(expert)}</p><p>${text(answer)}</p></blockquote>
          <p class="agent-closing" data-step data-typing="630" data-reading="0.8">${dots}${text(closing)}${contact ? ` <span class="contact-chip">${text(contact)}</span>` : ''}</p></div></div>`).join('')}</div>
      <div class="composer" aria-hidden="true"><span class="composer-text"></span><span class="composer-send">↑</span></div>
    </figure>
    <div class="hero-actions institutional-actions">${connect()}${expertLink('Join as an expert')}</div></div></div>
  </section>
  <section class="beige" id="how-it-works"><div class="container">${heading('As simple as asking a question', 'Your AI asks. An expert answers. You go further.')}<ol class="flow">
    ${steps.map(([icon, title, body], index) => `<li${index === 0 ? ' id="connect" tabindex="-1"' : ''}>${medallion(icon)}<div><p class="number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</p><h3>${text(title)}</h3><p>${text(body)}</p>${index === 0 ? `<a class="flow-link" href="#mcp-waitlist">${text('Join the MCP waitlist')}<span aria-hidden="true">↓</span></a>` : ''}</div></li>`).join('')}</ol>
    <div class="mcp-waitlist" id="mcp-waitlist"><div class="mcp-waitlist-intro"><p class="eyebrow">${text('MCP access')}</p><h3 id="mcp-waitlist-title">${text('Join the waitlist to connect your agent.')}</h3><p>${text('Leave your email and we’ll let you know as soon as AskHuman is ready to connect to your agent via MCP.')}</p></div>
    <div class="mcp-waitlist-panel"><form id="mcp-waitlist-form" novalidate aria-labelledby="mcp-waitlist-title">
      <div class="field"><label for="mcp-email">${text('Email address')}</label><div class="mcp-waitlist-row"><input id="mcp-email" name="email" type="email" required maxlength="254" autocomplete="email" aria-describedby="mcp-email-error"><button class="button" type="submit">${text('Join the waitlist')}</button></div><p class="field-error" id="mcp-email-error" hidden></p></div>
      <div class="honeypot" aria-hidden="true"><label for="mcp-website">${text('Leave this field empty')}</label><input id="mcp-website" name="website" tabindex="-1" autocomplete="off"></div>
      <div class="field"><label class="consent" for="mcp-consent"><input type="checkbox" name="consent" id="mcp-consent" required aria-describedby="mcp-consent-error"><span>${text('I agree to the ')}<a data-language-link href="/experts/privacy?lang=${language}" target="_blank" rel="noopener noreferrer">${text('Privacy Notice')}</a>${text(' and to be contacted about my MCP access.')}</span></label><p class="field-error" id="mcp-consent-error" hidden></p></div>
      <noscript><p>${text('Enable JavaScript to join the waitlist securely.')}</p></noscript></form><div id="mcp-waitlist-status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1"></div></div></div></div></section>
  <section class="container" id="applications">${heading('Knowledge for different challenges', 'Every field has someone who knows more.')}<ul class="areas">${areas.map(([icon, name]) => `<li>${medallion(icon)}<h3>${text(name)}</h3></li>`).join('')}</ul>
    <p class="micro">${text('Expert perspectives do not replace professional care when it is needed.')}</p></section>
  <section class="beige" id="trust"><div class="container section-grid">${heading('Knowledge with responsibility', 'Trust matters as much as the answer.')}<div class="trust">${items(trust)}</div></div></section>
  <section class="institutional-experts" id="for-experts"><div class="container section-grid"><div class="institutional-scholar-column">${heading('Human knowledge has value', 'You spent years learning. Now your knowledge finds those who need it.')}
    <div class="jerome-scene" aria-hidden="true"><img class="painting jerome-room" src="/experts/assets/jerome-study-room-800.webp" srcset="/experts/assets/jerome-study-room-800.webp 800w, /experts/assets/jerome-study-room-1600.webp 1600w" sizes="(max-width: 940px) 520px, 850px" alt="" width="1600" height="2092" loading="lazy" decoding="async"><img class="painting jerome-painting" src="/experts/assets/jerome-study-corrected-800.webp" srcset="/experts/assets/jerome-study-corrected-400.webp 400w, /experts/assets/jerome-study-corrected-800.webp 800w, /experts/assets/jerome-study-corrected-1200.webp 1200w" sizes="(max-width: 940px) 220px, 360px" alt="" width="1214" height="1295" loading="lazy" decoding="async"></div></div>
    <div class="institutional-prose"><p class="intro">${text('AskHuman connects your professional or academic experience to specific questions asked by AI agents. You choose which ones to answer.')}</p>
    <div class="protection">${expertBenefits.map(([title, body]) => `<article><h3>${text(title)}</h3><p>${text(body)}</p></article>`).join('')}</div>
    <div class="institutional-section-action">${expertLink('Join the expert network', true)}</div></div></div></section>
  <section class="beige" id="faq"><div class="container section-grid"><div class="section-heading"><h2>${text('Your questions, answered here.')}</h2></div><div class="faq-list">${questions.map(([question, answer]) => `<details><summary>${text(question)}<span class="faq-toggle" aria-hidden="true"></span></summary><p>${text(answer)}</p></details>`).join('')}</div></div></section>
  <section class="container institutional-closing"><h2>${text('AI knows a lot. Together, we know more.')}</h2><div class="institutional-actions">${connect()}${expertLink('Become an expert')}</div></section></main>
  <footer class="container institutional-footer"><div class="institutional-footer-brand"><a class="brand brand-lockup" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}><img src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120" loading="lazy"></a><p class="micro" lang="en">Connecting human expertise and artificial intelligence.</p></div><nav ${copyAttribute('aria-label', 'Footer navigation', language)}><a href="#how-it-works">${text('How it works')}</a>${expertLink('For experts')}<a data-language-link href="/experts/privacy?lang=${language}">${text('Privacy')}</a><a data-language-link href="/terms?lang=${language}">${text('Terms of use')}</a><a href="mailto:${escapeCopy(config.supportEmail)}">${escapeCopy(config.supportEmail)}</a></nav></footer>
  </body></html>`;
}
