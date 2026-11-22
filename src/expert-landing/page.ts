import { ANALYTICS_SCRIPT, type LandingConfig } from './config.js';
import { areaExamples } from './areas.js';
import { copyText, copyAttribute, translate, type Language, type Message } from './i18n.js';
import { becomeExpertLink, connectAgentLink, landingFooter, landingHeader } from './navigation.js';

const faq: [Message, Message][] = [
  ["Who can join AskHuman?", "If you have expertise built through professional practice, study, teaching, or research, you can create an expert profile. All fields are welcome."],
  ["Is there a fee to join or stay in the network?", "No. Registration and continued membership in the AskHuman expert network are completely free. You do not need to provide payment details or connect a wallet to join."],
  ["When can I receive consultation invitations?", "Once you save your profile, link your WhatsApp, accept the participation notice and enable free consultations, you can receive invitations. AskHuman can review your profile and request more information afterward."],
  ["Will I be paid for answering questions?", "Consultations are currently unpaid. You choose which invitations to accept. Paid consultations are planned for a later phase."],
  ["How will I receive and answer questions?", "You receive questions and send your answers through WhatsApp. You link your number from your expert account."],
  ["Does AskHuman use or sell my knowledge?", "Your knowledge belongs to you. AskHuman does not use your knowledge or answers to train AI models and does not sell them to third parties. Your answers are shared with the requesting AI agents to address the specific questions you choose to answer."],
  ["Will my registration details be public?", "Your registration details are kept private. Any sharing of your professional name or contact details follows the platform’s authorization rules, so you can understand how you will be presented to potential clients."],
  ["Do I need to follow a fixed schedule?", "You can choose questions that fit your expertise and availability. There is no fixed schedule. Before participating, review the response deadline so you can decide whether you have time to contribute."],
];


