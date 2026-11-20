import type { LandingConfig } from './config.js';
import { copyAttribute, copyText, escapeCopy, translate, type Language, type Message } from './i18n.js';
import { connectAgentLink, landingHeader } from './navigation.js';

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
} as const;

const medallion = (icon: Icon): string => `<svg class="medallion" viewBox="0 0 48 48" width="56" height="56" aria-hidden="true" focusable="false"><circle class="medallion-ring" cx="24" cy="24" r="23"/><circle class="medallion-stipple" cx="24" cy="24" r="20"/><path d="${glyphs[icon]}"/></svg>`;

export function institutionalPage(config: LandingConfig, language: Language = 'en'): string {
  const text = (message: Message): string => copyText(message, language);
  const expertLink = (label: Message, button = true): string => `<a data-language-link href="/experts?lang=${language}"${button ? ' class="button button-secondary"' : ''}>${text(label)}</a>`;
  const becomeExpert = `<a class="button button-secondary" data-language-link href="/sign-in?next=/expert&amp;lang=${language}">${text('Become an expert')}</a>`;
  const connect = (): string => connectAgentLink(language);
  const heading = (eyebrow: Message, title: Message): string => `<div class="section-heading"><p class="eyebrow">${text(eyebrow)}</p><h2>${text(title)}</h2></div>`;
  const items = (entries: readonly (readonly [Icon, Message, Message])[]): string => entries.map(([icon, title, body]) => `<article>${medallion(icon)}<div><h3>${text(title)}</h3><p>${text(body)}</p></div></article>`).join('');
  const dots = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i></span>';
  const userTurn = (message: Message): string => `<div class="turn-user" data-step><p class="speaker">${text('You')}</p><p data-compose>${text(message)}</p></div>`;
  const agentTurn = (message: Message, field?: Message): string => `<div class="turn-agent" data-step data-typing="630">${dots}<p class="speaker">${text('Your agent')}</p><p>${text(message)}</p>${field ? `<p class="consulting"><span class="pulse" aria-hidden="true"></span>${text(field)}</p>` : ''}</div>`;
  const steps: [Icon, Message, Message][] = [
    ['connect', 'Connect your agent', 'Add AskHuman to your AI app via MCP so your agent can request consultations with participating specialists.'],
    ['ask', 'Ask naturally', 'Talk to your agent as usual. When a question calls for specialized knowledge, your agent can find a participating specialist and help you prepare the question and the context to share.'],
    ['receive', 'Receive it in your conversation', 'The expert responds and your agent incorporates the contribution into its analysis. Ask follow-up questions and deepen your investigation without switching apps.'],
  ];
  const areas: [Icon, Message][] = [
    ['business', 'Business and strategy'], ['technology', 'Technology and engineering'], ['research', 'Research and academia'],
    ['law', 'Finance and law'], ['health', 'Health and well-being'],
  ];
  const trust: [Icon, Message, Message][] = [
    ['reviewed', 'Profile review', 'Specialists can receive invitations after completing the participation checklist. AskHuman can review profiles and request more information afterward.'],
    ['privacy', 'Privacy comes first', 'You choose which question and context to share with the specialist.'],
    ['authorship', 'Authorship preserved', 'Each answer stays linked to its author, respecting the expert’s identification choices.'],
    ['payments', 'Free consultations', 'Consultations are free during the pilot. Paid consultations and Solana settlement are planned for a later phase.'],
  ];
  const expertBenefits: Entry[] = [
    ['Build your reputation and visibility', 'Your answers can demonstrate your expertise and create new professional connections.'],
    ['Share your knowledge', 'Specialists participate voluntarily during the free pilot.'],
    ['Participate on your terms', 'Choose which invitations to accept and answer through WhatsApp.'],
  ];
  const questions: Entry[] = [
    ['Which AI apps can I connect?', 'You can connect apps that support remote MCP. Sign in for instructions for your client.'],
    ['Do I need to talk directly to the expert?', 'No. Your agent conducts the consultation and presents the answer in your conversation.'],
    ['Do consultations cost anything?', 'Consultations in the pilot are free.'],
    ['Can I trust the answers?', 'Consider the answer in context and verify important information before acting on it.'],
  ];
  const heroTitle = 'Is AI always right?';
  const heroIntro = 'Today, we can ask AI practically anything and get a convincing answer. The problem is that even a wrong answer can sound right.';
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title data-copy="${escapeCopy(heroTitle)}">${escapeCopy(translate(heroTitle, language))}</title>
  <meta name="description" ${copyAttribute('content', heroIntro, language)}>
  <link rel="stylesheet" href="/experts/assets/landing.css"><link rel="stylesheet" href="/experts/assets/institutional.css"><script src="/experts/assets/language.js" defer></script><script src="/experts/assets/institutional.js" defer></script></head>
  <body class="institutional"><a class="skip" href="#main">${text('Skip to content')}</a>
  ${landingHeader(language, [connect(), becomeExpert])}
  <main id="main"><section class="hero" aria-labelledby="hero-title">
    <div class="hero-art" aria-hidden="true"><img class="painting hero-backdrop" src="/experts/assets/athens-hero-backdrop-1280.webp" srcset="/experts/assets/athens-hero-backdrop-640.webp 640w, /experts/assets/athens-hero-backdrop-1280.webp 1280w, /experts/assets/athens-hero-backdrop-2560.webp 2560w" sizes="100vw" alt="" width="2560" height="2004" decoding="async"><img class="painting hero-figures" src="/experts/assets/athens-band-trimmed-1280.webp" srcset="/experts/assets/athens-band-trimmed-640.webp 640w, /experts/assets/athens-band-trimmed-1280.webp 1280w, /experts/assets/athens-band-trimmed-2560.webp 2560w, /experts/assets/athens-band-trimmed-3840.webp 3840w" sizes="104vw" alt="" width="1350" height="455" decoding="async"></div>
    <div class="container hero-inner"><div class="hero-copy"><h1 class="hero-heading" id="hero-title">${text(heroTitle)}</h1>
    <div class="intro"><p>${text(heroIntro)}</p>
    <p>${text('With ')}<strong>AskHuman</strong>${text(', your AI agent can consult human experts to clarify questions, challenge conclusions, and hear from people who truly know the subject.')}</p></div></div>
    <div class="hero-side"><figure class="conversation">
      <div class="conversation-bar"><img src="/experts/assets/askhuman-monogram.svg" alt="" width="20" height="20"><span>AskHuman</span></div>
      <div class="conversation-window" role="region" tabindex="0" ${copyAttribute('aria-label', 'Example conversation', language)}><div class="conversation-thread">
        ${userTurn('My online store gets plenty of visits, but few shoppers complete a purchase. What should I try first?')}
        ${agentTurn('Two options: offer a discount or make shipping free.')}
        ${userTurn('I’m not sure which would help.')}
        ${agentTurn('I’d start with free shipping. I’ll ask a specialist to check: would removing the shipping fee help more than a discount?', 'Consulting an expert · E-commerce')}
        <blockquote class="expert-answer" data-step data-typing="1260">${dots}<p class="speaker">${text('Marina · E-commerce specialist')}</p><p>${text('Free shipping would come too late. Your report shows most shoppers leave at the required sign-up step. Let them buy as guests.')}</p></blockquote>
        ${agentTurn('Marina was right. A discount lowers the price, and free shipping lowers the delivery cost. Guest checkout removes the step where most shoppers leave.')}
      </div></div>
      <div class="composer" aria-hidden="true"><span class="composer-text"></span><span class="composer-send">↑</span></div>
    </figure>
    <div class="hero-actions institutional-actions">${connect()}${expertLink('Join as an expert')}</div></div></div>
  </section>
  <section class="beige" id="how-it-works"><div class="container">${heading('As simple as asking a question', 'Your AI asks. An expert answers. You go further.')}<ol class="flow">
    ${steps.map(([icon, title, body], index) => `<li>${medallion(icon)}<div><p class="number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</p><h3>${text(title)}</h3><p>${text(body)}</p></div></li>`).join('')}</ol>
    <div class="mcp-connect" id="mcp-access"><div class="mcp-connect-intro"><p class="eyebrow">${text('MCP access')}</p><h3>${text('Connect your agent')}</h3><p>${text('Sign in to get your connection address and connect AskHuman to Claude, ChatGPT, Claude Code, Codex or any MCP-compatible agent.')}</p></div><div class="mcp-connect-action">${connect()}</div></div></div></section>
  <section class="container" id="applications">${heading('Knowledge for different challenges', 'Every field has someone who knows more.')}<ul class="areas">${areas.map(([icon, name]) => `<li>${medallion(icon)}<h3>${text(name)}</h3></li>`).join('')}</ul>
    <p class="micro">${text('Expert perspectives do not replace professional care when it is needed.')}</p></section>
  <section class="beige" id="trust"><div class="container section-grid">${heading('Knowledge with responsibility', 'Trust matters as much as the answer.')}<div class="trust">${items(trust)}</div></div></section>
  <section class="institutional-experts" id="for-experts"><div class="container section-grid"><div class="institutional-scholar-column">${heading('Human knowledge has value', 'You spent years learning. Now your knowledge finds those who need it.')}
    <div class="jerome-scene" aria-hidden="true"><img class="painting jerome-room" src="/experts/assets/jerome-study-room-800.webp" srcset="/experts/assets/jerome-study-room-800.webp 800w, /experts/assets/jerome-study-room-1600.webp 1600w" sizes="(max-width: 940px) 520px, 850px" alt="" width="1600" height="2092" loading="lazy" decoding="async"><img class="painting jerome-painting" src="/experts/assets/jerome-study-corrected-800.webp" srcset="/experts/assets/jerome-study-corrected-400.webp 400w, /experts/assets/jerome-study-corrected-800.webp 800w, /experts/assets/jerome-study-corrected-1200.webp 1200w" sizes="(max-width: 940px) 220px, 360px" alt="" width="1214" height="1295" loading="lazy" decoding="async"></div></div>
    <div class="institutional-prose"><p class="intro">${text('AskHuman connects your professional or academic experience to specific questions asked by AI agents. You choose which ones to answer.')}</p>
    <div class="protection">${expertBenefits.map(([title, body]) => `<article><h3>${text(title)}</h3><p>${text(body)}</p></article>`).join('')}</div>
    <div class="institutional-section-action">${expertLink('Join the expert network')}</div></div></div></section>
  <section class="beige" id="faq"><div class="container section-grid"><div class="section-heading"><h2>${text('Your questions, answered here.')}</h2></div><div class="faq-list">${questions.map(([question, answer]) => `<details><summary>${text(question)}<span class="faq-toggle" aria-hidden="true"></span></summary><p>${text(answer)}</p></details>`).join('')}</div></div></section>
  <section class="container institutional-closing"><h2>${text('AI knows a lot. Together, we know more.')}</h2><div class="institutional-actions">${connect()}${becomeExpert}</div></section></main>
  <footer class="container institutional-footer"><div class="institutional-footer-brand"><a class="brand brand-lockup" data-language-link href="/?lang=${language}" ${copyAttribute('aria-label', 'AskHuman home', language)}><img src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120" loading="lazy"></a><p class="micro" lang="en">Connecting human expertise and artificial intelligence.</p></div><nav ${copyAttribute('aria-label', 'Footer navigation', language)}><a href="#how-it-works">${text('How it works')}</a>${expertLink('For experts', false)}<a data-language-link href="/experts/privacy?lang=${language}">${text('Privacy')}</a><a data-language-link href="/terms?lang=${language}">${text('Terms of use')}</a><a href="mailto:${escapeCopy(config.supportEmail)}">${escapeCopy(config.supportEmail)}</a></nav></footer>
  </body></html>`;
}
