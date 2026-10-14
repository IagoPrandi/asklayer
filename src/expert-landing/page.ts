import { LAUNCH_LABEL, type LandingConfig } from './config.js';
import { areaExamples } from './areas.js';

const escape = (value: string): string => value.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
const cta = '<a class="button" href="#expert-waitlist">Pre-register as an expert <span aria-hidden="true">↗</span></a>';
const faq = [
  ['Who is this for?', 'Professionals, researchers, educators, and academics with knowledge gained through practice, study, or research who want to expand their earning and business opportunities. All fields of expertise are welcome. Choose an area from the form or select Other to tell us about yours. Every application is reviewed and validated.'],
  ['Does pre-registration cost anything?', 'No. Pre-registration is free and does not require payment details or a wallet. Consultation terms are presented before you accept an opportunity.'],
  ['When does AskHuman launch?', `AskHuman launches on ${LAUNCH_LABEL}. Pre-register now so your application can be evaluated and validated before participation.`],
  ['Are all applications reviewed?', 'Yes. Every application is evaluated and validated. We review your professional or academic background, expertise, and relevance to your chosen specialty. We may request additional information. Pre-registration does not mean automatic approval.'],
  ['Does approval guarantee paid consultations?', 'Approval allows you to participate after onboarding. Opportunities depend on relevant demand in your specialty; earnings depend on the paid consultations you complete.'],
  ['How will I answer questions?', 'You receive consultation messages and send your answers through Telegram. You do not need to connect Telegram to pre-register.'],
  ['Will my answers be used to train AI?', 'AskHuman does not use your answers to train AI models. Answers may be delivered to external AI agents to address specific questions; their handling of received content is subject to the applicable terms and cannot be fully controlled by AskHuman.'],
  ['Will my name and contact details be public?', 'Your pre-registration details stay private. Specialist attribution uses an alias by default. Disclosure of your name or contact follows the platform’s authorization rules.'],
  ['Do I need to commit to a fixed schedule?', 'You choose opportunities that fit your availability. Each consultation has its own terms and response deadline, which you review before participating.'],
];

function field(name: string, label: string, control: string, extra = ''): string {
  return `<div class="field" ${extra}><label for="${name}">${label}</label>${control}<p class="field-error" id="${name}-error" hidden></p></div>`;
}
function input(name: string, attributes: string): string {
  return `<input id="${name}" name="${name}" aria-describedby="${name}-error" ${attributes}>`;
}
function select(name: string, options: [string, string][], hintId = ''): string {
  return `<select id="${name}" name="${name}" required aria-describedby="${name}-error${hintId ? ` ${hintId}` : ''}"><option value="">Select an option</option>${options.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}</select>`;
}

