import { describe, expect, it } from 'vitest';
import { InputError } from '../src/domain/errors.js';
import { loadAdminConfig } from '../src/accounts/config.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, ROLE_FUNCTIONS, ROLE_GRANTS } from '../src/db/portal-roles.js';
import { justification } from '../src/admin/audit.js';
import { REVIEW_STATUSES, REVIEW_TRANSITIONS } from '../src/admin/experts.js';
import { ADMIN_SESSION_MAX_MS } from '../src/admin/guards.js';
import { accessDeniedPage, adminNoticePage, expertPage, expertsPage, operationsPage, queuePage, sessionExpiredPage, userPage, usersPage } from '../src/admin/pages.js';
import type { ExpertDetail, ExpertSummary } from '../src/admin/experts.js';
import type { OperationsView } from '../src/admin/operations.js';
import type { UserDetail } from '../src/admin/users.js';

describe('the justification of an administrator action', () => {
  it('accepts 10 to 1,000 characters after trimming and keeps line breaks', () => {
    expect(justification('  Ten chars!  ')).toBe('Ten chars!');
    expect(justification('é'.repeat(1000))).toHaveLength(1000);
    expect(justification('First line.\r\nSecond line.')).toBe('First line.\nSecond line.');
    expect(justification('😀'.repeat(10))).toBe('😀'.repeat(10));
  });

  it.each([undefined, null, 42, true, ['a long enough array'], {}, '', '   ', 'Nine char', ' Nine char ', 'x'.repeat(1001), '😀'.repeat(1001),
    'tab\there is refused', 'a\u0000b is refused', 'a\u0085b is refused'])('refuses %j', value => {
    expect(() => justification(value)).toThrow(InputError);
    try { justification(value); } catch (error) { expect((error as InputError).code).toBe('JUSTIFICATION_REQUIRED'); }
  });
});

describe('the review transitions', () => {
  it('allow exactly the documented moves and never approve a suspended specialist directly', () => {
    expect(Object.fromEntries(Object.entries(REVIEW_TRANSITIONS).map(([name, transition]) => [name, [transition.from, transition.to]]))).toEqual({
      approve: [['pending_review', 'needs_information'], 'approved'],
      'request-information': [['pending_review', 'needs_information'], 'needs_information'],
      suspend: [['pending_review', 'approved', 'needs_information'], 'suspended'],
      reactivate: [['suspended'], 'approved'],
    });
    for (const status of REVIEW_STATUSES) expect(REVIEW_TRANSITIONS.approve.from.includes(status)).toBe(status === 'pending_review' || status === 'needs_information');
    // Only the request of information keeps a message for the specialist; every other decision clears it.
    expect(Object.entries(REVIEW_TRANSITIONS).filter(([, transition]) => transition.keepsNote).map(([name]) => name)).toEqual(['request-information']);
  });
});

describe('the admin role definition', () => {
  const grants = ROLE_GRANTS[ADMIN_WEB_ROLE];
  const writes = (table: string) => [grants[table]?.insert, grants[table]?.update].flat().filter((column): column is string => typeof column === 'string');

  it('never writes user.role, which stays the operator CLI role alone', () => {
    expect(grants.user).toEqual({ select: '*' });
    expect(ROLE_GRANTS[ACCOUNT_OPERATOR_ROLE].user?.update).toContain('role');
    const portalUser = ROLE_GRANTS[PORTAL_ROLE].user;
    expect(([portalUser?.insert, portalUser?.update].flat() as unknown[]).includes('role')).toBe(false);
  });

  it('writes only the review columns, the revocation columns and the intake switch, and never reads a secret column', () => {
    expect(writes('experts')).toEqual(['review_status', 'review_note']);
    expect(writes('public_owners')).toEqual(['disabled_at']);
    expect(writes('public_credentials')).toEqual(['revoked_at']);
    expect(writes('whatsapp_operations')).toEqual(['business_account_id', 'accepting_work', 'accepting_work', 'changed_at']);
    expect(grants.admin_audit_events).toEqual({ select: '*', insert: ['actor_user_id', 'action', 'target_type', 'target_id', 'justification', 'metadata'] });
    expect(grants.expert_review_events?.update).toBeUndefined();
    expect(grants.expert_review_events?.delete).toBeUndefined();
    const readable = (table: string) => grants[table]?.select;
    expect(readable('public_credentials')).not.toContain('token_digest');
    expect(readable('public_owners')).not.toContain('domain_token');
    expect(readable('oauthAccessToken')).not.toContain('token');
    expect(readable('oauthRefreshToken')).not.toContain('token');
    expect(readable('experts')).not.toContain('wallet_address');
    for (const table of ['investigations', 'messages', 'investigation_operations', 'expert_web_link_challenges']) expect(grants[table], table).toBeUndefined();
    // The tables the operation counts read, by column and nothing wider.
    for (const table of ['calls', 'whatsapp_invitations', 'channel_inbox_events', 'channel_outbox', 'whatsapp_control_notices', 'call_escrows', 'budget_rounds', 'whatsapp_consultation_outputs'])
      expect(Array.isArray(grants[table]?.select), table).toBe(true);
    expect(ROLE_FUNCTIONS[ADMIN_WEB_ROLE]).toEqual(['expert_is_eligible(uuid, text)', 'expert_can_participate(uuid, text)']);
  });
});

