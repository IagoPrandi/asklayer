import { describe, expect, it } from 'vitest';
import type { DatabasePool } from '../src/db/pool.js';
import { PORTAL_ROLE, ROLE_FUNCTIONS, ROLE_GRANTS } from '../src/db/portal-roles.js';
import { checkRegistrationField, validateRegistrationField, registrationFieldMax } from '../src/channels/registration-profile.js';
import { PARTICIPATION_NOTICE, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation-notice.js';
import { WHATSAPP_CONSENT_VERSION as REEXPORTED } from '../src/whatsapp/participation.js';
import { overviewPage, profilePage, whatsappLink } from '../src/expert-portal/pages.js';
import { expertPortuguese, WEB_PARTICIPATION_NOTICE } from '../src/expert-portal/copy.js';
import { linkedinAddress, maskEmail, parseProfessional, saveProfile, type ExpertView } from '../src/expert-portal/service.js';

const context = (language: 'en' | 'pt-BR') => ({ language, supportEmail: 'support@askhuman.test', whatsappNumber: '+15550000009' });
const empty: ExpertView = { link: { kind: 'none' }, steps: { link: false, profile: false, terms: false, free: false }, eligible: false, stopped: false,
  counts: { invitations: 0, answered: 0 } };
const linked: ExpertView = { ...empty, link: { kind: 'linked' }, steps: { link: true, profile: true, terms: true, free: true }, eligible: true, number: '••••1234',
  expert: { id: 'e', name: 'Ana <script>', specialty: 'Research', education: 'PhD', email: 'ana@example.test', phone: '+5511999991234', linkedin: null, interactionLanguage: 'en',
    charges: false, reviewStatus: 'pending_review', reviewNote: null, pausedAt: null }, counts: { invitations: 3, answered: 2 } };

describe('the participation notice shared by WhatsApp and the web', () => {
  it('uses the WhatsApp notice version in both portal languages', () => {
    expect(WHATSAPP_CONSENT_VERSION).toBe('whatsapp-participation-1');
    expect(REEXPORTED).toBe(WHATSAPP_CONSENT_VERSION);
    expect(PARTICIPATION_NOTICE).toContain('(whatsapp-participation-1)');
    for (const language of ['en', 'pt-BR'] as const) {
      const html = overviewPage(linked, context(language));
      const expected = language === 'en' ? WEB_PARTICIPATION_NOTICE : expertPortuguese[WEB_PARTICIPATION_NOTICE];
      expect(html.match(/<blockquote\b[^>]*>.*?<\/blockquote>/g)).toEqual([`<blockquote>${expected}</blockquote>`]);
      expect(html).toContain(language === 'en' ? '<summary>Participation notice</summary>' : '<summary>Aviso de participação</summary>');
      expect(overviewPage(empty, context(language))).toContain(`data-version="${WHATSAPP_CONSENT_VERSION}"`);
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
    for (const html of [overviewPage(empty, context(language)), overviewPage(linked, context(language)), profilePage(empty, context(language)), profilePage(linked, context(language))]) {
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
    const html = overviewPage(empty, context('en'));
    expect(html).toContain('Get a link code');
    expect(html.match(/<span class="badge">To do<\/span>/g)).toHaveLength(4);
    expect(html.match(/ disabled>/g)).toHaveLength(2);
    expect(html).toContain('Link your WhatsApp number first.');
    expect(html).not.toContain('data-action="pause"');
  });
  it('names the explicit unavailability and each conflict', () => {
    const expired = overviewPage({ ...empty, link: { kind: 'expired', expiredAt: new Date('2026-11-17T10:00:00Z') } }, context('en'));
    expect(expired).toContain('may be unavailable right now');
    expect(expired).toContain('role="alert"');
    for (const code of ['number_linked_elsewhere', 'account_already_linked', 'identity_inactive'] as const) {
      const html = overviewPage({ ...empty, link: { kind: 'conflict', code } }, context('pt-BR'));
      expect(html, code).toContain('role="alert"');
      expect(html, code).toContain('Gerar novo código');
    }
  });
  it('shows the sequence of statuses: eligible, paused, suspended, stopped and incomplete', () => {
    const state = (overrides: Partial<ExpertView>, expert: Partial<NonNullable<ExpertView['expert']>> = {}) =>
      overviewPage({ ...linked, ...overrides, expert: { ...linked.expert!, ...expert } }, context('en'));
    expect(state({})).toContain('You are eligible');
    expect(state({ eligible: false }, { pausedAt: new Date() })).toContain('You paused invitations.');
    expect(state({ eligible: false }, { pausedAt: new Date() })).toContain('Resume invitations');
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
    expect(overviewPage(linked, context('pt-BR'))).not.toContain('Complete your profile');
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