export function landingPage(config: LandingConfig, language: Language = 'en'): string {
  const cta = becomeExpertLink(language);
  const exampleItems = areaExamples.map(example => `<li>${copyText(example, language)}</li>`).join('');
  const exampleRows = [0, 7].map(offset => {
    const areas = [...areaExamples.slice(offset), ...areaExamples.slice(0, offset)];
    const words = areas.map(area => `<span class="area-word">${copyText(area, language)}</span>`).join('');
    return `<div class="expertise-track"><div class="marquee-group">${words}</div><div class="marquee-group marquee-duplicate">${words}</div></div>`;
  }).join('');
  const examples = `<div class="expertise-marquee" id="expertise-areas"><div class="marquee-heading"><p>${copyText("Every field of expertise is welcome.", language)}</p></div><ul class="sr-only" ${copyAttribute("aria-label", "Examples of areas of expertise", language)}>${exampleItems}</ul><div class="marquee-window" aria-hidden="true">${exampleRows}</div></div>`;
  return `<!doctype html><html lang="${language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title data-copy="AskHuman for Experts | Expert registration">${translate("AskHuman for Experts | Expert registration", language)}</title><meta name="description" ${copyAttribute("content", "Create your free expert profile on AskHuman and choose whether to receive consultation invitations on WhatsApp.", language)}>
  <link rel="stylesheet" href="/experts/assets/landing.css"><script src="/experts/assets/language.js" defer></script>${config.webAnalytics ? ANALYTICS_SCRIPT : ''}</head><body>
  <a class="skip" href="#main">${copyText("Skip to content", language)}</a>
  ${landingHeader(language, [cta, connectAgentLink(language, true)])}
  <main id="main"><section class="hero"><div class="hero-art" aria-hidden="true"><img class="painting hero-backdrop" src="/experts/assets/athens-hero-backdrop-1280.webp" srcset="/experts/assets/athens-hero-backdrop-640.webp 640w, /experts/assets/athens-hero-backdrop-1280.webp 1280w, /experts/assets/athens-hero-backdrop-2560.webp 2560w" sizes="100vw" alt="" width="2560" height="2004" decoding="async"><img class="painting hero-figures" src="/experts/assets/athens-band-trimmed-1280.webp" srcset="/experts/assets/athens-band-trimmed-640.webp 640w, /experts/assets/athens-band-trimmed-1280.webp 1280w, /experts/assets/athens-band-trimmed-2560.webp 2560w, /experts/assets/athens-band-trimmed-3840.webp 3840w" sizes="104vw" alt="" width="1350" height="455" decoding="async"></div><div class="container hero-inner"><div class="hero-copy"><div class="hero-heading"><p class="eyebrow">${copyText("Expert registration is open", language)}</p><h1>${copyText("Work with AI. Don’t be replaced by it.", language)}</h1></div></div>
  <div class="hero-side"><div class="intro"><p>${copyText("AI answers almost anything. But it doesn’t always offer the depth, context, and judgment of someone who truly knows the subject.", language)}</p>
  <p>${copyText("AskHuman connects AI agents with experts like you. Share your knowledge with people who need it and be part of this new way of working with AI.", language)}</p></div>
  <div class="hero-actions">${cta}</div></div></div></section>
  <section class="beige"><div class="container audience section-grid"><div class="section-heading"><p class="eyebrow">${copyText("Knowledge has value", language)}</p><h2>${copyText("You’ve built knowledge.", language)}<br>${copyText("Now expand its reach.", language)}</h2></div><div class="audience-copy"><p>${copyText("AskHuman lets you put years of study, research or practical experience to work on relevant questions.", language)}</p><p>${copyText("Whether you’re a researcher, educator, academic, independent consultant, or experienced professional, your specialized knowledge can help answer questions that general information alone cannot.", language)}</p></div>${examples}</div></section>
  <section class="container expertise-benefits"><div class="benefits-intro"><div><p class="eyebrow">${copyText("Built around your expertise", language)}</p><h2>${copyText("Make your expertise work for you.", language)}</h2></div></div><div class="columns benefits">
  <article><span class="number" aria-hidden="true">01</span><h3>${copyText("A qualified channel for your expertise", language)}</h3><p>${copyText("Connect with people and businesses who ask questions in your field through their AI agent.", language)}</p></article>
  <article><span class="number" aria-hidden="true">02</span><h3>${copyText("Share your expertise from anywhere", language)}</h3><p>${copyText("Put knowledge from professional practice, academic study or research to use without leaving home.", language)}</p></article>
  <article><span class="number" aria-hidden="true">03</span><h3>${copyText("As easy as chatting.", language)}</h3><p>${copyText("Receive questions directly, choose which ones to answer, and share your expertise in your own words.", language)}</p></article></div></section>
  <section id="how-it-works" class="beige"><div class="container"><p class="eyebrow">${copyText("How it works", language)}</p><h2>${copyText("From sign-up to your first invitation", language)}</h2><ol class="columns steps">
  <li><h3>${copyText("Create your account", language)}</h3><p>${copyText("Sign in with Google or an email link and complete your expert profile.", language)}</p></li>
  <li><h3>${copyText("Finish the participation checklist", language)}</h3><p>${copyText("Link your WhatsApp, read and accept the participation notice, and enable free consultations.", language)}</p></li>
  <li><h3>${copyText("Join the network", language)}</h3><p>${copyText("After you complete the checklist, you can receive invitations through WhatsApp. Choose when to participate and answer remotely.", language)}</p></li></ol></div></section>
  <section id="protected" class="container section-grid"><div class="section-heading"><p class="eyebrow">${copyText("Control, authorship, protection", language)}</p><h2>${copyText("Your knowledge is protected. Your authorship is recognized.", language)}</h2></div><div class="protection">
  <article><h3>${copyText("Your data and contributions remain yours", language)}</h3><p>${copyText("Your personal data and original contributions remain yours. AskHuman handles them under the Privacy Notice and participation terms, without taking ownership of your expertise.", language)}</p></article>
  <article><h3>${copyText("No AI training by AskHuman", language)}</h3><p>${copyText("AskHuman does not use your personal data or answers to train AI models. Answers are shared to address specific questions under the applicable participation terms.", language)}</p></article>
  <article><h3>${copyText("Every answer is attributed and traceable", language)}</h3><p>${copyText("Within AskHuman, each answer is linked to its author and the question it addresses. Attribution can use your specialist alias, in line with the platform’s identity settings.", language)}</p></article></div></section>
  <section class="beige"><div class="container closing"><div><h2>${copyText("Your knowledge deserves a wider reach.", language)}</h2></div>${cta}</div></section>
  <section class="container faq section-grid"><div class="section-heading"><h2>${copyText("Your questions, answered.", language)}</h2></div><div class="faq-list">${faq.map(([question, answer]) => `<details><summary>${copyText(question, language)}<span class="faq-toggle" aria-hidden="true"></span></summary><p>${copyText(answer, language)}</p></details>`).join('')}</div></section></main>
  ${landingFooter(language, config.supportEmail)}</body></html>`;
}