export function landingPage(config: LandingConfig): string {
  const policy = `<a href="${escape(config.privacyUrl)}" target="_blank" rel="noopener noreferrer">Privacy Notice</a>`;
  const exampleItems = areaExamples.map(example => `<li>${escape(example)}</li>`).join('');
  const exampleRows = [0, 7].map(offset => {
    const areas = [...areaExamples.slice(offset), ...areaExamples.slice(0, offset)];
    const words = areas.map(area => `<span class="area-word">${escape(area)}</span>`).join('');
    return `<div class="expertise-track"><div class="marquee-group">${words}</div><div class="marquee-group marquee-duplicate">${words}</div></div>`;
  }).join('');
  const examples = `<div class="expertise-marquee" id="expertise-areas"><div class="marquee-heading"><p>Every field of expertise is welcome.</p></div><ul class="sr-only" aria-label="Examples of areas of expertise">${exampleItems}</ul><div class="marquee-window" aria-hidden="true">${exampleRows}</div></div>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AskHuman for Experts | Pre-register</title><meta name="description" content="Get paid for your expertise from home. Pre-register for AskHuman's ${LAUNCH_LABEL} launch. Every application is reviewed and validated.">
  <link rel="stylesheet" href="/experts/assets/landing.css"><script src="/experts/assets/landing.js" defer></script></head><body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="container"><a class="brand" href="/experts" aria-label="AskHuman home"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30"></a><nav aria-label="Main navigation"><a href="#how-it-works">How it works</a><a href="#protected">Your expertise, protected</a>${cta}</nav></header>
  <main id="main"><section class="hero container"><div class="hero-copy"><div class="hero-heading"><p class="eyebrow">For professionals, researchers, and academics</p><h1>Turn years of study and experience into new earning opportunities.</h1></div></div>
  <div class="hero-side"><p class="intro">AskHuman connects your expertise with focused questions from businesses and their AI agents. Share what you know, earn from home, and access a qualified channel for opportunities in your field.</p>
  <div class="hero-actions"><p class="launch">Launching ${LAUNCH_LABEL}</p>${cta}<p class="micro">Free pre-registration. No payment or wallet required.<br>Every application is reviewed and validated.</p></div></div></section>
  <section class="beige"><div class="container audience section-grid"><div class="section-heading"><p class="eyebrow">Knowledge has value</p><h2>You’ve built the knowledge.<br>Now expand its reach.</h2></div><div class="audience-copy"><p>If you’ve spent years studying a subject, conducting research, or solving real problems in your field and want to turn that knowledge into new income and business opportunities, AskHuman is for you.</p><p>Whether you’re a researcher, educator, academic, independent consultant, or experienced professional, your specialized knowledge can help answer questions that general information alone cannot.</p></div>${examples}</div></section>
  <section class="container"><p class="eyebrow">Built around your expertise</p><h2>Make your expertise work for you.</h2><div class="columns benefits">
  <article><span class="number" aria-hidden="true">01</span><h3>A qualified channel for your expertise</h3><p>Reach businesses with specific questions in your field. Turn relevant demand into paid consultations and new business opportunities.</p></article>
  <article><span class="number" aria-hidden="true">02</span><h3>Earn without leaving home</h3><p>Get paid for sharing knowledge gained through professional practice, academic study, or research, without leaving home.</p></article>
  <article><span class="number" aria-hidden="true">03</span><h3>Less setup. More practical contribution.</h3><p>Answer focused questions without creating a course or traveling to meetings. Choose opportunities that fit your expertise and availability.</p></article></div></section>
  <section id="how-it-works" class="beige"><div class="container"><p class="eyebrow">How it works</p><h2>From expertise to opportunity, in three steps.</h2><ol class="columns steps">
  <li><h3>Pre-register</h3><p>Tell us about your expertise and your professional or academic background. Pre-registration is free.</p></li>
  <li><h3>Complete our review</h3><p>Every application is evaluated and validated. We review your professional or academic background and its relevance to your chosen specialty, and contact you if more information is needed.</p></li>
  <li><h3>Start at launch</h3><p>Once approved and onboarded, access relevant consultation opportunities from ${LAUNCH_LABEL}. Review the terms, choose when to participate, and answer remotely.</p></li></ol></div></section>
  <section id="protected" class="container section-grid"><div class="section-heading"><p class="eyebrow">Control, credit, confidence</p><h2>Your expertise, protected and credited.</h2></div><div class="protection">
  <article><h3>Your data and contributions remain yours</h3><p>Your personal data and original contributions remain yours. AskHuman handles them under the Privacy Notice and participation terms, without taking ownership of your expertise.</p></article>
  <article><h3>No AI training by AskHuman</h3><p>AskHuman does not use your personal data or answers to train AI models. Answers are shared to address specific questions under the applicable participation terms.</p></article>
  <article><h3>Every answer is attributed and traceable</h3><p>Within AskHuman, each answer is linked to its author and the question it addresses. Attribution can use your specialist alias, in line with the platform’s identity settings.</p></article></div></section>
  <section class="beige" id="expert-waitlist"><div class="container registration"><div><p class="eyebrow">A wider reach starts here</p><h2 id="form-title" tabindex="-1">Bring your expertise to AskHuman.</h2><p>Pre-register for the ${LAUNCH_LABEL} launch and tell us where your expertise can make a difference. Every application is evaluated and validated before approval.</p><p class="micro">No payment. No wallet.<br>Your knowledge and expertise.</p></div>
  <div><form id="registration" novalidate>
  ${field('fullName','Full name',input('fullName','required minlength="2" maxlength="120" autocomplete="name"'))}
  ${field('email','Email address',input('email','type="email" required maxlength="254" autocomplete="email"'))}
  ${field('phone','Phone number (optional)', '<input id="phone" name="phone" type="tel" maxlength="40" autocomplete="tel" aria-describedby="phone-hint phone-error"><p id="phone-hint" class="micro">Optional. Helps with future verification and updates.</p>')}
  <div class="field"><label for="specialty-search">Area of expertise</label><div id="area-picker" class="area-picker"><input id="specialty-search" type="text" role="combobox" aria-autocomplete="list" aria-haspopup="listbox" aria-expanded="false" aria-controls="area-options" aria-describedby="specialty-error" placeholder="Search or select an area" autocomplete="off" maxlength="120" required><input type="hidden" id="specialty" name="specialty"><ul id="area-options" role="listbox" aria-label="Areas of expertise" hidden></ul></div><p class="field-error" id="specialty-error" hidden></p></div>
  ${field('otherSpecialty','Your area of expertise',input('otherSpecialty','minlength="2" maxlength="120" disabled'), 'id="other-field" hidden')}
  ${field('experience','Years of experience in your field',select('experience', [['under_5','Less than 5 years'],['5_10','5–10 years'],['11_20','11–20 years'],['over_20','More than 20 years']], 'experience-hint') + '<p id="experience-hint" class="micro">Study, research and practice. Count each year once.</p>')}
  ${field('linkedin','LinkedIn profile (optional)',input('linkedin','type="url" maxlength="500" autocomplete="url" placeholder="https://www.linkedin.com/in/your-profile"'))}
  <div class="honeypot" aria-hidden="true"><label for="website">Leave this field empty</label><input id="website" name="website" tabindex="-1" autocomplete="off"></div>
  <div class="field"><label class="consent" for="consent"><input type="checkbox" name="consent" id="consent" required aria-describedby="consent-error"><span>I agree to the ${policy} and to be contacted about my AskHuman pre-registration.</span></label><p class="field-error" id="consent-error" hidden></p></div>
  <button class="button" type="submit">Pre-register as an expert <span aria-hidden="true">↗</span></button><p class="micro">Free pre-registration. No commitment to accept consultations.</p>
  <noscript><p>Enable JavaScript to submit your pre-registration securely.</p></noscript></form><div id="status" role="status" aria-live="polite" aria-atomic="true" tabindex="-1" data-launch="${LAUNCH_LABEL}"></div></div></div></section>
  <section class="container faq section-grid"><div class="section-heading"><p class="eyebrow">A few things to know</p><h2>Your questions, answered.</h2></div><div class="faq-list">${faq.map(([question, answer]) => `<details><summary>${question}<span class="faq-toggle" aria-hidden="true"></span></summary><p>${answer}</p></details>`).join('')}</div></section>
  <section class="beige"><div class="container closing"><div><h2>Your knowledge deserves a wider reach.</h2><p class="launch">Launching ${LAUNCH_LABEL}</p></div>${cta}</div></section></main>
  <footer class="container"><a class="brand brand-lockup" href="/experts" aria-label="AskHuman home"><img src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120" loading="lazy"></a><div>${policy}<a href="mailto:${escape(config.supportEmail)}">${escape(config.supportEmail)}</a></div></footer></body></html>`;
}
