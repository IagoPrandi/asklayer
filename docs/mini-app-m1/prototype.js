/* Local M1 design review only. No network requests, Telegram data, or wallet APIs. */
'use strict';
const content = document.querySelector('#content');
const screenControl = document.querySelector('#screen');
const scenarioControl = document.querySelector('#scenario');
const navigation = document.querySelector('#navigation');
const feedback = document.querySelector('#feedback');
const registration = ['goal', 'type', 'details', 'background', 'expertise', 'payout', 'review'];
const areas = [['b2b_saas', 'B2B SaaS'], ['retail_operations', 'Retail Operations'], ['logistics', 'Logistics'], ['other', 'Other']];
const draft = {};
// Explicit fictional account for screen review before any draft has been entered.
const sampleProfile = { name: 'Alex Morgan', company: 'Northstar Studio', professional: 'Product strategy', responseArea: 'B2B SaaS' };
let screen = 'goal';
let scenario = 'default';
let historyFilter = 'all';
const sampleAnswers = [
  { id: 'lead', question: 'How do you qualify an enterprise lead?', answer: 'Start with the business problem, then confirm urgency, decision ownership, and a measurable success criterion. A large company alone is not a qualified opportunity.', mode: 'free', status: 'Free answer', date: 'Oct 5, 2026, 17:00 UTC', kind: 'Follow-up', delivered: true },
  { id: 'fit', question: 'What signals suggest product-market fit?', answer: 'Look for consistent retention, repeat usage, and customers who can describe a specific value they would miss. Compare these signals across customer cohorts before expanding acquisition.', mode: 'paid', status: 'Settlement pending', date: 'Oct 5, 2026, 16:00 UTC', kind: 'Initial question', delivered: false },
];
let selectedAnswer = sampleAnswers[0].id;
const escape = (value = '') => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
const button = (label, target, primary = false) => `<button type="button" data-screen="${target}" class="${primary ? 'primary' : 'engraved-button'}">${label}</button>`;
const ornament = '<div class="ornament" aria-hidden="true"><img src="assets/floral-rule.svg" width="480" height="44" alt=""></div>';
const field = (id, label, type = 'text', help = '', required = true, attrs = '') => `<div class="field"><label for="${id}">${label}</label><input id="${id}" name="${id}" type="${type}" value="${escape(draft[id])}" ${required ? 'required' : ''} ${attrs} ${help ? `aria-describedby="${id}-help"` : ''}>${help ? `<small id="${id}-help">${help}</small>` : ''}</div>`;
const text = (id, label, required = true) => `<div class="field"><label for="${id}">${label}</label><textarea id="${id}" name="${id}" maxlength="2000" ${required ? 'required' : ''}>${escape(draft[id])}</textarea></div>`;
const select = (id, label, options, help = '', required = true) => `<div class="field"><label for="${id}">${label}</label><select id="${id}" name="${id}" ${required ? 'required' : ''} ${help ? `aria-describedby="${id}-help"` : ''}><option value="">Choose an option</option>${options.map(([value, title]) => `<option value="${value}" ${draft[id] === value ? 'selected' : ''}>${title}</option>`).join('')}</select>${help ? `<small id="${id}-help">${help}</small>` : ''}</div>`;
const check = (id, label, required = false) => `<label class="check"><input type="checkbox" name="${id}" ${draft[id] ? 'checked' : ''} ${required ? 'required' : ''}><span>${label}</span></label>`;
const header = (title, subtitle = '') => `<h1>${title}</h1>${subtitle ? `<p class="muted">${subtitle}</p>` : ''}`;
const notice = (message, error = false) => `<div class="notice ${error ? 'error' : ''}" role="${error ? 'alert' : 'status'}">${message}</div>`;
const goalName = () => draft.goal === 'find_clients' ? 'Find clients' : draft.goal === 'earn_answers' ? 'Earn by answering' : 'Not chosen';
const isCompany = () => draft.type === 'company';
function homeProfile() {
  if (Object.keys(draft).length === 0) return sampleProfile;
  const industries = { software: 'Software', retail: 'Retail', logistics: 'Logistics' };
  return {
    name: draft.name || 'Name not provided',
    company: (isCompany() ? draft.company : draft.organization) || 'No company listed',
    professional: (isCompany() ? draft.industry === 'other' ? draft.industryOther : industries[draft.industry] : draft.role) || 'Professional specialty not provided',
    responseArea: (draft.area === 'other' ? draft.areaOther : areas.find(([code]) => code === draft.area)?.[1]) || 'Response area not selected',
  };
}
const answerList = (answers) => `<ul class="answer-list" aria-label="Answers">${answers.map(answer => `<li><button type="button" class="answer-item pattern-panel" data-answer="${answer.id}"><span class="answer-question">${escape(answer.question)}</span><span class="answer-excerpt">${escape(answer.answer)}</span><span class="answer-item-meta">Oct 5 · ${escape(answer.status)}</span></button></li>`).join('')}</ul>`;
const actions = (next, label = 'Continue') => `<div class="actions">${button('Back', registration[Math.max(0, registration.indexOf(screen) - 1)])}<button type="button" data-action="save">Save draft</button><button class="primary" type="submit" data-next="${next}">${label}</button></div>`;
function capture() {
  const form = content.querySelector('form');
  if (!form) return;
  for (const el of form.elements) {
    if (el.name) draft[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
}
function backgroundItems(kind) {
  const education = kind === 'education';
  const count = Number(draft[`${kind}Count`] || 1);
  return `<fieldset><legend>${education ? 'Education' : 'Experience'}</legend>${check(`${kind}None`, education ? 'No formal education listed' : 'No previous experience')}${Array.from({length: count}, (_, i) => `<fieldset><legend>${education ? 'Education' : 'Experience'} ${i + 1}</legend>${field(`${kind}${i}Title`, education ? 'Course or qualification' : 'Role', 'text', '', false, 'maxlength="120"')}${field(`${kind}${i}Organization`, education ? 'Institution' : 'Organization', 'text', '', false, 'maxlength="120"')}${field(`${kind}${i}Start`, 'Start date', 'month', '', false)}${field(`${kind}${i}End`, education ? 'End date or expected completion' : 'End date (optional for current roles)', 'month', '', false)}${education ? select(`${kind}${i}Status`, 'Status', [['completed', 'Completed'], ['in_progress', 'In progress'], ['incomplete', 'Not completed']], '', false) : text(`${kind}${i}Description`, 'Description', false)}</fieldset>`).join('')}<button type="button" data-add="${kind}" ${count >= 10 ? 'disabled' : ''}>Add ${education ? 'education' : 'experience'}</button><small> Up to 10 entries. Leave entries empty only when the declaration above applies.</small></fieldset>`;
}
function registrationView() {
  const step = registration.indexOf(screen);
  const progress = `<p class="eyebrow">Registration · Step ${step + 1} of 7</p>`;
  if (screen === 'goal') return header('How would you like to participate?') + ornament + `<button type="button" class="choice" data-goal="earn_answers" aria-pressed="${draft.goal === 'earn_answers'}"><strong>Earn by answering</strong><span>Get paid for your expertise. Your identity is hidden by default.</span><small>A verified receiving wallet is required to create your account.</small></button><button type="button" class="choice" data-goal="find_clients" aria-pressed="${draft.goal === 'find_clients'}"><strong>Find clients</strong><span>Answer for free. Make your name and chosen contact visible after activating a paid identity window.</span><small>Your identity stays hidden until activation. No leads are guaranteed.</small></button>${button('Continue', 'type', true)}`;
  if (screen === 'type') return progress + header('Who will you represent?') + `<button type="button" class="choice" data-type="individual" aria-pressed="${draft.type === 'individual'}"><strong>Individual</strong><span>Your own professional experience.</span></button><button type="button" class="choice" data-type="company" aria-pressed="${isCompany()}"><strong>Company</strong><span>Knowledge offered by one authorized representative.</span></button><div class="actions">${button('Back', 'goal')}${button('Continue', 'details', true)}</div>`;
  if (screen === 'details') {
    const fields = isCompany()
      ? field('company', 'Company name', 'text', '', true, 'minlength="2" maxlength="120"') + select('industry', 'Industry', [['software', 'Software'], ['retail', 'Retail'], ['logistics', 'Logistics'], ['other', 'Other']]) + field('industryOther', 'Industry description (required when Other is selected)', 'text', '', draft.industry === 'other', 'maxlength="120"') + field('companyPhone', 'Company phone number', 'tel', 'Include the international country code.', true, 'pattern="\\+[1-9][0-9]{7,14}"') + field('companyLinkedin', 'Company LinkedIn page', 'url', 'Use an HTTPS linkedin.com/company/ URL.', true, 'pattern="https://(www\\.)?linkedin\\.com/company/.+" maxlength="500"') + field('name', 'Representative full name', 'text', '', true, 'minlength="2" maxlength="120"') + field('role', 'Job title', 'text', '', true, 'minlength="2" maxlength="120"') + field('years', 'Years at the company', 'number', 'Less than one year is accepted.', true, 'min="0" max="80" step="0.1"') + field('email', 'Work email address', 'email', '', true, 'maxlength="254"')
      : field('name', 'Full name', 'text', '', true, 'minlength="2" maxlength="120"') + select('country', 'Country', [['BR', 'Brazil'], ['US', 'United States'], ['GB', 'United Kingdom'], ['PT', 'Portugal'], ['IN', 'India'], ['DE', 'Germany'], ['JP', 'Japan']], 'Sample country list. Production uses the complete ISO country catalog.') + field('city', 'City', 'text', '', true, 'maxlength="120"') + field('phone', 'Phone number', 'tel', 'Include the international country code.', true, 'pattern="\\+[1-9][0-9]{7,14}"') + field('email', 'Email address', 'email', 'Self-declared, not verified.', true, 'maxlength="254"') + field('linkedin', 'LinkedIn profile (optional)', 'url', '', false, 'pattern="https://(www\\.)?linkedin\\.com/in/.+" maxlength="500"');
    return progress + header('Your private details', 'These details are not automatically shared with agents.') + `<form>${fields}${actions('background')}</form>`;
  }
  if (screen === 'background') return progress + header(isCompany() ? 'Representative background' : 'Professional background') + `<form><fieldset><legend>Current role</legend>${isCompany() ? `<p>${escape(draft.role || 'Job title pending')} · ${escape(draft.company || 'Company pending')}</p><small>Edit the job title and company in Private details.</small>` : field('role', 'Current role', 'text', 'Consulting, self-employment, and being between roles are accepted.', true, 'maxlength="120"') + field('organization', 'Organization (optional)', 'text', '', false, 'maxlength="120"')}${text('summary', 'Summary of your work')}</fieldset>${backgroundItems('experience')}${backgroundItems('education')}${actions('expertise')}</form>`;
  if (screen === 'expertise') return progress + header('Area of expertise') + `<form>${select('area', 'Primary area', areas)}${field('areaOther', 'Suggested area (required for Other)', 'text', 'Your area needs a routing category before you can receive questions.', draft.area === 'other', 'maxlength="120"')}${actions('payout')}</form>`;
  if (screen === 'payout') return progress + header('How would you like to receive payments?', draft.goal === 'find_clients' ? 'Optional for free answers. Identity payment is a separate action.' : 'A receiving wallet and proof of ownership are required before activation.') + `<form><div class="field"><label for="method">Payout method</label><select id="method" name="method"><option value="web3_wallet">Web3 wallet</option></select></div><p class="badge">Solana Devnet</p>${field('wallet', 'Wallet address', 'text', 'Paste a Solana address. No balance is required to verify ownership.', draft.goal === 'earn_answers', 'pattern="[1-9A-HJ-NP-Za-km-z]{32,44}" maxlength="44"')}${notice(scenario === 'verified' ? 'Sample scenario: ownership proof accepted. Production verifies a unique signed challenge bound to your account, domain, and network.' : 'Wallet ownership is not verified. A connected wallet alone does not prove ownership.')}<button type="button" data-action="verify">Verify wallet ownership</button>${isCompany() ? check('companyWallet', 'This wallet is authorized to receive payments on behalf of the company.', draft.goal === 'earn_answers') : ''}<p class="muted">We never ask for a seed phrase or private key. Verification does not authorize a payment.</p>${actions('review')}</form>`;
  const chosenArea = areas.find(([code]) => code === draft.area)?.[1] || 'Not chosen';
  return progress + header('Review your account') + `<form><section class="section"><h2>Private account details</h2><dl><dt>Participation</dt><dd>${goalName()}</dd><dt>Account type</dt><dd>${isCompany() ? 'Company' : draft.type === 'individual' ? 'Individual' : 'Not chosen'}</dd><dt>${isCompany() ? 'Company / Representative' : 'Full name'}</dt><dd>${isCompany() ? escape(draft.company || 'Not provided') + ' / ' : ''}${escape(draft.name || 'Not provided')}</dd><dt>Email address</dt><dd>${escape(draft.email || 'Not provided')}</dd><dt>Area of expertise</dt><dd>${escape(chosenArea)}</dd><dt>Payout method / Network</dt><dd>${draft.wallet ? 'Web3 wallet / Solana Devnet' : 'Not configured'}</dd><dt>Receiving wallet</dt><dd class="address">${escape(draft.wallet || 'Not provided')}</dd></dl><details><summary>Review all entered details</summary><dl>${Object.entries(draft).filter(([key]) => !/Count$|None$/.test(key)).map(([key, value]) => `<dt>${escape(key.replace(/([A-Z])/g, ' $1'))}</dt><dd>${escape(value)}</dd>`).join('')}</dl></details></section><section class="section"><h2>What agents can see</h2><p>Alias assigned at activation · ${escape(chosenArea)}</p><p class="badge">Identity hidden${draft.goal === 'find_clients' ? ' — activation pending' : ''}</p><p>No private contact, location, representative details, or background is shared.</p><p>Recommended answer charging: <strong>${draft.goal === 'earn_answers' ? 'On, subject to wallet verification and platform availability' : draft.goal === 'find_clients' ? 'Off' : 'Not chosen'}</strong></p></section>${field('publicContact', 'Public contact (optional)', 'text', 'Separate opt-in. Email or HTTPS URL. Saving contact does not reveal it.', false, 'maxlength="500"')}${check('accuracy', 'I confirm that these details are accurate and self-declared.', true)}${isCompany() ? check('authority', 'I am authorized to represent this company.', true) : ''}${check('privacy', 'I have reviewed the privacy and answer-sharing notices.', true)}${draft.wallet ? check('walletConfirmed', 'I confirm the full receiving wallet address shown above.', true) : ''}${notice('This prototype cannot create an account or record legal consent. Notices and production activation belong to M2.')}${actions('home', 'Create account')}</form>`;
}
function accountView() {
  const active = scenario === 'active';
  const identity = active ? 'Name only · sample active window' : draft.goal === 'earn_answers' ? 'Identity hidden' : 'Identity hidden — activation pending';
  const profile = homeProfile();
  const profileSummary = `<div class="account-meta"><p class="profile-company">${escape(profile.company)}</p><p class="profile-specialty">${escape(profile.professional)}</p><p class="profile-response-area">${escape(profile.responseArea)}</p></div>`;
  if (screen === 'home') return header(escape(profile.name)) + profileSummary + `<section class="earned pattern-panel" aria-labelledby="earned-title"><h2 id="earned-title">Earned</h2><p class="earned-value">5.00 <span>TEST</span></p><small>Sample · Solana Devnet</small></section>` + ornament + `<section class="section account-summary"><p class="badge">${identity}</p>${draft.goal === 'earn_answers' ? '<p>Verify your receiving wallet to activate paid answers.</p>' : ''}${button('Review settings', 'settings', true)}</section><section class="section"><div class="section-heading"><h2>Recent answers</h2>${button('View all', 'history')}</div>${answerList(sampleAnswers.slice(0, 1))}</section>`;
  if (screen === 'history') return header('History') + `<div class="field"><label for="filter">Answer mode</label><select id="filter"><option value="all" ${historyFilter === 'all' ? 'selected' : ''}>All answers</option><option value="paid" ${historyFilter === 'paid' ? 'selected' : ''}>Paid</option><option value="free" ${historyFilter === 'free' ? 'selected' : ''}>Free</option></select></div><p class="sample-marker">Sample answers</p>` + answerList(sampleAnswers.filter(answer => historyFilter === 'all' || answer.mode === historyFilter));
  if (screen === 'answer') {
    const answer = sampleAnswers.find(answer => answer.id === selectedAnswer);
    return header('Answer details') + `<p class="answer-detail-meta">Sample · ${answer.kind} · ${answer.date}</p><section class="section"><h2>Original question</h2><p>${escape(answer.question)}</p><h2>Your answer</h2><p>${escape(answer.answer)}</p><p class="badge">${answer.status}</p><p>${answer.delivered ? 'Delivered to agent' : 'Held for settlement'}</p></section><details class="call-settings"><summary>Settings for this call</summary><dl><dt>Current global charging</dt><dd>On (sample)</dd><dt>Call override</dt><dd>${answer.mode === 'free' ? 'Off' : 'On'} · source: call</dd><dt>Round terms</dt><dd>${answer.mode === 'free' ? 'Free' : 'Paid'} · locked at quote</dd><dt>Identity</dt><dd>Hidden · platform window rule</dd></dl><p>Change call settings by replying to its question in Telegram with /charge or /identity. Existing quotes keep their terms.</p></details>${button('Back to history', 'history')}`;
  }
  if (screen === 'settings') return header('Settings', '', 'Your account') + `<section class="settings-section"><h2>Account</h2><ul class="settings-list"><li>${button('<span><strong>Profile</strong></span><span aria-hidden="true">&rsaquo;</span>', 'profile')} </li><li><button type="button" data-action="preference"><span><strong>Answer charging</strong><small>${draft.goal === 'earn_answers' ? 'On · Wallet verification required' : 'Off · Free answers'}</small></span><span aria-hidden="true">&rsaquo;</span></button></li></ul><small>Changes apply to future quotes. Existing quotes keep their terms.</small></section><section class="settings-section"><h2>Identity & privacy</h2><ul class="settings-list"><li><div class="setting-control"><label for="visibility">Identity visibility<small>${identity}</small></label><select id="visibility" ${active ? '' : 'disabled'}><option>Hidden</option><option ${active ? 'selected' : ''}>Name only</option><option>Name and contact</option></select></div></li><li>${button('<span><strong>Identity window</strong><small>' + (active ? 'Ends Oct 6, 2026, 18:00 UTC · Sample' : 'Inactive · Purchases unavailable') + '</small></span><span aria-hidden="true">&rsaquo;</span>', 'identity')}</li><li><button type="button" data-action="contact"><span><strong>Public contact</strong><small>Not set · Private email and phone stay private</small></span><span aria-hidden="true">&rsaquo;</span></button></li></ul></section><section class="settings-section"><h2>Payments</h2><ul class="settings-list"><li>${button('<span><strong>Receiving wallet</strong><small>Web3 wallet · Solana Devnet</small></span><span aria-hidden="true">&rsaquo;</span>', 'payout')}</li></ul><details class="wallet-details"><summary>Wallet details</summary>${scenario === 'error' ? notice('Wallet balance unavailable. Confirmed earned payouts remain unchanged.', true) : '<p>Wallet balance: 12.40 TEST · Sample read, Oct 5, 2026, 18:00 UTC</p>'}<p class="muted">Wallet balance is separate from Earned. No real wallet or RPC is connected.</p><button type="button" data-action="refresh">Refresh wallet data</button><p class="muted">Wallet changes require ownership proof and no unresolved financial commitments.</p></details></section>`;
  if (screen === 'profile') return header('Private profile', 'Existing accounts keep their alias, wallet, window, and actual preferences. Completing a profile never reapplies defaults.') + `<section class="section"><h2>Participation goal</h2><p>Current goal: ${goalName()}</p><p>Changing your goal does not change settings automatically.</p><label for="recommended-goal">Recommended goal to preview</label><select id="recommended-goal"><option value="find_clients">Find clients</option><option value="earn_answers">Earn by answering</option></select><button type="button" data-action="preset">Apply recommended settings</button></section>${button('Preview private details', 'details')}${button('Back to settings', 'settings')}`;
  if (screen === 'identity') return header('Choose what you share.', 'Your name and chosen public contact can be shared only during an active identity window.') + `<section class="section"><h2>Identity window</h2><p class="badge">${identity}</p><p>${active ? 'Sample expiry: Oct 6, 2026, 18:00 UTC. Renewal extends the existing end date and preserves your choices.' : 'Without a confirmed purchase, agents see only your alias and specialty.'}</p>${notice('Identity purchases are not available in the public Telegram Mini App yet. Existing windows remain readable.')}<button type="button" disabled>Continue to external payment</button></section><section class="section"><h2>External checkout design</h2><p>Review the separate Devnet checkout layout. No payment request will be created.</p>${button('Preview checkout', 'checkout')}</section>${button('Back to settings', 'settings')}`;
  if (screen === 'checkout') {
    const messages = {pending: 'Confirmation pending. Reopen this same order to check its status. Do not pay again.', confirmed: 'Sample confirmed payment. Production requires backend verification of a finalized transaction before revealing identity.', declined: 'Signature declined. No identity window was activated.', request_expired: 'Payment request expired. Reconcile this order before creating a new one.', uncertain: 'Payment result uncertain. New payment is blocked until reconciliation.', error: 'Payment service unavailable. No success or identity activation is assumed.'};
    return header('Make your expertise visible.', 'External checkout · Separate browser or supported wallet app', 'Identity window · Solana Devnet') + `<section class="section"><span class="badge">Design sample · Not a payment request</span><h2>One identity window</h2><strong class="amount">1.00 TEST</strong><p>10 minutes · Illustrative terms only, not current server pricing.</p><p>New activation reveals your name and selected public contact, or your name only if no contact is set. Renewal preserves your choices.</p><p>Production shows the server-issued request expiry with timezone.</p><details><summary>Payment details</summary><p>Production shows the full paying wallet, configured mint, recipient, request reference, and network fee in SOL. They cannot be edited. A manual transfer is not accepted.</p></details></section>${messages[scenario] ? notice(messages[scenario], ['error', 'uncertain', 'declined', 'request_expired'].includes(scenario)) : ''}<form>${check('paymentConsent', 'I understand which identity details will become visible after confirmed payment.', true)}<button type="button" data-action="payment" class="primary" ${['pending', 'uncertain', 'confirmed', 'request_expired', 'error'].includes(scenario) ? 'disabled' : ''}>Connect wallet and review payment</button></form><p class="muted">Wallet connection, ownership verification, and payment signing are separate actions.</p>${button('Return to Telegram account preview', 'identity')}`;
  }
  return '';
}
function render() {
  screenControl.value = screen;
  content.dataset.screen = screen;
  const account = !registration.includes(screen);
  navigation.hidden = !account || screen === 'checkout';
  navigation.innerHTML = ['home', 'history', 'settings'].map(target => `<button type="button" data-screen="${target}" ${screen === target ? 'aria-current="page"' : ''}>${target[0].toUpperCase() + target.slice(1)}</button>`).join('');
  if (scenario === 'expired') content.innerHTML = header('Your session expired.') + notice('Reopen the Mini App from Telegram. Private data is unavailable.', true);
  else if (scenario === 'loading') content.innerHTML = header('Loading your account…') + notice('Waiting for the server. No account or financial values are assumed.');
  else if (scenario === 'empty' && ['home', 'history'].includes(screen)) content.innerHTML = header('No answers yet', 'Your confirmed activity will appear here.') + button('Review settings', 'settings');
  else content.innerHTML = (scenario === 'conflict' ? notice('Your settings changed in Telegram or another session. Review the latest state before trying again. No changes were overwritten.', true) : '') + (scenario === 'error' && !['settings', 'checkout'].includes(screen) ? notice('Service unavailable. Your changes were not saved. Try again when the service is available.', true) : '') + (account ? accountView() : registrationView());
}
function navigate(target, preview = false) {
  capture();
  if (!preview && screen === 'goal' && target === 'type' && !draft.goal) return say('Choose a participation goal first.');
  if (!preview && screen === 'type' && target === 'details' && !draft.type) return say('Choose Individual or Company first.');
  screen = target;
  feedback.textContent = '';
  render();
  content.focus();
}
function say(message) { feedback.textContent = message; }
document.addEventListener('click', event => {
  const el = event.target.closest('button');
  if (!el) return;
  if (el.dataset.answer) { selectedAnswer = el.dataset.answer; return navigate('answer'); }
  if (el.dataset.screen) return navigate(el.dataset.screen);
  if (el.dataset.goal) { capture(); draft.goal = el.dataset.goal; render(); return; }
  if (el.dataset.type) {
    capture();
    if (draft.type && draft.type !== el.dataset.type && !confirm('Change account type? Exclusive fields stay in preview memory and will not be submitted for the new type. Production will ask before discarding them.')) return;
    draft.type = el.dataset.type; render(); return;
  }
  if (el.dataset.add) { capture(); draft[`${el.dataset.add}Count`] = Math.min(10, Number(draft[`${el.dataset.add}Count`] || 1) + 1); render(); return; }
  if (el.dataset.action) {
    capture();
    const messages = {
      save: 'Preview values retained in this tab only. No server draft was saved. Reloading clears them.',
      verify: 'Wallet verification is unavailable in this prototype. Use the labeled review state to inspect the accepted-proof design.',
      refresh: 'No RPC is connected. The displayed values are labeled samples, not refreshed balances.',
      preference: 'Preview only: production saves through the shared preference service after wallet checks and version validation.',
      contact: 'Preview only: production validates contact and asks for confirmation before changing contact visible in an active window.',
      payment: 'No wallet will be connected and no transaction will be signed in this prototype.'
    };
    if (el.dataset.action === 'preset') {
      const target = content.querySelector('#recommended-goal').value;
      const paid = target === 'earn_answers';
      const current = draft.goal === 'earn_answers' ? 'On' : draft.goal === 'find_clients' ? 'Off' : 'Not configured';
      const disclosure = scenario === 'active' ? 'Sample current visibility → Hidden' : 'Hidden → Hidden (no active window)';
      const message = `Preview ${paid ? 'Earn by answering' : 'Find clients'} recommendation: charging ${current} → ${paid ? 'On (verified wallet required)' : 'Off'}; identity ${paid ? disclosure : scenario === 'active' ? 'Sample current visibility → Name and contact, or Name only without contact' : 'Hidden → Hidden; intended disclosure → Name and contact'}. Apply in preview memory only?`;
      if (confirm(message)) {
        if (paid && (!draft.wallet || scenario !== 'verified')) return say('A verified receiving wallet is required to apply paid settings. No preference was changed.');
        draft.goal = target; render(); say('Recommendation applied in preview memory only. No account was modified.');
      }
      return;
    }
    return say(messages[el.dataset.action]);
  }
});
content.addEventListener('submit', event => {
  event.preventDefault(); capture();
  if (screen === 'background') {
    for (const kind of ['experience', 'education']) {
      if (draft[`${kind}None`]) continue;
      const count = Number(draft[`${kind}Count`] || 1);
      let complete = false;
      for (let i = 0; i < count; i++) {
        const start = draft[`${kind}${i}Start`]; const end = draft[`${kind}${i}End`];
        if (start && end && start > end) return say('Start date must not be after end date.');
        const now = new Date().toISOString().slice(0, 7);
        if (start && start > now) return say('Start dates cannot be in the future.');
        if (kind === 'experience' && end && end > now) return say('Experience end dates cannot be in the future.');
        if (kind === 'education' && end && end > now && draft[`${kind}${i}Status`] !== 'in_progress') return say('Future education dates require an in-progress qualification.');
        if (draft[`${kind}${i}Title`] && draft[`${kind}${i}Organization`] && start && (kind === 'experience' ? draft[`${kind}${i}Description`] : draft[`${kind}${i}Status`])) complete = true;
      }
      if (!complete) return say(`Add a complete ${kind} entry or select the explicit declaration.`);
    }
  }
  if (screen === 'payout' && draft.goal === 'earn_answers' && scenario !== 'verified') return say('Ownership proof is required. Only a draft can be retained. No account was activated.');
  if (screen === 'review') return say('Review complete in prototype only. Production revalidates every field, ownership proof, readiness, and consent in one transaction. No account was created. Use Preview screen → Home to inspect the account design.');
  navigate(event.submitter.dataset.next);
});
content.addEventListener('change', event => {
  capture();
  if (['industry', 'area'].includes(event.target.name)) render();
  if (event.target.id === 'filter') { historyFilter = event.target.value; render(); }
});
screenControl.addEventListener('change', () => navigate(screenControl.value, true));
scenarioControl.addEventListener('change', () => { capture(); scenario = scenarioControl.value; render(); });
document.querySelector('#theme').addEventListener('click', event => {
  const dark = document.documentElement.dataset.theme !== 'dark';
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  event.currentTarget.setAttribute('aria-pressed', String(dark));
  event.currentTarget.textContent = dark ? 'Light theme' : 'Dark theme';
});
document.querySelector('#reset').addEventListener('click', () => {
  if (!confirm('Clear all fictional preview values?')) return;
  Object.keys(draft).forEach(key => delete draft[key]); scenario = 'default'; scenarioControl.value = scenario; historyFilter = 'all'; selectedAnswer = sampleAnswers[0].id; navigate('goal', true);
});
render();
