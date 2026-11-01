import type { LandingConfig } from './config.js';
import { copyAttribute, copyText, escapeCopy, languagePicker, translate, type Language, type Message } from './i18n.js';

const repository = 'https://github.com/IagoPrandi/asklayer/blob/main/README.md';
type Entry = readonly [Message, Message];

export function institutionalPage(config: LandingConfig, language: Language = 'en'): string {
  const text = (message: Message): string => copyText(message, language);
  const expertLink = (label: Message, button = false): string => `<a data-language-link href="/experts?lang=${language}"${button ? ' class="button institutional-secondary"' : ''}>${text(label)}<span aria-hidden="true">↗</span></a>`;
  const connect = (label: Message = 'Connect your agent', href = '#connect'): string => `<a class="button" href="${href}">${text(label)}<span aria-hidden="true">↗</span></a>`;
  const heading = (number: string, eyebrow: Message, title: Message): string => `<div class="section-heading"><p class="eyebrow"><span class="section-index" aria-hidden="true">${number}</span>${text(eyebrow)}</p><h2>${text(title)}</h2></div>`;
  const entries = (items: readonly Entry[], numbered = false): string => items.map(([title, body], index) => `<article>${numbered ? `<span class="number" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>` : ''}<h3>${text(title)}</h3><p>${text(body)}</p></article>`).join('');
  const brand = `<img class="brand-monogram" src="/experts/assets/askhuman-monogram.svg" alt="" width="27" height="27"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30">`;
  const benefits: Entry[] = [
    ['Knowledge beyond data', 'Access the practical, academic, and professional experience of people who know their fields in depth.'],
    ['Experts for every context', 'Find professionals across specialties, with profiles and skills relevant to the questions you need to resolve.'],
    ['More complete analysis', 'Combine the analytical capacity of artificial intelligence with human judgment. Explore questions, compare perspectives, and identify areas worth investigating.'],
    ['All in one conversation', 'Your agent organizes consultations, follows responses, and preserves the context of your investigation. Human experience reaches you without another communication tool.'],
  ];
  const applications: Entry[] = [
    ['Business and strategy', 'Consult professionals experienced in markets, management, operations, and business decisions.'],
    ['Technology and engineering', 'Explore technical challenges with developers, engineers, and specialists who tackle real problems in their work.'],
    ['Research and academia', 'Access perspectives from researchers, educators, and professionals with deep knowledge across disciplines.'],
    ['Finance and law', 'Enrich your analysis with experience from professionals who understand the particularities of their fields.'],
    ['Health and well-being', 'Gain specialized perspectives and contextual information to better understand a question and consider next steps, without replacing professional care when needed.'],
  ];
  const expertBenefits: Entry[] = [
    ['Earn from what you know', 'Get paid for specialized consultations, with payment terms defined before each participation.'],
    ['Turn knowledge into opportunities', 'Share answers for free to demonstrate your skills, increase your professional visibility, and build new business connections.'],
    ['Participate on your terms', 'Answer remotely, at your own pace, through familiar communication channels. You choose when to participate and how to present your professional identity.'],
  ];
  const trust: Entry[] = [
    ['Reviewed experts', 'Network professionals undergo profile reviews and information validation, helping agents find people with relevant knowledge.'],
    ['Privacy comes first', 'Consultations share only the context needed for the question. Personal information is protected through minimization and disclosure controls.'],
    ['Authorship preserved', 'Each contribution stays linked to its author and the corresponding question, respecting the expert’s identity choices.'],
    ['Transparent payments', 'Paid consultations use verifiable payments on Solana, with funds protected by smart contracts and release and refund terms defined in advance.'],
    ['Evaluated answers', 'Contributions undergo checks for relevance to the question. Evaluation helps identify responses that do not meet the request, without guaranteeing their truth.'],
  ];
  const questions: Entry[] = [
    ['What is AskHuman?', 'AskHuman is a platform that connects artificial intelligence agents to human experts. It enables agents to find professionals, send questions, and incorporate their answers into users’ conversations and analysis.'],
    ['Do I need to talk directly to the expert?', 'No. Your agent conducts the consultation, organizes the context, and presents the expert’s contribution. You can explore the subject through follow-up questions without changing environments.'],
    ['How are experts selected?', 'The agent reviews available professional profiles and identifies experts relevant to the subject and context of the question. Selection considers authorized professional information and availability for consultations.'],
    ['Are all consultations paid?', 'No. Experts can offer free or paid answers. For paid consultations, the price and terms are presented before authorization.'],
    ['Can I trust the answers?', 'Answers are contributions from human professionals, attributed and linked to the questions they address. The platform uses evaluation and traceability mechanisms, but no answer is an absolute guarantee of correctness. Relevant information should be considered in context and verified when necessary.'],
    ['Who can become an expert?', 'Professionals, researchers, educators, and people with deep knowledge gained through practice, study, or research. Joining the network involves profile review and validation, regardless of specialty.'],
  ];
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title data-copy="Wisdom, a prompt away.">${escapeCopy(translate('Wisdom, a prompt away.', language))}</title>
  <meta name="description" ${copyAttribute('content', 'Artificial intelligence has access to a wealth of information. With AskHuman, it also has access to people who truly understand the subject.', language)}>
  <link rel="stylesheet" href="/experts/assets/landing.css"><link rel="stylesheet" href="/experts/assets/institutional.css"><script src="/experts/assets/language.js" defer></script></head>
  <body class="institutional"><a class="skip" href="#main">${text('Skip to content')}</a>
  <header class="container institutional-header"><a class="brand" href="/" ${copyAttribute('aria-label', 'AskHuman home', language)}>${brand}</a>
    <nav ${copyAttribute('aria-label', 'Main navigation', language)}><a href="#how-it-works">${text('How it works')}</a><a href="#applications">${text('Who it is for')}</a><a href="#for-experts">${text('For experts')}</a><a href="#faq">${text('Frequently asked questions')}</a></nav>
    <div class="header-actions">${connect()}${languagePicker(language)}</div>
  </header>
  <main id="main"><section class="hero" aria-labelledby="hero-title">
    <div class="hero-art" aria-hidden="true"><img class="painting hero-backdrop" src="/experts/assets/athens-hero-backdrop-1280.webp" srcset="/experts/assets/athens-hero-backdrop-640.webp 640w, /experts/assets/athens-hero-backdrop-1280.webp 1280w, /experts/assets/athens-hero-backdrop-2560.webp 2560w" sizes="100vw" alt="" width="2560" height="2004" decoding="async"><img class="painting hero-figures" src="/experts/assets/athens-band-trimmed-1280.webp" srcset="/experts/assets/athens-band-trimmed-640.webp 640w, /experts/assets/athens-band-trimmed-1280.webp 1280w, /experts/assets/athens-band-trimmed-2560.webp 2560w, /experts/assets/athens-band-trimmed-3840.webp 3840w" sizes="104vw" alt="" width="1350" height="455" decoding="async"></div>
    <div class="container hero-inner"><div class="hero-copy"><div class="hero-heading"><p class="eyebrow">${text('Artificial intelligence, human knowledge.')}</p><h1 id="hero-title">${text('Wisdom, a prompt away.')}</h1></div>
    <div class="hero-actions institutional-actions">${connect()}${expertLink('Join as an expert')}</div><p class="micro hero-note">${text('Human knowledge is now part of your AI.')}</p></div>
    <div class="hero-side"><p class="intro">${text('Artificial intelligence has access to a wealth of information. With AskHuman, it also has access to people who truly understand the subject.')}</p><p>${text('We connect your AI agents to professionals, researchers, and specialists with knowledge built over years of study and experience. All within your conversation, without having to find a professional yourself.')}</p></div></div>
  </section>
  <section class="beige" id="manifesto"><div class="container section-grid institutional-manifesto">${heading('01', 'The value of human experience', 'Some knowledge cannot fit inside a model.')}<div class="institutional-prose">
    <p>${text('Artificial intelligence is changing how we find information, analyze problems, and make decisions. But not all knowledge is documented, and not every question can be answered with what has already been written.')}</p>
    <p class="intro">${text('There is knowledge built through practice. Perspectives developed over a career. Judgments that depend on context, lived experience, and specialization.')}</p>
    <p><strong>${text('AskHuman brings these two forms of intelligence together.')}</strong></p><p>${text('We create a direct connection between AI agents and people who have dedicated their lives to learning, studying, and understanding different fields.')}</p>
    <p>${text('Because the best answer does not always come from a machine. Sometimes, it comes from someone who knows.')}</p></div></div></section>
  <section class="container" id="how-it-works">${heading('02', 'As simple as asking a question', 'Your AI asks. An expert answers. You go further.')}<ol class="columns steps">
    <li><h3>${text('Ask naturally')}</h3><p>${text('Talk to your AI agent as usual. When a question calls for specialized knowledge, the agent finds professionals with relevant experience.')}</p></li>
    <li><h3>${text('Access experience that matters')}</h3><p>${text('The agent prepares a question with the right context and sends it to the expert. You review the consultation terms and authorize any costs, staying in control of what is shared.')}</p></li>
    <li><h3>${text('Bring knowledge into your conversation')}</h3><p>${text('The expert responds, and your agent incorporates the human contribution into its analysis. Ask follow-up questions, deepen your investigation, and draw conclusions informed by different perspectives.')}</p></li></ol>
    <p class="institutional-footnote">${text('No switching apps. No interrupting your conversation to find an expert.')}</p>
  </section>
  <section class="beige" id="benefits"><div class="container">${heading('03', 'A new dimension for artificial intelligence', 'More knowledge. Better questions. New perspectives.')}<div class="institutional-benefits">${entries(benefits, true)}</div></div></section>
  <section class="container section-grid" id="applications"><div>${heading('04', 'Knowledge for different challenges', 'Every field has someone who knows more.')}<p>${text('From everyday decisions to complex problems, AskHuman expands what your AI agents can investigate.')}</p></div><div class="institutional-rows">${entries(applications, true)}</div></section>
  <section class="beige" id="for-experts"><div class="container"><div class="section-grid">${heading('05', 'Human knowledge has value', 'You spent years learning. Now your knowledge finds those who need it.')}<div class="institutional-prose"><p class="intro">${text('AskHuman connects your professional or academic experience to specific questions asked by AI agents.')}</p><p>${text('Receive consultations related to your specialty, choose which to answer, and expand the reach of your knowledge.')}</p></div></div>
    <div class="columns institutional-expert-benefits">${entries(expertBenefits)}</div><div class="institutional-section-action">${expertLink('Join the expert network', true)}<p class="micro">${text('Registration and network membership are free.')}</p></div></div></section>
  <section class="container section-grid" id="trust">${heading('06', 'Knowledge with responsibility', 'Trust matters as much as the answer.')}<div class="protection">${entries(trust)}</div></section>
  <section class="beige institutional-developers" id="developers"><div class="container" id="connect" tabindex="-1"><div class="section-grid"><div class="institutional-scholar-column">${heading('07', 'Human knowledge as infrastructure', 'Give your agents the ability to consult people.')}
    <div class="jerome-scene" aria-hidden="true"><img class="painting jerome-room" src="/experts/assets/jerome-study-room-800.webp" srcset="/experts/assets/jerome-study-room-800.webp 800w, /experts/assets/jerome-study-room-1600.webp 1600w" sizes="(max-width: 940px) 520px, 850px" alt="" width="1600" height="2092" loading="lazy" decoding="async"><img class="painting jerome-painting" src="/experts/assets/jerome-study-corrected-800.webp" srcset="/experts/assets/jerome-study-corrected-400.webp 400w, /experts/assets/jerome-study-corrected-800.webp 800w, /experts/assets/jerome-study-corrected-1200.webp 1200w" sizes="(max-width: 940px) 220px, 360px" alt="" width="1214" height="1295" loading="lazy" decoding="async"></div></div>
    <div class="institutional-prose"><p class="intro">${text('Your agents already access tools, documents, databases, and external services.')}</p><p>${text('With AskHuman, they also access a network of professionals who can contribute specialized knowledge.')}</p><p>${text('Through the Model Context Protocol (MCP), integrate human consultations into your agents’ workflows, including expert selection, response tracking, and programmable payments.')}</p><p><strong>${text('One integration. Different specialties. Human knowledge on demand.')}</strong></p>${connect('Integrate AskHuman', `${repository}#mcp-tools`)}
    </div></div></div></section>
  <section class="container section-grid" id="faq">${heading('08', 'A few questions worth asking', 'Your questions, answered here.')}<div class="faq-list">${questions.map(([question, answer]) => `<details><summary>${text(question)}<span class="faq-toggle" aria-hidden="true"></span></summary><p>${text(answer)}</p></details>`).join('')}</div></section>
  <section class="beige"><div class="container institutional-closing">${heading('09', 'The future of knowledge is collaborative.', 'AI knows a lot. Together, we know more.')}<p class="intro">${text('Human knowledge does not have to be separate from artificial intelligence.')}<br>${text('With AskHuman, it is a question away.')}</p><div class="institutional-actions">${connect()}${expertLink('Become an expert')}</div></div></section></main>
  <footer class="container institutional-footer"><div class="institutional-footer-brand"><a class="brand brand-lockup" href="/" ${copyAttribute('aria-label', 'AskHuman home', language)}><img src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120" loading="lazy"></a><p class="micro" lang="en">Connecting human expertise and artificial intelligence.</p></div><nav ${copyAttribute('aria-label', 'Footer navigation', language)}><a href="#how-it-works">${text('How it works')}</a>${expertLink('For experts')}<a href="#developers">${text('For developers')}</a><a data-language-link href="/experts/privacy?lang=${language}">${text('Privacy')}</a><span class="institutional-footer-label">${text('Terms of use')}</span><a href="mailto:${escapeCopy(config.supportEmail)}">${text('Contact')}</a></nav></footer>
  </body></html>`;
}