const SUPPORT = 'support@askhuman.test';

describe('the pages', () => {
  const summary = (overrides: Partial<ExpertSummary> = {}): ExpertSummary => ({ id: '11111111-1111-4111-8111-111111111111', name: 'Ada <img src=x onerror=alert(1)>',
    specialty: 'Analysis "engines"', linkedin: 'https://www.linkedin.com/in/ada/', status: 'pending_review', note: null, profileSaved: true,
    checklist: { link: true, profile: true, terms: false, free: true }, eligible: false, submittedAt: new Date('2026-11-16T10:30:00Z'), ...overrides });
  const detail = (overrides: Partial<ExpertDetail> = {}): ExpertDetail => ({ ...summary(), education: 'PhD <b>x</b>', charges: false, pausedAt: null, accountEmail: 'ada@example.org',
    channels: [{ channel: 'whatsapp', destination: '••••1234', active: true, consentAt: new Date('2026-11-16T10:30:00Z'), consentVersion: 'whatsapp-participation-1' }],
    history: [{ kind: 'needs_information', actor: 'admin', from: 'pending_review', to: 'needs_information', note: 'Add a <script>x</script>', createdAt: new Date('2026-11-16T11:00:00Z') }],
    audit: [], ...overrides });
  const user = (overrides: Partial<UserDetail> = {}): UserDetail => ({ id: 'u1', email: 'bob@example.org', name: 'Bob <i>B</i>', role: 'user', createdAt: new Date('2026-11-01T00:00:00Z'),
    deactivatedAt: null, hasOwner: true, activeKeys: 1, apps: 1, expertId: null, audit: [],
    keys: [{ id: '22222222-2222-4222-8222-222222222222', label: 'Laptop <b>', prefix: 'ah_abcdef', createdAt: new Date('2026-11-02T00:00:00Z'), expiresAt: new Date('2026-12-02T00:00:00Z'), lastUsedAt: null }],
    connectedApps: [{ consentId: 'c1', name: 'Claude <x>', scopes: ['openid'], connectedAt: new Date('2026-11-03T00:00:00Z') }], ...overrides });
  const operations = (overrides: Partial<OperationsView> = {}): OperationsView => ({ accepting_work: true, open_calls: 1, active_invitations: 2, pending_input: 3, pending_output: 4,
    uncertain_output: 5, financial_rounds: 6, blocked_notices: 7, noticeBlocks: [], safeToStop: false, namespace: 'baileys:x', lastInboundAt: null, changedAt: null,
    specialists: { pending_review: 1, approved: 2, needs_information: 3, suspended: 4 }, ...overrides });

  const renders = (language: 'en' | 'pt-BR') => [
    queuePage({ language, supportEmail: SUPPORT, queue: { items: [summary(), summary({ profileSaved: false, submittedAt: null })], page: 1, hasNext: true } }),
    expertsPage({ language, supportEmail: SUPPORT, result: { items: [summary()], page: 2, hasNext: false }, status: 'approved', specialty: 'Ana "x"' }),
    expertPage({ language, supportEmail: SUPPORT, expert: detail() }), expertPage({ language, supportEmail: SUPPORT, expert: detail({ status: 'suspended' }) }),
    usersPage({ language, supportEmail: SUPPORT, result: { items: [user()], page: 1, hasNext: false }, query: 'bob<' }),
    userPage({ language, supportEmail: SUPPORT, user: user() }), userPage({ language, supportEmail: SUPPORT, user: user({ role: 'admin' }) }), userPage({ language, supportEmail: SUPPORT, user: user({ deactivatedAt: new Date('2026-11-10T00:00:00Z') }) }),
    operationsPage({ language, supportEmail: SUPPORT, view: operations() }), operationsPage({ language, supportEmail: SUPPORT, view: operations({ accepting_work: false, lastInboundAt: new Date('2026-11-16T10:30:00Z'), changedAt: new Date('2026-11-16T10:30:00Z') }), runbookUrl: 'https://docs.example.test/runbook' }),
    accessDeniedPage({ language, supportEmail: SUPPORT }), sessionExpiredPage({ language, supportEmail: SUPPORT }), adminNoticePage({ language, supportEmail: SUPPORT, code: 'EXPERT_NOT_FOUND' }), adminNoticePage({ language, supportEmail: SUPPORT, code: 'SOMETHING_NEW' }),
  ];

  it.each(['en', 'pt-BR'] as const)('carry one external script and no inline script, handler or style in %s', language => {
    for (const html of renders(language)) {
      expect(html).toContain(`<html lang="${language}">`);
      expect(html.match(/<script\b/g)).toHaveLength(1);
      expect(html).toContain('<script src="/portal-assets/admin.js" defer></script>');
      // A handler or a style would be an attribute of a tag; the escaped text of a name that spells one is not.
      expect(html).not.toMatch(/<script>|<[^>]*\son[a-z]+=|<[^>]*\sstyle=|javascript:/);
      expect(html).toContain('<meta name="robots" content="noindex">');
    }
  });

  it('escape every value that comes from a person or the database', () => {
    const html = renders('en').join('\n');
    for (const raw of ['<img src=x', '<b>x</b>', '<script>x</script>', '<i>B</i>', 'Laptop <b>', 'Claude <x>', 'bob<"']) expect(html, raw).not.toContain(raw);
    expect(html).toContain('Ada &lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('Analysis &quot;engines&quot;');
    expect(html).toContain('value="Ana &quot;x&quot;"');
    expect(html).toContain('Add a &lt;script&gt;x&lt;/script&gt;');
  });

  it('keep the destination masked and show no contact data, key, token or capability', () => {
    const html = renders('en').join('\n');
    expect(html).toContain('••••1234');
    expect(html).not.toMatch(/@s\.whatsapp\.net|token_digest|domain_token|wallet/);
    expect(html).toContain('ah_abcdef…');
  });

  it('say the same in Portuguese, with no English left in the visible headings', () => {
    const english = renders('en'), portuguese = renders('pt-BR');
    portuguese.forEach((html, index) => expect(html).not.toBe(english[index]));
    const text = portuguese.join('\n');
    for (const heading of ['Fila de revisão', 'Acesso negado', 'Entre novamente', 'Buscar especialistas', 'Operação', 'Detalhe da conta']) expect(text, heading).toContain(heading);
    for (const leak of ['Review queue', 'Access denied', 'Sign in again', 'Specialist review', 'Audit trail', 'Intake']) expect(text, leak).not.toContain(`>${leak}<`);
  });

  it('offer the decisions of the status, a role that cannot be edited, and the guard for an administrator or a deactivated account', () => {
    const pending = expertPage({ language: 'en', supportEmail: SUPPORT, expert: detail() });
    expect(pending).toContain('/approve"');
    expect(pending).toContain('/request-information"');
    expect(pending).toContain('/suspend"');
    expect(pending).not.toContain('/reactivate"');
    const suspended = expertPage({ language: 'en', supportEmail: SUPPORT, expert: detail({ status: 'suspended' }) });
    expect(suspended).toContain('/reactivate"');
    expect(suspended).not.toContain('/approve"');
    const approved = expertPage({ language: 'en', supportEmail: SUPPORT, expert: detail({ status: 'approved' }) });
    expect(approved).toContain('/suspend"');
    expect(approved).not.toContain('/approve"');
    expect(userPage({ language: 'en', supportEmail: SUPPORT, user: user() })).toContain('/users/u1/deactivate"');
    expect(userPage({ language: 'en', supportEmail: SUPPORT, user: user({ role: 'admin' }) })).not.toContain('/deactivate"');
    expect(userPage({ language: 'en', supportEmail: SUPPORT, user: user({ deactivatedAt: new Date() }) })).not.toContain('/deactivate"');
    expect(userPage({ language: 'en', supportEmail: SUPPORT, user: user() })).not.toMatch(/name="role"/);
    // Intake: pausing offers the pause, a paused intake offers the resume.
    expect(operationsPage({ language: 'en', supportEmail: SUPPORT, view: operations() })).toContain('data-accepting="false"');
    expect(operationsPage({ language: 'en', supportEmail: SUPPORT, view: operations({ accepting_work: false }) })).toContain('data-accepting="true"');
  });

  it('give the administrator session a limit of exactly 12 hours', () => {
    expect(ADMIN_SESSION_MAX_MS).toBe(12 * 60 * 60 * 1000);
  });
});

describe('the admin function configuration', () => {
  const environment = { PORTAL_ORIGIN: 'https://www.example.org', BETTER_AUTH_SECRET: 'x'.repeat(32), ADMIN_DATABASE_URL: 'postgresql://admin:secret@db.example.org/askhuman', PORTAL_SUPPORT_EMAIL: 'support@example.org' };

  it('needs the origin, the secret, the admin database and the support address, and takes the runbook address as the one optional value', () => {
    expect(loadAdminConfig(environment)).toEqual({ origin: 'https://www.example.org', secret: 'x'.repeat(32), databaseUrl: environment.ADMIN_DATABASE_URL, supportEmail: 'support@example.org' });
    expect(loadAdminConfig({ ...environment, ADMIN_RUNBOOK_URL: ' https://docs.example.org/runbook ' })).toMatchObject({ runbookUrl: 'https://docs.example.org/runbook' });
    expect(loadAdminConfig({ ...environment, ADMIN_RUNBOOK_URL: '   ' })).not.toHaveProperty('runbookUrl');
  });

  it.each(['PORTAL_ORIGIN', 'BETTER_AUTH_SECRET', 'ADMIN_DATABASE_URL', 'PORTAL_SUPPORT_EMAIL'] as const)('stops the startup without %s', key => {
    const { [key]: _removed, ...rest } = environment;
    void _removed;
    expect(() => loadAdminConfig(rest)).toThrow(`${key} is required`);
    expect(() => loadAdminConfig({ ...environment, [key]: '  ' })).toThrow(`${key} is required`);
  });

  it.each([
    [{ BETTER_AUTH_SECRET: 'short' }, 'BETTER_AUTH_SECRET must have at least 32 characters'],
    [{ PORTAL_SUPPORT_EMAIL: 'support' }, 'PORTAL_SUPPORT_EMAIL is invalid'],
    [{ ADMIN_DATABASE_URL: 'mysql://db/x' }, 'ADMIN_DATABASE_URL must be a PostgreSQL URL'],
    [{ ADMIN_DATABASE_URL: 'not a url' }, 'ADMIN_DATABASE_URL must be a PostgreSQL URL'],
    [{ PORTAL_ORIGIN: 'http://www.example.org' }, 'PORTAL_ORIGIN must be an HTTPS origin'],
    [{ ADMIN_RUNBOOK_URL: 'http://docs.example.org/runbook' }, 'ADMIN_RUNBOOK_URL must be an absolute HTTPS URL'],
    [{ ADMIN_RUNBOOK_URL: 'docs/expert-landing.md' }, 'ADMIN_RUNBOOK_URL must be an absolute HTTPS URL'],
  ])('refuses %j', (override, message) => {
    expect(() => loadAdminConfig({ ...environment, ...override })).toThrow(message);
  });
});
