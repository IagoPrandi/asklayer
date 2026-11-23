import { describe, expect, it } from 'vitest';
import type { DatabasePool } from '../src/db/pool.js';
import { PORTAL_ROLE, ROLE_FUNCTIONS, ROLE_GRANTS } from '../src/db/portal-roles.js';
import { checkRegistrationField, validateRegistrationField, registrationFieldMax } from '../src/channels/registration-profile.js';
import { PARTICIPATION_NOTICE, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation-notice.js';
import { WHATSAPP_CONSENT_VERSION as REEXPORTED } from '../src/whatsapp/participation.js';
import { profilePage, settingsPage, whatsappLink } from '../src/expert-portal/pages.js';
import { expertPortuguese, WEB_PARTICIPATION_NOTICE } from '../src/expert-portal/copy.js';
import { linkedinAddress, maskEmail, parseProfessional, saveProfile, type ExpertView } from '../src/expert-portal/service.js';

const context = (language: 'en' | 'pt-BR') => ({ language, supportEmail: 'support@askhuman.test', whatsappNumber: '+15550000009' });
const empty: ExpertView = { link: { kind: 'none' }, steps: { link: false, profile: false, terms: false, free: false }, eligible: false, stopped: false };
const linked: ExpertView = { ...empty, link: { kind: 'linked' }, steps: { link: true, profile: true, terms: true, free: true }, eligible: true, number: '••••1234',
  expert: { id: 'e', name: 'Ana <script>', specialty: 'Research', education: 'PhD', email: 'ana@example.test', phone: '+5511999991234', linkedin: null, interactionLanguage: 'en',
    charges: false, reviewStatus: 'pending_review', reviewNote: null, pausedAt: null } };

describe('the participation notice shared by WhatsApp and the web', () => {
  it('uses the WhatsApp notice version in both portal languages', () => {
    expect(WHATSAPP_CONSENT_VERSION).toBe('whatsapp-participation-1');
    expect(REEXPORTED).toBe(WHATSAPP_CONSENT_VERSION);
    expect(PARTICIPATION_NOTICE).toContain('(whatsapp-participation-1)');
    for (const language of ['en', 'pt-BR'] as const) {
      const html = profilePage(linked, context(language));
      const expected = language === 'en' ? WEB_PARTICIPATION_NOTICE : expertPortuguese[WEB_PARTICIPATION_NOTICE];
      expect(html.match(/<blockquote\b[^>]*>.*?<\/blockquote>/g)).toEqual([`<blockquote>${expected}</blockquote>`]);
      expect(html).toContain(language === 'en' ? '<summary>Participation notice</summary>' : '<summary>Aviso de participação</summary>');
      expect(profilePage(empty, context(language))).toContain(`data-version="${WHATSAPP_CONSENT_VERSION}"`);
    }
  });
});

describe('the registration field rule, shared by the chat and the portal', () => {
  it.each([
    ['name', '', 'length'], ['name', 'x'.repeat(121), 'length'], ['name', 'a\nb', 'control'], ['name', 'a​b', 'control'],
    ['education', 'x'.repeat(1001), 'length'], ['email', 'nope', 'email'], ['phone', '12345', 'phone'], ['phone', '+12', 'phone'], ['phone', '+55 (11) abc', 'phone'],
  ] as const)('classifies %s %j as %s and the chat words the same refusal', (field, raw, issue) => {
    expect(checkRegistrationField(field, raw)).toEqual({ issue });
    expect(validateRegistrationField(field, raw)).toHaveProperty('error');
  });
  it('accepts and normalizes the same values as before', () => {
    expect(validateRegistrationField('phone', '+55 (11) 99999-1234')).toEqual({ value: '+5511999991234' });
    expect(checkRegistrationField('name', '  Ana  ')).toEqual({ value: 'Ana' });
    expect(registrationFieldMax('education')).toBe(1000);
    expect(validateRegistrationField('name', 'x'.repeat(121))).toEqual({ error: 'This field requires 1 to 120 characters.' });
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
  it('rejects unsupported or malformed choices before writing', async () => {
    const input = { name: 'Ana', specialty: 'Research', education: 'PhD', email: 'ana@example.test', phone: '+5511999991234' };
    for (const interactionLanguage of ['pt', '', null, 1]) {
      const result = await saveProfile({} as DatabasePool, 'user', { ...input, interactionLanguage });
      expect(result).toEqual({ saved: false, fields: { interactionLanguage: 'language' } });
    }
  });
});

describe('the /expert pages', () => {
  it.each(['en', 'pt-BR'] as const)('render under a strict page contract in %s', language => {
    for (const html of [profilePage(empty, context(language)), profilePage(linked, context(language)), settingsPage(empty, context(language), 'ana@example.test'), settingsPage(linked, context(language), 'ana@example.test')]) {
      expect(html).toContain(`<html lang="${language}">`);
      expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
      expect(html).not.toMatch(/\son[a-z]+=/i);
      expect(html).not.toMatch(/<style|style=/i);
      expect(html).not.toContain('<script>');
      expect(html).toContain('id="main"');
    }
  });
  it('renders the saved interaction language independently of the page language', () => {
    const portuguese = { ...linked, expert: { ...linked.expert!, interactionLanguage: 'pt-BR' as const } };
    expect(profilePage(portuguese, context('en'))).toContain('<option value="pt-BR" selected>Portuguese (Brazil)</option>');
    expect(profilePage(linked, context('pt-BR'))).toContain('<option value="en" selected>Inglês</option>');
    expect(profilePage(portuguese, context('pt-BR'))).toContain('O AskHuman usará este idioma nas suas interações pelo WhatsApp.');
  });
  it('escapes the specialist data it echoes', () => {
    const html = profilePage(linked, context('en'));
    expect(html).toContain('Ana &lt;script&gt;');
    expect(html).not.toContain('Ana <script>');
  });
  it('keeps every step locked and says why until the number is linked', () => {
    const html = profilePage(empty, context('en'));
    expect(html).toContain('Get a link code');
    expect(html.match(/<span class="badge">To do<\/span>/g)).toHaveLength(4);
    expect(html.match(/ disabled>/g)).toHaveLength(2);
    expect(html).toContain('Link your WhatsApp number first.');
    expect(html).not.toContain('data-action="pause"');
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
  it('shows the sequence of statuses: eligible, paused, suspended, stopped and incomplete', () => {
    const state = (overrides: Partial<ExpertView>, expert: Partial<NonNullable<ExpertView['expert']>> = {}) =>
      profilePage({ ...linked, ...overrides, expert: { ...linked.expert!, ...expert } }, context('en'));
    expect(state({})).toContain('You are eligible');
    expect(state({ eligible: false }, { pausedAt: new Date() })).toContain('You paused invitations.');
    expect(state({ eligible: false }, { reviewStatus: 'suspended' })).toContain('suspended by AskHuman');
    expect(state({ eligible: false, stopped: true, steps: { ...linked.steps, terms: false } })).toContain('You sent STOP on WhatsApp');
    expect(state({ eligible: false, steps: { ...linked.steps, free: false } })).toContain('Complete the steps below');
    const note = state({}, { reviewStatus: 'needs_information', reviewNote: 'Add a <b>license</b>' });
    expect(note).toContain('Add a &lt;b&gt;license&lt;/b&gt;');
    expect(note).toContain('You are eligible');
  });
  it('translates every message the pages use (the table is keyed by the English text)', () => {
    for (const [english, portuguese] of Object.entries(expertPortuguese)) {
      expect(portuguese.length, english).toBeGreaterThan(0);
      expect(portuguese, english).not.toBe(english === 'Overview' ? '' : '\u0000');
    }
    expect(profilePage(linked, context('pt-BR'))).not.toContain('Complete your profile');
  });
});

describe('M24.2 navigation: Profile and Settings only', () => {
  const everyPage = (language: 'en' | 'pt-BR') => [profilePage(empty, context(language)), profilePage(linked, context(language)),
    settingsPage(empty, context(language), 'ana@example.test'), settingsPage(linked, context(language), 'ana@example.test')];
  it.each(['en', 'pt-BR'] as const)('lists two links, no overview, no counters and no link to the agent area (%s)', language => {
    const [profile, settings] = language === 'en' ? ['Profile', 'Settings'] : ['Perfil', 'Configurações'];
    for (const html of everyPage(language)) {
      const nav = html.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/)![1]!;
      expect([...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(match => [match[1], match[2]])).toEqual([['/expert', profile], ['/expert/settings', settings]]);
      expect(html).not.toMatch(/Overview|Visão geral|Your agent|Seu agente|Invitations received|Convites recebidos|Consultations answered|Consultas respondidas|class="app-nav/);
      expect(html).not.toContain('href="/app');
      expect(html).not.toContain('/expert/profile');
      expect(html.match(/id="sign-out"/g)).toHaveLength(1);
    }
    expect(everyPage(language)[1]).toContain(`aria-current="page">${profile}</a>`);
    expect(everyPage(language)[3]).toContain(`aria-current="page">${settings}</a>`);
  });
  it('has no pause or resume button on the profile: they live in Settings', () => {
    for (const html of [profilePage(linked, context('en')), profilePage({ ...linked, expert: { ...linked.expert!, pausedAt: new Date() } }, context('en'))]) {
      expect(html).not.toMatch(/data-action="(pause|resume)"|Pause invitations|Resume invitations/);
      expect(html).toContain('id="profile-form"');
      expect(html).toContain('<h1>Specialist profile</h1>');
    }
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
  it('may execute the eligibility functions and holds the serial sequence it writes through', () => {
    expect(ROLE_FUNCTIONS[PORTAL_ROLE]).toEqual(['expert_is_eligible(uuid, text)', 'expert_can_participate(uuid, text)']);
    expect(grants.expert_preference_events?.usage).toBeUndefined();
    expect(grants.professional_profile_events?.usage).toBe(true);
  });
});
