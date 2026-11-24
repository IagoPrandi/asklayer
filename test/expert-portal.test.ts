import { describe, expect, it } from 'vitest';
import type { DatabasePool } from '../src/db/pool.js';
import { PORTAL_ROLE, ROLE_FUNCTIONS, ROLE_GRANTS } from '../src/db/portal-roles.js';
import { checkRegistrationField, registrationFieldMax } from '../src/channels/registration-profile.js';
import { PARTICIPATION_NOTICE, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation-notice.js';
import { WHATSAPP_CONSENT_VERSION as REEXPORTED } from '../src/whatsapp/participation.js';
import { initialsOf, profilePage, settingsPage, whatsappLink } from '../src/expert-portal/pages.js';
import { historyHref, historyPage, sessionNotFoundPage, sessionPage } from '../src/expert-portal/history-pages.js';
import { HISTORY_DEFAULTS, type HistoryRound, type HistorySession } from '../src/expert-portal/history.js';
import type { HistoryView } from '../src/expert-portal/service.js';
import { agentView, listOf, type AgentViewInput } from '../src/expert-portal/agent-view.js';
import type { PrivacySettings } from '../src/expert-portal/privacy.js';
import { expertPortuguese, WEB_PARTICIPATION_NOTICE } from '../src/expert-portal/copy.js';
import { availabilityOf, linkedinAddress, maskEmail, parseProfessional, saveInteractionLanguage, type ExpertView } from '../src/expert-portal/service.js';

const ID = '11111111-1111-4111-8111-111111111111';
const context = (language: 'en' | 'pt-BR') => ({ language, supportEmail: 'support@askhuman.test', whatsappNumber: '+15550000009' });
const empty: ExpertView = { link: { kind: 'none' }, steps: { link: false, profile: false, terms: false, free: false }, eligible: false, stopped: false };
const linked: ExpertView = { ...empty, link: { kind: 'linked' }, steps: { link: true, profile: true, terms: true, free: true }, eligible: true, number: '••••1234',
  expert: { id: 'e', name: 'Ana <script>', specialty: 'Research', education: 'PhD', email: 'ana@example.test', phone: '+5511999991234', linkedin: null, interactionLanguage: 'en',
    charges: false, reviewStatus: 'pending_review', reviewNote: null, pausedAt: null } };

const privacy: PrivacySettings = { discloseName: true, discloseLocation: false, discloseOrganization: false, publicOrganization: '', acceptDocuments: false, acceptImages: false,
  acceptAudio: false, discloseEmail: true, discloseLinkedin: true, version: 1 };
/** Linked, with the profile never saved and the terms not accepted: the step of the profile is the current one. */
const pending: ExpertView = { ...linked, steps: { link: true, profile: false, terms: false, free: false }, eligible: false };

describe('the participation notice shared by WhatsApp and the web', () => {
  it('uses the WhatsApp notice version in both portal languages, and shows it only while the participation step is open (D-E24-8)', () => {
    expect(WHATSAPP_CONSENT_VERSION).toBe('whatsapp-participation-1');
    expect(REEXPORTED).toBe(WHATSAPP_CONSENT_VERSION);
    expect(PARTICIPATION_NOTICE).toContain('(whatsapp-participation-1)');
    const open: ExpertView = { ...linked, eligible: false, steps: { link: true, profile: true, terms: false, free: false } };
    for (const language of ['en', 'pt-BR'] as const) {
      const html = profilePage(open, context(language), privacy);
      const expected = language === 'en' ? WEB_PARTICIPATION_NOTICE : expertPortuguese[WEB_PARTICIPATION_NOTICE];
      expect(html.match(/<blockquote\b[^>]*>.*?<\/blockquote>/g)).toEqual([`<blockquote>${expected}</blockquote>`]);
      expect(html).toContain(language === 'en' ? '<summary>Participation notice</summary>' : '<summary>Aviso de participação</summary>');
      expect(html).toContain(`data-version="${WHATSAPP_CONSENT_VERSION}"`);
      expect(profilePage(linked, context(language), privacy)).not.toContain('<blockquote');
    }
  });
});

describe('the registration field rule of the portal', () => {
  it.each([
    ['name', '', 'length'], ['name', 'x'.repeat(121), 'length'], ['name', 'a\nb', 'control'], ['name', 'a​b', 'control'],
    ['education', 'x'.repeat(1001), 'length'], ['email', 'nope', 'email'], ['phone', '12345', 'phone'], ['phone', '+12', 'phone'], ['phone', '+55 (11) abc', 'phone'],
  ] as const)('classifies %s %j as %s', (field, raw, issue) => {
    expect(checkRegistrationField(field, raw)).toEqual({ issue });
  });
  it('accepts and normalizes the same values as before', () => {
    expect(checkRegistrationField('phone', '+55 (11) 99999-1234')).toEqual({ value: '+5511999991234' });
    expect(checkRegistrationField('name', '  Ana  ')).toEqual({ value: 'Ana' });
    expect(registrationFieldMax('education')).toBe(1000);
  });
});

describe('the LinkedIn address and the public profile', () => {
  it('accepts only an https linkedin.com profile address and clears an empty one', () => {
    expect(linkedinAddress('')).toBeNull();
    expect(linkedinAddress(' https://www.linkedin.com/in/ana-silva/ ')).toBe('https://www.linkedin.com/in/ana-silva/');
    expect(linkedinAddress('https://linkedin.com/in/ana')).toBe('https://linkedin.com/in/ana');
    for (const bad of ['http://www.linkedin.com/in/ana', 'https://example.com/in/ana', 'https://www.linkedin.com/company/x', 'https://www.linkedin.com/in/ana?x=1',
      'https://user@www.linkedin.com/in/ana', 'https://www.linkedin.com:8443/in/ana', 'https://www.linkedin.com/in/ana#top', 'not a url', `https://www.linkedin.com/in/${'a'.repeat(500)}`])
      expect(linkedinAddress(bad), bad).toBeUndefined();
  });
  it('cleans the public profile with the existing schema and refuses what it refuses', () => {
    expect(parseProfessional({ specializations: ['Security'], country: ' Brazil ', region: '', practiceContexts: ['A', ' ', 'B'], languages: [] }))
      .toEqual({ specializations: ['Security'], country: 'Brazil', practiceContexts: ['A', 'B'] });
    expect(parseProfessional({})).toEqual({});
    for (const bad of [{ specializations: ['Astrology'] }, { country: 'x'.repeat(81) }, { languages: 'English' }, { country: 5 },
      { practiceContexts: Array.from({ length: 11 }, (_, index) => `c${index}`) }, { country: 'Bra\u0007zil' }, { languages: ['En‮glish'] }])
      expect(parseProfessional(bad), JSON.stringify(bad)).toBeUndefined();
  });
  it('masks the account in the message the sender receives', () => {
    expect(maskEmail('alice@example.org')).toBe('a•••@example.org');
    expect(maskEmail('@example.org')).toBe('•••@example.org');
  });
  it('builds the address that opens WhatsApp with the code typed, from digits only', () => {
    expect(whatsappLink('+55 11 99999-0000', 'LINK abc_DEF-123')).toBe('https://wa.me/5511999990000?text=LINK%20abc_DEF-123');
  });
});

describe('interaction language validation', () => {
  it('rejects unsupported or malformed choices, and any other field, before writing', async () => {
    for (const input of [{ interactionLanguage: 'pt' }, { interactionLanguage: '' }, { interactionLanguage: null }, { interactionLanguage: 1 }, {},
      { interactionLanguage: 'en', name: 'Ana' }]) {
      await expect(saveInteractionLanguage({} as DatabasePool, 'user', input), JSON.stringify(input)).rejects.toMatchObject({ code: 'INTERACTION_LANGUAGE_INVALID' });
    }
  });
});

describe('the /expert pages', () => {
  it.each(['en', 'pt-BR'] as const)('render under a strict page contract in %s', language => {
    for (const html of [profilePage(empty, context(language)), profilePage(linked, context(language), privacy), profilePage(pending, context(language), privacy),
      settingsPage(empty, context(language), 'ana@example.test'), settingsPage(linked, context(language), 'ana@example.test')]) {
      expect(html).toContain(`<html lang="${language}">`);
      expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
      expect(html).not.toMatch(/\son[a-z]+=/i);
      expect(html).not.toMatch(/<style|style=/i);
      expect(html).not.toContain('<script>');
      expect(html).toContain('id="main"');
    }
  });
  it('renders the saved conversation language in Settings, independently of the page language', () => {
    const portuguese = { ...linked, expert: { ...linked.expert!, interactionLanguage: 'pt-BR' as const } };
    expect(settingsPage(portuguese, context('en'), 'a@b.test')).toContain('<option value="pt-BR" selected>Portuguese (Brazil)</option>');
    expect(settingsPage(linked, context('pt-BR'), 'a@b.test')).toContain('<option value="en" selected>Inglês</option>');
    expect(profilePage(portuguese, context('pt-BR'), privacy)).not.toContain('interactionLanguage');
  });
  it('escapes the specialist data it echoes', () => {
    const html = profilePage(linked, context('en'), privacy);
    expect(html).toContain('Ana &lt;script&gt;');
    expect(html).not.toContain('Ana <script>');
    expect(html).not.toContain('<script>');
  });
  it('names the explicit unavailability and each conflict', () => {
    const expired = profilePage({ ...empty, link: { kind: 'expired', expiredAt: new Date('2026-11-17T10:00:00Z') } }, context('en'));
    expect(expired).toContain('may be unavailable right now');
    expect(expired).toContain('role="alert"');
    for (const code of ['number_linked_elsewhere', 'account_already_linked', 'identity_inactive'] as const) {
      const html = profilePage({ ...empty, link: { kind: 'conflict', code } }, context('pt-BR'));
      expect(html, code).toContain('role="alert"');
      expect(html, code).toContain('Gerar novo código');
    }
  });
  it('translates every message the pages use (the table is keyed by the English text)', () => {
    for (const [english, portuguese] of Object.entries(expertPortuguese)) {
      expect(portuguese.length, english).toBeGreaterThan(0);
      expect(portuguese, english).not.toBe('\u0000');
    }
    expect(profilePage(linked, context('pt-BR'), privacy).replace(/data-messages="[^"]*"/, '')).not.toMatch(/About you|Save changes|Visible to the agent|How the agent sees you/);
    // Every message the script can show exists in Portuguese too: none of them is left in English.
    const messages = (language: 'en' | 'pt-BR') => JSON.parse(profilePage(pending, context(language), privacy).match(/data-messages="([^"]+)"/)![1]!.replaceAll('&quot;', '"')) as Record<string, string>;
    const english = messages('en'), portuguese = messages('pt-BR');
    expect(Object.keys(portuguese)).toEqual(Object.keys(english));
    for (const key of Object.keys(english)) if (!['COPY_FAILED'].includes(key)) expect(portuguese[key], key).not.toBe(english[key]);
  });
});

describe('M24.2 navigation (M26.3: Profile, History and Settings)', () => {
  const sessionView: HistorySession = { title: 'Queue choice', startedAt: new Date('2026-11-10T12:00:00Z'), state: 'ok', whatsappAccepted: true, previousId: null, nextId: null, rounds: [] };
  const listView: HistoryView = { page: { filters: HISTORY_DEFAULTS, items: [], total: 0, page: 1, pageCount: 1, pageSize: 20 },
    summary: { total: { met: 0, partiallyMet: 0, notMet: 0, assessed: 0 }, byCriterion: {} as HistoryView['summary']['byCriterion'], byMonth: [] } };
  const everyPage = (language: 'en' | 'pt-BR') => [profilePage(empty, context(language)), profilePage(linked, context(language), privacy),
    settingsPage(empty, context(language), 'ana@example.test'), settingsPage(linked, context(language), 'ana@example.test'),
    historyPage(listView, context(language)), sessionPage(sessionView, ID, context(language)), sessionNotFoundPage(context(language))];
  it.each(['en', 'pt-BR'] as const)('lists three links (Profile, History, Settings), no overview, no counters and no link to the agent area (%s)', language => {
    const [profile, history, settings] = language === 'en' ? ['Profile', 'History', 'Settings'] : ['Perfil', 'Histórico', 'Configurações'];
    for (const html of everyPage(language)) {
      const nav = html.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/)![1]!;
      expect([...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(match => [match[1], match[2]]))
        .toEqual([['/expert', profile], ['/expert/history', history], ['/expert/settings', settings]]);
      expect(html).not.toMatch(/Overview|Visão geral|Your agent|Seu agente|Invitations received|Convites recebidos|Consultations answered|Consultas respondidas|class="app-nav/);
      expect(html).not.toContain('href="/app');
      expect(html).not.toContain('/expert/profile');
      expect(html.match(/id="sign-out"/g)).toHaveLength(1);
    }
    expect(everyPage(language)[1]).toContain(`aria-current="page">${profile}</a>`);
    expect(everyPage(language)[3]).toContain(`aria-current="page">${settings}</a>`);
    for (const index of [4, 5, 6]) expect(everyPage(language)[index]).toContain(`aria-current="page">${history}</a>`);
  });
  it('has no pause or resume button on the profile: they live in Settings', () => {
    for (const html of [profilePage(linked, context('en'), privacy), profilePage({ ...linked, expert: { ...linked.expert!, pausedAt: new Date() } }, context('en'), privacy)]) {
      expect(html).not.toMatch(/data-action="(pause|resume)"|Pause invitations|Resume invitations/);
      expect(html).toContain('id="about-form"');
    }
  });
});

describe('M24.4 the identity header and the availability chip', () => {
  const chip = (html: string) => html.match(/<span class="chip[^"]*">([^<]+)<\/span>/)![1]!;
  const view = (overrides: Partial<ExpertView> = {}, expert: Partial<NonNullable<ExpertView['expert']>> = {}) =>
    ({ ...linked, ...overrides, expert: { ...linked.expert!, ...expert } }) as ExpertView;

  it('follows the real eligibility, then the pause, the suspension and the STOP, in both languages', () => {
    const cases: [string, ExpertView, string, string][] = [
      ['available', view(), 'Available for invitations', 'Disponível para convites'],
      ['paused', view({ eligible: false }, { pausedAt: new Date() }), 'Invitations paused', 'Convites pausados'],
      ['suspended', view({ eligible: false }, { reviewStatus: 'suspended' }), 'Suspended', 'Suspenso'],
      ['suspended and paused is suspended', view({ eligible: false }, { reviewStatus: 'suspended', pausedAt: new Date() }), 'Suspended', 'Suspenso'],
      ['STOP', view({ eligible: false, stopped: true, steps: { ...linked.steps, terms: false } }), 'Activation pending', 'Ativação pendente'],
      ['profile missing', view({ eligible: false, steps: { ...linked.steps, profile: false } }), 'Activation pending', 'Ativação pendente'],
      ['not linked', empty, 'Activation pending', 'Ativação pendente'],
      ['complete but not eligible', view({ eligible: false }), 'Activation pending', 'Ativação pendente'],
    ];
    for (const [name, state, en, pt] of cases) {
      expect(chip(profilePage(state, context('en'), privacy)), name).toBe(en);
      expect(chip(profilePage(state, context('pt-BR'), privacy)), name).toBe(pt);
      expect(availabilityOf(state), name).toBe(en === 'Available for invitations' ? 'available' : en === 'Invitations paused' ? 'paused' : en === 'Suspended' ? 'suspended' : 'pending');
    }
    // Eligible by the database wins over nothing else: a state the database calls eligible is never shown as pending.
    expect(chip(profilePage(view({ eligible: true }), context('en'), privacy))).toBe('Available for invitations');
  });

  it('says what a chip hides: the pause with the way back, the suspension, and the activation that is complete but not eligible', () => {
    expect(profilePage(view({ eligible: false }, { pausedAt: new Date() }), context('en'), privacy)).toContain('href="/expert/settings">Resume in Settings</a>');
    expect(profilePage(view({ eligible: false }, { reviewStatus: 'suspended' }), context('en'), privacy)).toContain('Your participation is suspended by AskHuman.');
    expect(profilePage(view({ eligible: false }), context('en'), privacy)).toContain('Your activation is complete, but you are not eligible for invitations yet.');
    expect(profilePage(view(), context('en'), privacy)).not.toContain('not eligible for invitations yet');
  });

  it('shows the initials, the name, the specialty and the country, and the review state', () => {
    const html = profilePage({ ...linked, country: 'Brasil', expert: { ...linked.expert!, name: 'Maria da Silva Souza' } }, context('en'), privacy);
    expect(html).toContain('<div class="avatar" aria-hidden="true">MS</div>');
    expect(html).toContain('<h1 id="who" tabindex="-1">Maria da Silva Souza</h1><p>Research · Brasil</p>');
    expect(html).toContain('Profile review: Pending review');
    expect(profilePage(linked, context('pt-BR'), privacy)).toContain('Análise do perfil: Em análise');
    expect(initialsOf('  ana  ')).toBe('A');
    expect(initialsOf('')).toBe('?');
    expect(initialsOf('Édith Piaf')).toBe('ÉP');
  });

  it('shows the message from AskHuman when it asked for more information, escaped, and keeps the chip eligible', () => {
    const html = profilePage(view({}, { reviewStatus: 'needs_information', reviewNote: 'Add a <b>license</b>' }), context('en'), privacy);
    expect(html).toContain('Message from AskHuman: Add a &lt;b&gt;license&lt;/b&gt;');
    expect(html).toContain('Profile review: More information requested');
    expect(chip(html)).toBe('Available for invitations');
  });

  it('shows no placeholder as the name while the profile was never saved', () => {
    const html = profilePage({ ...pending, expert: { ...pending.expert!, name: 'WhatsApp 1234' } }, context('en'), privacy);
    expect(html).toContain('<div class="avatar" aria-hidden="true">?</div>');
    expect(html).toContain('<h1 id="who" tabindex="-1">Specialist profile</h1>');
    expect(html).not.toContain('WhatsApp 1234');
  });
});

describe('M24.4 the activation panel', () => {
  const panel = (html: string) => html.match(/<section class="setup" id="activation".*?<\/section>/s)?.[0];
  const stepOf = (html: string, id: string) => html.match(new RegExp(`<li class="step[^"]*" id="step-${id}".*?</li>`, 's'))?.[0] ?? '';
  const view = (steps: Partial<ExpertView['steps']>, extra: Partial<ExpertView> = {}): ExpertView => ({ ...linked, eligible: false, steps: { ...linked.steps, ...steps }, ...extra });

  it('is not on the page once the three steps hold, in either language', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const html = profilePage(linked, context(language), privacy);
      expect(panel(html)).toBeUndefined();
      expect(html).not.toMatch(/id="activation|id="participate"|id="link-start"|<progress|Participation notice|Aviso de participação/);
      expect(html).toContain('id="about-form"');
    }
  });

  it('expands only the current step, summarizes the done ones, and counts them', () => {
    const none = profilePage(empty, context('en'));
    expect(none).toContain('0 of 3 steps done');
    expect(none).toContain('<progress class="progress" max="3" value="0"');
    expect(stepOf(none, 'link')).toContain('id="link-start"');
    expect(stepOf(none, 'profile')).not.toContain('step-body');
    expect(stepOf(none, 'participation')).not.toContain('step-body');
    expect(none).not.toContain('id="about-form"');

    const profileOpen = profilePage(view({ profile: false, terms: false, free: false }), context('en'), privacy);
    expect(profileOpen).toContain('1 of 3 steps done');
    expect(stepOf(profileOpen, 'link')).toContain('WhatsApp linked <span class="micro">(••••1234)</span>');
    expect(stepOf(profileOpen, 'link')).not.toContain('id="link-start"');
    expect(stepOf(profileOpen, 'profile')).toContain('href="#about-title"');
    expect(stepOf(profileOpen, 'profile')).toContain('aria-current="step"');
    expect(stepOf(profileOpen, 'participation')).not.toContain('id="participate"');
    expect(profileOpen).toContain('id="about-form"');

    const last = profilePage(view({ terms: false, free: false }), context('en'), privacy);
    expect(last).toContain('2 of 3 steps done');
    expect(stepOf(last, 'participation')).toContain('id="participate"');
    expect(stepOf(last, 'profile')).toContain('Profile complete');
    expect(stepOf(last, 'profile')).not.toContain('step-body');
  });

  it('keeps the participation step open while only one of the terms and the free choice is missing', () => {
    for (const steps of [{ terms: false }, { free: false }] as const) {
      const html = profilePage(view(steps), context('en'), privacy);
      expect(stepOf(html, 'participation'), JSON.stringify(steps)).toContain('id="participate"');
      expect(html).toContain('2 of 3 steps done');
    }
  });

  it('states what the agent will see, from the saved choices, in the one step of terms and free participation', () => {
    const last = view({ terms: false, free: false }, { expert: { ...linked.expert!, linkedin: 'https://www.linkedin.com/in/ana' } });
    const defaults = profilePage(last, context('en'), privacy);
    expect(defaults).toContain('Agents will see your specialty, your name, your e-mail and your LinkedIn. Your education and phone are never shared.');
    expect(defaults).toContain('data-version="whatsapp-participation-1"');
    expect(defaults.match(/<blockquote>/g)).toHaveLength(1);
    expect(defaults).toContain(`<blockquote>${WEB_PARTICIPATION_NOTICE}</blockquote>`);
    expect(defaults).toContain('AskHuman is free in this release.');
    expect(profilePage(last, context('pt-BR'), privacy)).toContain('Os agentes verão sua especialidade, seu nome, seu e-mail e seu LinkedIn.');
    expect(profilePage(last, context('pt-BR'), privacy)).toContain(`<blockquote>${expertPortuguese[WEB_PARTICIPATION_NOTICE]}</blockquote>`);
    const hidden = profilePage(last, context('en'), { ...privacy, discloseName: false, discloseEmail: false, discloseLinkedin: false });
    expect(hidden).toContain('Agents will see your specialty. Your education');
    const organization = profilePage(last, context('en'), { ...privacy, discloseOrganization: true, publicOrganization: 'Acme', discloseLocation: true });
    expect(organization).toContain('your specialty, your name, your organization, your e-mail and your LinkedIn');
  });

  it('brings back only the step a STOP took away', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const html = profilePage(view({ terms: false }, { stopped: true }), context(language), privacy);
      expect(panel(html)).toBeDefined();
      expect(html).toContain(language === 'en' ? 'Resume your invitations' : 'Retome seus convites');
      expect(html).toContain(language === 'en' ? 'You sent STOP on WhatsApp. Accept the terms again to receive invitations.' : 'Você enviou STOP no WhatsApp. Aceite os termos de novo para receber convites.');
      expect(html.match(/<li class="step/g)).toHaveLength(1);
      expect(html).toContain('id="step-participation"');
      expect(html).not.toMatch(/id="step-link"|id="step-profile"|<progress/);
      expect(html).toContain('id="participate"');
      expect(html).toContain('id="about-form"');
    }
  });

  it('keeps the whole panel for a specialist who is activating for the first time, STOP or not', () => {
    const html = profilePage(view({ profile: false, terms: false }, { stopped: true }), context('en'), privacy);
    expect(html.match(/<li class="step/g)).toHaveLength(3);
    expect(html).toContain('<progress');
    expect(stepOf(html, 'profile')).toContain('aria-current="step"');
  });

  it('puts the link code in the first step and keeps it out of the steps it does not belong to', () => {
    const html = profilePage(empty, context('en'));
    expect(stepOf(html, 'link')).toContain('id="link-code"');
    expect(stepOf(html, 'link')).toContain('data-keep');
    expect(stepOf(html, 'link')).toContain('data-number="+15550000009"');
    expect(profilePage(pending, context('en'), privacy)).not.toContain('id="link-code"');
  });
});

describe('M24.4 About you and the card of what the agent sees', () => {
  const html = profilePage(linked, context('en'), privacy);
  const control = (name: string) => html.match(new RegExp(`<input type="checkbox" role="switch" id="v-[a-z]+" name="${name}"[^>]*>`))![0];

  it('groups every detail: Identification, Contact, Private and Experience, each with its visibility', () => {
    const order = ['Identification', 'Contact', 'Private', 'Experience'].map(group => html.indexOf(`id="g-${group.toLowerCase()}">${group}`));
    expect(order.every(position => position > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const group = (id: string) => html.match(new RegExp(`<div class="group-block" role="group" aria-labelledby="g-${id}">.*?(?=<div class="group-block"|<input type="hidden")`, 's'))![0];
    for (const name of ['name', 'specialty', 'publicOrganization', 'country']) expect(group('identification')).toContain(`name="${name}"`);
    for (const name of ['email', 'linkedin']) expect(group('contact')).toContain(`name="${name}"`);
    for (const name of ['phone', 'education']) expect(group('private')).toContain(`name="${name}"`);
    expect(group('experience')).toContain('name="additionalInformation"');
    expect(group('identification')).toContain('Always visible');
    expect(group('private').match(/class="tag"/g)).toHaveLength(2);
    expect(html.match(/role="switch"/g)).toHaveLength(5);
    expect(html).not.toContain('Attachments');
    expect(html).toContain('<input type="hidden" name="acceptDocuments" value="false">');
  });

  it('gives each field head the same minimum height class and names every switch by its field', () => {
    expect(html.match(/<div class="field-head">/g)?.length).toBe(9);
    expect(control('discloseName')).toContain('aria-labelledby="l-name t-name"');
    expect(control('discloseOrganization')).toContain('aria-labelledby="l-publicOrganization t-organization"');
    expect(control('discloseLocation')).toContain('aria-labelledby="l-country t-location"');
    expect(html).toContain('<label id="l-publicOrganization" for="f-publicOrganization">Organization (optional)</label>');
    expect(html).toContain('<span id="t-email">Visible to the agent</span>');
  });

  it('turns the switches on as saved, and leaves the contact switches off and disabled without the name', () => {
    expect(control('discloseName')).toContain(' checked');
    expect(control('discloseEmail')).toContain(' checked');
    expect(control('discloseEmail')).not.toContain('disabled');
    expect(control('discloseLocation')).not.toContain('checked');
    const without = profilePage(linked, context('en'), { ...privacy, discloseName: false, discloseEmail: false, discloseLinkedin: false });
    for (const name of ['discloseEmail', 'discloseLinkedin']) {
      const box = without.match(new RegExp(`<input type="checkbox" role="switch" id="v-[a-z]+" name="${name}"[^>]*>`))![0];
      expect(box, name).toContain(' disabled');
      expect(box, name).not.toContain(' checked');
      expect(box, name).toContain('aria-describedby="contact-rule"');
    }
    expect(without).toContain('<span class="micro" id="contact-rule">shared together with your name</span>');
  });

  it('puts the card before the form in the DOM, so the Tab order matches the narrow layout where it is shown first', () => {
    expect(html.indexOf('<aside class="aside"')).toBeGreaterThan(-1);
    expect(html.indexOf('<aside class="aside"')).toBeLessThan(html.indexOf('<form id="about-form"'));
  });

  it('renders the card: small caps label, name, one line, contact and one privacy line, announced politely', () => {
    expect(html).toContain('<h2 class="eyebrow">How the agent sees you</h2>');
    expect(html).toContain('id="agent-view" aria-live="polite"');
    expect(html).toContain('<p class="nm" id="a-name">Ana &lt;script&gt;</p>');
    expect(html).toContain('<p id="a-line">Research</p>');
    expect(html).toContain('<div id="a-email">ana@example.test</div>');
    expect(html).toContain('<div id="a-linkedin" hidden></div>');
    expect(html).toContain('<p class="never" id="a-privacy">Phone and education are never shown.</p>');
    expect(html).not.toContain('5511999991234');
    expect(html).toContain('+55 (11) 99999-1234');
  });

  it('shows the card with no name and no contact when the name is not shared, whatever the contact switches say', () => {
    const anonymous = profilePage({ ...linked, country: 'Brasil' }, context('pt-BR'), { ...privacy, discloseName: false, discloseEmail: true, discloseLinkedin: true, discloseLocation: true });
    expect(anonymous).toContain('<p class="nm" id="a-name">Especialista (identidade oculta)</p>');
    expect(anonymous).toContain('<p id="a-line">Research · Brasil</p>');
    expect(anonymous).toContain('<div class="contact" id="a-contact" hidden>');
    expect(anonymous).toContain('Nome e contato ocultos. Telefone e formação nunca são mostrados.');
    expect(anonymous).not.toContain('<div id="a-email">');
  });

  it('shows the organization and the country in the card only when they are shared and filled in', () => {
    const shared = profilePage({ ...linked, country: 'Brasil' }, context('en'), { ...privacy, discloseOrganization: true, publicOrganization: 'Acme', discloseLocation: true });
    expect(shared).toContain('<p id="a-line">Research · Acme · Brasil</p>');
    const off = profilePage({ ...linked, country: 'Brasil' }, context('en'), { ...privacy, discloseOrganization: false, publicOrganization: 'Acme', discloseLocation: false });
    expect(off).toContain('<p id="a-line">Research</p>');
  });

  it('has a save bar that starts hidden and a submit button, and no other save button', () => {
    expect(html).toContain('<div class="savebar" id="savebar" hidden>');
    expect(html).toContain('id="save-error" role="alert" hidden');
    expect(html.match(/<form id="about-form".*?<\/form>/s)![0].match(/type="submit"/g)).toHaveLength(1);
    expect(html).toContain('>Save changes</button>');
    expect(html).not.toMatch(/id="(privacy|profile)-form"/);
  });

  it('has no About you panel and no card before a number is linked', () => {
    const unlinked = profilePage(empty, context('en')).replace(/data-messages="[^"]*"/, '');
    expect(unlinked).not.toMatch(/About you|How the agent sees you|savebar/);
  });

  it('refuses to render a specialist without privacy settings: the page never hides the missing row', () => {
    expect(() => profilePage(linked, context('en'))).toThrow('EXPERT_PRIVACY_SETTINGS_MISSING');
  });

  it('gives the script every message it shows, including the one for each way a save can end', () => {
    const messages = JSON.parse(html.match(/data-messages="([^"]+)"/)![1]!.replaceAll('&quot;', '"')) as Record<string, string>;
    for (const code of ['CHANGES_SAVED', 'DATA_SAVED', 'VISIBILITY_SAVED', 'DATA_FAILED', 'VISIBILITY_FAILED', 'PARTICIPATION_CONFIRMED', 'ACTIVATION_COMPLETE', 'UNSAVED',
      'PRIVACY_INVALID', 'PRIVACY_CONTACT_REQUIRES_NAME', 'PERSONAL_CONTACT_NOT_ALLOWED', 'PROFILE_INVALID', 'TERMS_VERSION_CHANGED', 'EXPERT_LINK_REQUIRED', 'NETWORK', 'GENERIC',
      'CARD_HIDDEN', 'CARD_NAME_EMPTY', 'CARD_SPECIALTY_EMPTY', 'CARD_PRIVACY_SHARED', 'CARD_PRIVACY_HIDDEN', 'SEES', 'SHARED_specialty', 'SHARED_linkedin', 'ISSUE_phone', 'ISSUE_linkedin'])
      expect(messages[code]?.length, code).toBeGreaterThan(0);
    expect(messages.DATA_FAILED).toContain('{reason}');
    expect(messages.VISIBILITY_FAILED).toContain('{reason}');
  });
});

describe('M24.4 what the agent sees (one rule for the page and the browser)', () => {
  const input: AgentViewInput = { name: ' Ana ', specialty: 'Research', organization: 'Acme', country: 'Brasil', email: 'ana@example.test', linkedin: 'https://www.linkedin.com/in/ana',
    shareName: true, shareOrganization: true, shareLocation: true, shareEmail: true, shareLinkedin: true };
  it('shows everything that is shared and filled in, without the scheme of the LinkedIn address', () => {
    expect(agentView(input)).toEqual({ name: 'Ana', line: ['Research', 'Acme', 'Brasil'], email: 'ana@example.test', linkedin: 'linkedin.com/in/ana',
      shared: ['specialty', 'name', 'organization', 'country', 'email', 'linkedin'] });
  });
  it('shares no contact without the name, whatever the contact choices are', () => {
    const view = agentView({ ...input, shareName: false });
    expect(view).toEqual({ name: undefined, line: ['Research', 'Acme', 'Brasil'], email: undefined, linkedin: undefined, shared: ['specialty', 'organization', 'country'] });
  });
  it('shares only the field that is on, and nothing that is empty', () => {
    expect(agentView({ ...input, shareEmail: false })).toMatchObject({ email: undefined, linkedin: 'linkedin.com/in/ana' });
    expect(agentView({ ...input, shareLinkedin: false })).toMatchObject({ email: 'ana@example.test', linkedin: undefined });
    expect(agentView({ ...input, email: '  ', organization: '', shareLocation: false })).toMatchObject({ email: undefined, line: ['Research'], shared: ['specialty', 'name', 'linkedin'] });
    expect(agentView({ ...input, name: '' })).toMatchObject({ name: '' });
  });
  it('lists the items in the language of the page', () => {
    expect(listOf('en', ['a', 'b', 'c'])).toBe('a, b and c');
    expect(listOf('pt-BR', ['a', 'b', 'c'])).toBe('a, b e c');
    expect(listOf('en', ['a'])).toBe('a');
  });
});

describe('M24.2 Settings', () => {
  const settings = (overrides: Partial<ExpertView> = {}, expert: Partial<NonNullable<ExpertView['expert']>> = {}, language: 'en' | 'pt-BR' = 'en') =>
    settingsPage({ ...linked, ...overrides, expert: { ...linked.expert!, ...expert } }, context(language), 'ana+test@example.test');
  const switchOf = (html: string) => html.match(/<input type="checkbox" role="switch" id="s-invites"[^>]*>/)![0];

  it('shows the WhatsApp number masked, the invitations switch and the conversation language, then Account and Security', () => {
    const html = settings();
    expect(html).toContain('<h1>Settings</h1>');
    for (const heading of ['WhatsApp', 'Account', 'Security']) expect(html).toContain(`>${heading}</h2>`);
    expect(html).toContain('••••1234');
    expect(html).not.toContain('5511999991234');
    expect(html).toContain('mailto:support@askhuman.test');
    expect(html).toContain('<p>ana+test@example.test</p>');
    expect(switchOf(html)).toContain(' checked');
    expect(html).toContain('<option value="en" selected>English</option>');
    expect(html).toContain('<label for="confirm-email">Type ana+test@example.test to confirm</label>');
    expect(html).toContain('<form id="deactivate-form" novalidate>');
    // Nothing that belongs elsewhere: no participation, no portal language, no sign-out of its own, no attachments.
    expect(html.replace(/data-messages="[^"]*"/, '')).not.toMatch(/Participation|Attachments|Documents|Images|Audio|Privacy settings/i);
    expect(html.match(/id="sign-out"/g)).toHaveLength(1);
    expect(html.match(/id="language"/g)).toHaveLength(1);
  });

  it('shows the real state: paused is off, suspended and STOP are off, disabled and explained, and nothing lets a suspension be resumed', () => {
    expect(switchOf(settings({}, { pausedAt: new Date() }))).not.toContain('checked');
    expect(switchOf(settings({}, { pausedAt: new Date() }))).not.toContain('disabled');
    const suspended = settings({ eligible: false }, { reviewStatus: 'suspended' });
    expect(switchOf(suspended)).toContain(' disabled');
    expect(switchOf(suspended)).not.toContain('checked');
    expect(suspended).toContain('Your participation is suspended by AskHuman. You will not receive invitations.');
    const stopped = settings({ eligible: false, stopped: true, steps: { ...linked.steps, terms: false } });
    expect(switchOf(stopped)).toContain(' disabled');
    expect(stopped).toContain('You sent STOP on WhatsApp, so invitations are off.');
    expect(stopped).toContain('href="/expert">Go to your profile</a>');
    const incomplete = settings({ eligible: false, steps: { ...linked.steps, free: false } });
    expect(switchOf(incomplete)).toContain(' checked');
    expect(incomplete).toContain('Complete the activation steps on your profile');
  });

  it('asks an unlinked account to link first, with no WhatsApp controls, and keeps Account and Security', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const html = settingsPage(empty, context(language), 'ana@example.test');
      expect(html).toContain(language === 'en' ? 'Link your WhatsApp number first.' : 'Vincule seu número de WhatsApp primeiro.');
      expect(html).toContain('href="/expert"');
      expect(html).not.toContain('id="s-invites"');
      expect(html).not.toContain('id="s-language"');
      expect(html).toContain('id="deactivate-form"');
      expect(html).toContain('<p>ana@example.test</p>');
    }
  });

  it('says that deactivating also pauses the invitations on WhatsApp, in both languages', () => {
    expect(settings()).toContain('and pauses your invitations on WhatsApp.');
    expect(settings({}, {}, 'pt-BR')).toContain('e pausa seus convites no WhatsApp.');
    expect(settingsPage(empty, context('en'), 'ana@example.test')).toContain('and pauses your invitations on WhatsApp.');
  });

  it('speaks Portuguese and escapes what it echoes', () => {
    const html = settingsPage({ ...linked, expert: { ...linked.expert!, interactionLanguage: 'pt-BR' } }, context('pt-BR'), '"><img src=x>@example.test');
    for (const text of ['Configurações', 'Número vinculado', 'Receber convites de consultas', 'Idioma das conversas', 'Segurança', 'E-mail de acesso', 'Desativar conta',
      'data-on="Ligado"', 'data-off="Desligado"', '<option value="pt-BR" selected>Português (Brasil)</option>']) expect(html).toContain(text);
    expect(html).not.toContain('<img src=x>');
    expect(html).toContain('&quot;&gt;&lt;img src=x&gt;@example.test');
  });

  it('gives the script a message for every answer the three new actions can get', () => {
    const messages = JSON.parse(settings().match(/data-messages="([^"]+)"/)![1]!.replaceAll('&quot;', '"')) as Record<string, string>;
    for (const code of ['INTERACTION_LANGUAGE_INVALID', 'LANGUAGE_SAVED', 'EMAIL_CONFIRMATION_MISMATCH', 'ACCOUNT_DEACTIVATED', 'EXPERT_LINK_REQUIRED', 'PAUSED', 'RESUMED', 'NETWORK', 'GENERIC'])
      expect(messages[code]?.length, code).toBeGreaterThan(0);
  });
});

describe('the portal role definitions of the specialist portal', () => {
  const grants = ROLE_GRANTS[PORTAL_ROLE];
  it('never reads the link code, the wallet or message text, and writes neither the review nor the identity destination', () => {
    expect(grants.expert_web_link_challenges?.select).not.toContain('code_hash');
    expect(grants.expert_web_link_challenges?.insert).toContain('code_hash');
    expect(grants.experts?.select).not.toContain('wallet_address');
    expect(grants.experts?.select).not.toContain('alias');
    for (const column of ['review_status', 'review_note']) expect(grants.experts?.update).not.toContain(column);
    expect(grants.experts?.update).toContain('self_paused_at');
    expect(grants.expert_channel_identities?.update).toEqual(['invitation_consent_at', 'consent_version']);
    expect(grants.expert_accounts).toEqual({ select: ['id', 'user_id', 'expert_id'] });
    expect(grants.messages).toEqual({ select: ['call_id', 'author'] });
    expect(grants.expert_review_events?.update).toBeUndefined();
    expect(grants.expert_review_events?.delete).toBeUndefined();
  });
  it('may execute the eligibility and history functions and holds the serial sequence it writes through', () => {
    expect(ROLE_FUNCTIONS[PORTAL_ROLE]).toEqual(['expert_is_eligible(uuid, text)', 'expert_can_participate(uuid, text)',
      'expert_history_list(text, text, timestamptz, text, text, int, int)', 'expert_history_summary(text, text, timestamptz, text)',
      'expert_history_session(text, uuid)']);
    expect(grants.expert_preference_events?.usage).toBeUndefined();
    expect(grants.professional_profile_events?.usage).toBe(true);
  });
});

describe('M26.3 the provisional history pages', () => {
  const evil = `<script>alert(1)</script> "quoted" & 'single'`;
  const escaped = '&lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot; &amp; &#39;single&#39;';
  const item = (over: Partial<HistoryView['page']['items'][number]> = {}) => ({ id: ID, startedAt: new Date('2026-11-10T12:00:00Z'), title: 'Queue choice' as string | null, answers: 2, rated: 2,
    attention: 0, met: 8, assessed: 8, state: 'ok' as const, ...over });
  const listOf = (items: ReturnType<typeof item>[], page = 1, pageCount = 1, filters = HISTORY_DEFAULTS): HistoryView => ({
    page: { filters: { ...filters, page }, items, total: items.length, page, pageCount, pageSize: 20 },
    summary: { total: { met: 0, partiallyMet: 0, notMet: 0, assessed: 0 }, byCriterion: {} as HistoryView['summary']['byCriterion'], byMonth: [] } });
  const round = (over: Partial<HistoryRound> = {}): HistoryRound => ({ number: 1, question: 'Which queue?', questionAt: new Date('2026-11-10T12:00:00Z'), answer: 'Use a managed one.',
    answerAt: new Date('2026-11-10T12:10:00Z'), criteria: { relevance: 'met', completeness: 'partially_met', clarity: 'not_met', usefulness: 'not_assessed' },
    specialistComment: 'Detail the costs.', commentWithheld: false, answerState: 'rated', ...over });
  const session = (over: Partial<HistorySession> = {}): HistorySession => ({ title: 'Queue choice', startedAt: new Date('2026-11-10T12:00:00Z'), state: 'ok', whatsappAccepted: false,
    previousId: null, nextId: null, rounds: [round()], ...over });

  it.each(['en', 'pt-BR'] as const)('escapes the title, the question, the answer and the comment in %s', language => {
    const list = historyPage(listOf([item({ title: evil })]), context(language));
    expect(list).toContain(escaped);
    expect(list).not.toContain('<script>alert');
    const html = sessionPage(session({ title: evil, rounds: [round({ question: evil, answer: evil, specialistComment: evil })] }), ID, context(language));
    expect(html.split(escaped).length - 1).toBe(4);
    expect(html).not.toContain('<script>alert');
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
  });

  it('names a session without a summary by its date, in each language, and never by the question', () => {
    const untitled = listOf([item({ title: null })]);
    expect(historyPage(untitled, context('en'))).toContain('Consultation on November 10');
    expect(historyPage(untitled, context('pt-BR'))).toContain('Consulta de 10 de novembro');
    expect(sessionPage(session({ title: null, rounds: [round({ question: 'private question text' })] }), ID, context('en'))).toContain('<h1>Consultation on November 10</h1>');
    expect(sessionPage(session({ title: null }), ID, context('pt-BR'))).toContain('<h1>Consulta de 10 de novembro</h1>');
    expect(historyPage(untitled, context('en'))).not.toContain('Which queue');
  });

  it('shows the criteria, the comment, the withheld note and the state of an answer without evaluation', () => {
    const html = sessionPage(session({ rounds: [round(), round({ number: 2, criteria: null, specialistComment: null, commentWithheld: true, answerState: 'pending' }),
      round({ number: 3, criteria: null, specialistComment: null, answerState: 'missing', question: null })] }), ID, context('pt-BR'));
    expect(html).toContain('Relevância: Atendido');
    expect(html).toContain('Completude: Parcialmente atendido');
    expect(html).toContain('Clareza: Não atendido');
    expect(html).toContain('Utilidade: Não avaliado');
    expect(html).toContain('Detail the costs.');
    expect(html).toContain('Aguardando a avaliação do agente.');
    expect(html).toContain('Sem feedback: o agente não avaliou esta resposta.');
    expect(html).toContain('Pergunta indisponível');
    const withheld = session({ rounds: [round({ commentWithheld: true, specialistComment: null })] });
    expect(sessionPage(withheld, ID, context('pt-BR'))).toContain('Comentário retido pela verificação de privacidade');
    expect(sessionPage(withheld, ID, context('en'))).toContain('Comment withheld by the privacy check');
  });

  it('builds the pagination links with the filters that differ from the default, and nothing else', () => {
    const filters = { q: 'caching & "api"', period: '90' as const, status: 'attention' as const, sort: 'old' as const, page: 2 };
    const html = historyPage(listOf([item()], 2, 3, filters), context('en'));
    const href = (rel: string) => html.match(new RegExp(`<a href="([^"]+)" rel="${rel}"`))![1]!;
    expect(href('prev')).toBe('/expert/history?q=caching+%26+%22api%22&amp;period=90&amp;status=attention&amp;sort=old');
    expect(href('next')).toBe('/expert/history?q=caching+%26+%22api%22&amp;period=90&amp;status=attention&amp;sort=old&amp;page=3');
    expect(historyHref(HISTORY_DEFAULTS, 1)).toBe('/expert/history');
    expect(historyHref(HISTORY_DEFAULTS, 4)).toBe('/expert/history?page=4');
    expect(historyPage(listOf([item()]), context('en'))).not.toMatch(/rel="(prev|next)"/);
    expect(historyPage(listOf([item()], 3, 3), context('en'))).not.toContain('rel="next"');
    expect(historyPage(listOf([item()], 1, 3), context('en'))).not.toContain('rel="prev"');
  });

  it('links the neighbours of a session and gives the not-found page no id', () => {
    const other = '22222222-2222-4222-8222-222222222222';
    const html = sessionPage(session({ previousId: other, nextId: ID }), ID, context('pt-BR'));
    expect(html).toContain(`<a href="/expert/history/${other}" rel="prev">Consulta anterior</a>`);
    expect(html).toContain(`<a href="/expert/history/${ID}" rel="next">Próxima consulta</a>`);
    expect(sessionPage(session(), ID, context('en'))).not.toMatch(/rel="(prev|next)"/);
    for (const language of ['en', 'pt-BR'] as const) expect(sessionNotFoundPage(context(language))).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it('translates every new message into Portuguese', () => {
    const pairs: [string, string][] = [['History', 'Histórico'], ['History | AskHuman', 'Histórico | AskHuman'], ['Consultation | AskHuman', 'Consulta | AskHuman'],
      ['Consultation on {date}', 'Consulta de {date}'], ['No consultations found.', 'Nenhuma consulta encontrada.'], ['Answers: {count}', 'Respostas: {count}'],
      ['Page {page} of {count}', 'Página {page} de {count}'], ['Previous page', 'Página anterior'], ['Next page', 'Próxima página'], ['Back to history', 'Voltar ao histórico'],
      ['Previous consultation', 'Consulta anterior'], ['Next consultation', 'Próxima consulta'], ['Consultation not found.', 'Consulta não encontrada.'],
      ['This consultation does not exist or is not in your history.', 'Esta consulta não existe ou não está no seu histórico.'], ['Round {number}', 'Rodada {number}'],
      ['Question', 'Pergunta'], ['Question not available', 'Pergunta indisponível'], ['Your answer', 'Sua resposta'], ['Agent evaluation', 'Avaliação do agente'],
      ['Relevance', 'Relevância'], ['Completeness', 'Completude'], ['Clarity', 'Clareza'], ['Usefulness', 'Utilidade'], ['Met', 'Atendido'], ['Partially met', 'Parcialmente atendido'],
      ['Not met', 'Não atendido'], ['Not assessed', 'Não avaliado'], ['Comment withheld by the privacy check', 'Comentário retido pela verificação de privacidade'],
      ['Waiting for the agent evaluation.', 'Aguardando a avaliação do agente.'], ['No feedback: the agent did not evaluate this answer.', 'Sem feedback: o agente não avaliou esta resposta.']];
    for (const [english, portuguese] of pairs) expect((expertPortuguese as Record<string, string>)[english], english).toBe(portuguese);
    expect(historyPage(listOf([]), context('pt-BR'))).toContain('Nenhuma consulta encontrada.');
    expect(historyPage(listOf([]), context('pt-BR'))).toContain('Página 1 de 1');
    expect(sessionNotFoundPage(context('pt-BR'))).toContain('Esta consulta não existe ou não está no seu histórico.');
  });
});
