import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, ROLE_GRANTS, assertAccountDatabaseRole, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { buildAdminApp } from '../src/admin/app.js';
import { createFreeApiDomain } from '../src/runtime/free-api.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation-notice.js';
import { WhatsAppOperations } from '../src/whatsapp/operations.js';
import { digest } from '../src/interactions/privacy.js';
import { withTransaction } from '../src/db/pool.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { CapturingMailer, TEST_SECRET, TEST_SUPPORT_EMAIL, freshAddress, postJson, signInWithLink, startAdmin, startPortal, type RunningPortal } from './helpers/portal-server.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback ADMIN PORTAL TEST_DATABASE_URL ending in _test required');

const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
const token = 'synthetic_m216_owner_token_01234567890123456789012';
const operatingClock = () => new Date('2026-11-12T15:00:00Z');
const RUNBOOK = 'https://docs.example.test/runbooks/pre-registrations';
const JUSTIFICATION = 'Reviewed the profile against the checklist; it matches.';

let owner: DatabasePool, portalPool: DatabasePool, adminPool: DatabasePool, apiPool: DatabasePool, operatorPool: DatabasePool;
let portal: RunningPortal, admin: RunningPortal, adminWithRunbook: RunningPortal;
let mailer: CapturingMailer;
let assetsDirectory: string;
const passwords: Record<string, string> = {};

const roleUrl = async (role: string) => {
  const password = randomBytes(32).toString('hex');
  passwords[role] = password;
  await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
  const connection = new URL(url); connection.username = role; connection.password = password;
  return connection.toString();
};
// A pool error (a dropped connection at shutdown) must never reach the output: it can carry the connection string.
const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };

beforeAll(async () => {
  owner = track(createPool(url));
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  await installFreeDatabaseRoles(owner);
  portalPool = track(createPool(await roleUrl(PORTAL_ROLE)));
  adminPool = track(createPool(await roleUrl(ADMIN_WEB_ROLE)));
  apiPool = track(createPool(await roleUrl(FREE_API_ROLE)));
  operatorPool = track(createPool(await roleUrl(ACCOUNT_OPERATOR_ROLE)));
  assetsDirectory = await mkdtemp(join(tmpdir(), 'askhuman-admin-assets-'));
  await buildAccountAssets(assetsDirectory);
  mailer = new CapturingMailer();
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  const assets = pathToFileURL(`${assetsDirectory}/`);
  portal = await startPortal({ pool: portalPool, mailer, assets });
  admin = await startAdmin({ pool: adminPool, assets });
  adminWithRunbook = await startAdmin({ pool: adminPool, assets, runbookUrl: RUNBOOK });
}, 120_000);
afterAll(async () => {
  await Promise.all([portal?.close(), admin?.close(), adminWithRunbook?.close()]);
  await Promise.all([portalPool?.end(), adminPool?.end(), apiPool?.end(), operatorPool?.end(), owner?.end()]);
  if (assetsDirectory) await rm(assetsDirectory, { recursive: true, force: true });
});
beforeEach(async () => {
  await owner.query('TRUNCATE "user","verification","rateLimit",public_request_limits,experts,investigations,baileys_accounts,channel_inbox_events,"oauthClient" CASCADE');
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
}, 60_000);

// ---------------------------------------------------------------- helpers
type Person = { email: string; cookie: string; userId: string };
/** A signed-in person (the portal's real sign-in); `role` is set the only way the system allows, outside the web (the CLI's job). */
async function person(email: string, role: 'user' | 'admin' = 'admin'): Promise<Person> {
  const { cookie } = await signInWithLink(portal, mailer, email, '/app');
  const userId = (await owner.query<{ id: string }>('SELECT id FROM "user" WHERE email=$1', [email])).rows[0]!.id;
  if (role === 'admin') await owner.query(`UPDATE "user" SET role='admin' WHERE id=$1`, [userId]);
  return { email, cookie, userId };
}
const get = (path: string, who?: Person, app: RunningPortal = admin, headers: Record<string, string> = {}) =>
  fetch(`${app.origin}${path}`, { redirect: 'manual', headers: { 'x-real-ip': freshAddress(), ...(who ? { cookie: who.cookie } : {}), ...headers } });
const page = async (path: string, who: Person, app: RunningPortal = admin) => {
  const response = await get(path, who, app);
  expect(response.status, path).toBe(200);
  return response.text();
};
const act = (path: string, who: Person | undefined, payload: unknown = {}, app: RunningPortal = admin) =>
  postJson(app.origin, path, payload, who ? { cookie: who.cookie } : {});
const count = async (sql: string, parameters: unknown[] = []) => Number((await owner.query<{ n: string }>(sql, parameters)).rows[0]!.n);
const audits = () => count('SELECT count(*) AS n FROM admin_audit_events');
const events = () => count('SELECT count(*) AS n FROM expert_review_events');
const statusOf = async (id: string) => (await owner.query<{ review_status: string; review_note: string | null }>('SELECT review_status,review_note FROM experts WHERE id=$1', [id])).rows[0]!;
let counter = 100;

type SeedOptions = { name?: string; specialty?: string; status?: string; linkedin?: string | null; charges?: boolean; saved?: boolean; consent?: boolean; submitted?: boolean; jid?: string };
/** A specialist complete in the database (no web account), like the eligibility fixtures of the specialist portal. */
async function seedExpert(options: SeedOptions = {}) {
  const { name = 'Synthetic Specialist', specialty = 'Research methods', status = 'pending_review', linkedin = 'https://www.linkedin.com/in/synthetic-specialist/',
    charges = false, saved = true, consent = true, submitted = true, jid = `1555000${String(counter++).padStart(4, '0')}@s.whatsapp.net` } = options;
  const expert = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at,linkedin_url,review_status)
    VALUES($1,$2,$3,'whatsapp','Synthetic education','specialist@example.test','+15550000010',${saved ? 'clock_timestamp()' : 'NULL'},$4,$5) RETURNING id`,
  [name, specialty, charges, linkedin, status])).rows[0]!.id;
  const identity = (await owner.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp',$2,$3,${consent ? 'clock_timestamp()' : 'NULL'},${consent ? '$4' : 'NULL'}) RETURNING id`,
  consent ? [expert, account.namespace, jid, WHATSAPP_CONSENT_VERSION] : [expert, account.namespace, jid])).rows[0]!.id;
  if (consent) await owner.query(`INSERT INTO whatsapp_participation_events(identity_id,kind,policy,origin) VALUES($1,'opt_in',$2,'web')`, [identity, WHATSAPP_CONSENT_VERSION]);
  if (submitted) await owner.query(`INSERT INTO expert_review_events(expert_id,kind,actor) VALUES($1,'submitted','expert')`, [expert]);
  return { expert, identity, jid };
}

const api = async () => (await createFreeApiDomain(apiPool, account, syntheticPrivacy, operatingClock)).api(token);
const catalog = async () => (await (await api()).getConsultationContext({ subject: 'Research methods' })).experts.map(expert => expert.id);
const invite = async (investigationId: string, expertId: string) => (await api()).interaction!('invite_expert',
  { investigationId, expertId, requestId: randomUUID(), investigationVersion: 1, summary: 'Compare research methods', question: 'Which approach should we compare?' });
const seedInvestigation = async () => (await owner.query<{ id: string }>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
  VALUES($1,$2,'synthetic','Compare approaches','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`, [digest(token), randomUUID()])).rows[0]!.id;

/** The text a labelled row of the page holds. */
const rowValue = (html: string, label: string): string => {
  const match = new RegExp(`<span class="row-label">${label}</span><span class="row-value">(.*?)</span></li>`, 's').exec(html);
  if (!match) throw new Error(`Row ${label} not found`);
  return match[1]!.replace(/<[^>]+>/g, '').trim();
};
const ACTIONS = ['approve', 'request-information', 'suspend', 'reactivate'] as const;

// ---------------------------------------------------------------- M21.6.1
describe('M21.6.1 migration 033 and the audit table', () => {
  it('records the actor, action, target, justification, metadata and date, and refuses what the audit may not hold', async () => {
    const alice = await person('alice@example.org');
    const insert = (action: string, justification: string, metadata = '{}', targetType = 'expert') => owner.query(
      `INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id,justification,metadata) VALUES($1,$2,$3,'t1',$4,$5::jsonb)`,
      [alice.userId, action, targetType, justification, metadata]);
    await insert('expert_approved', 'Ten chars!');
    const row = (await owner.query<{ actor_user_id: string; action: string; target_type: string; target_id: string; justification: string; metadata: unknown; created_at: Date }>(
      'SELECT actor_user_id,action,target_type,target_id,justification,metadata,created_at FROM admin_audit_events')).rows[0]!;
    expect(row).toMatchObject({ actor_user_id: alice.userId, action: 'expert_approved', target_type: 'expert', target_id: 't1', justification: 'Ten chars!', metadata: {} });
    expect(row.created_at).toBeInstanceOf(Date);
    // A justification is mandatory: nine characters, blanks and a missing value are all refused by the database itself.
    await expect(insert('expert_approved', 'Nine char')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('expert_approved', '          ')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('expert_approved', 'x'.repeat(1001))).rejects.toMatchObject({ code: '23514' });
    await expect(owner.query(`INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id) VALUES($1,'expert_approved','expert','t1')`, [alice.userId])).rejects.toMatchObject({ code: '23502' });
    await expect(insert('expert_deleted', JUSTIFICATION)).rejects.toMatchObject({ code: '23514' });
    await expect(insert('expert_approved', JUSTIFICATION, '{}', 'secret')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('expert_approved', JUSTIFICATION, '[]')).rejects.toMatchObject({ code: '23514' });
    await expect(insert('expert_approved', JUSTIFICATION, JSON.stringify({ blob: 'x'.repeat(3000) }))).rejects.toMatchObject({ code: '23514' });
    await expect(owner.query(`INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id,justification) VALUES('nobody','expert_approved','expert','t1',$1)`, [JUSTIFICATION])).rejects.toMatchObject({ code: '23503' });
  });

  it('is append-only: no update and no delete, even for the table owner, and not through the admin role', async () => {
    const alice = await person('alice@example.org');
    await owner.query(`INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id,justification) VALUES($1,'expert_approved','expert','t1',$2)`, [alice.userId, JUSTIFICATION]);
    await expect(owner.query(`UPDATE admin_audit_events SET justification='changed after the fact'`)).rejects.toThrow('append-only');
    await expect(owner.query('DELETE FROM admin_audit_events')).rejects.toThrow('append-only');
    await expect(adminPool.query(`UPDATE admin_audit_events SET justification='changed after the fact'`)).rejects.toMatchObject({ code: '42501' });
    await expect(adminPool.query('DELETE FROM admin_audit_events')).rejects.toMatchObject({ code: '42501' });
    await expect(adminPool.query('TRUNCATE admin_audit_events')).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('SELECT 1 FROM admin_audit_events')).rejects.toMatchObject({ code: '42501' });
    expect(await audits()).toBe(1);
  });

  describe('against a scratch database', () => {
    const scratchName = 'askhuman_audit033_test';
    let scratch: DatabasePool;
    const scratchUrl = () => { const target = new URL(url); target.pathname = `/${scratchName}`; return target.toString(); };
    beforeAll(async () => {
      await owner.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
      await owner.query(`CREATE DATABASE ${scratchName}`);
      scratch = track(createPool(scratchUrl()));
      await runMigrations(scratch);
    }, 120_000);
    afterAll(async () => { await scratch?.end(); await owner.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`); }, 60_000);

    it('protects the rollback while audit events exist and removes the table when none do', async () => {
      const down = await readFile(new URL('../src/db/migrations/033_admin_audit.down.sql', import.meta.url), 'utf8');
      const up = await readFile(new URL('../src/db/migrations/033_admin_audit.up.sql', import.meta.url), 'utf8');
      await scratch.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES('u1','n','a@example.org',true)`);
      await scratch.query(`INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id,justification) VALUES('u1','expert_approved','expert','t1',$1)`, [JUSTIFICATION]);
      await expect(scratch.query(down)).rejects.toThrow('ADMIN_AUDIT_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN');
      expect((await scratch.query(`SELECT 1 FROM information_schema.tables WHERE table_name='admin_audit_events'`)).rowCount).toBe(1);
      // The rows are append-only, so the data plan the error asks for is an explicit truncate by the owner.
      await scratch.query('TRUNCATE admin_audit_events');
      await scratch.query(down);
      expect((await scratch.query(`SELECT 1 FROM information_schema.tables WHERE table_name='admin_audit_events'`)).rowCount).toBe(0);
      expect((await scratch.query(`SELECT 1 FROM pg_proc WHERE proname='admin_audit_events_append_only'`)).rowCount).toBe(0);
      await scratch.query(up);
      expect((await scratch.query(`SELECT 1 FROM information_schema.tables WHERE table_name='admin_audit_events'`)).rowCount).toBe(1);
    });
  });
});

describe('M21.6.1 the admin role and the startup verification', () => {
  it('gives the admin role the review, audit and revocation access it needs and never the write of user.role', async () => {
    await expect(assertAccountDatabaseRole(adminPool, ADMIN_WEB_ROLE)).resolves.toBeUndefined();
    const alice = await person('alice@example.org', 'user');
    const { expert } = await seedExpert();
    await expect(adminPool.query(`UPDATE "user" SET role='admin' WHERE id=$1`, [alice.userId])).rejects.toMatchObject({ code: '42501' });
    await expect(adminPool.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES('u9','n','z@example.org',true,'admin')`)).rejects.toMatchObject({ code: '42501' });
    await expect(adminPool.query(`UPDATE "user" SET name='x' WHERE id=$1`, [alice.userId])).rejects.toMatchObject({ code: '42501' });
    for (const [what, sql] of [
      ['the key digest', 'SELECT token_digest FROM public_credentials'],
      ['the owner capability', 'SELECT domain_token FROM public_owners'],
      ['an access token', 'SELECT token FROM "oauthAccessToken"'],
      ['a refresh token', 'SELECT token FROM "oauthRefreshToken"'],
      ['the wallet', 'SELECT wallet_address FROM experts'],
      ['the investigation dossier', 'SELECT dossier FROM investigations'],
      ['the text of a message', 'SELECT content FROM messages'],
      ['the text of an inbound event', 'SELECT content FROM channel_inbox_events'],
      ['a link code', 'SELECT code_hash FROM expert_web_link_challenges'],
      ['the specialist alias', 'SELECT alias FROM experts'],
    ] as const) await expect(adminPool.query(sql), what).rejects.toMatchObject({ code: '42501' });
    for (const [what, sql] of [
      ['the billing mode', `UPDATE experts SET charges=true`],
      ['the name', `UPDATE experts SET name='x'`],
      ['the pause of the specialist', `UPDATE experts SET self_paused_at=now()`],
      ['an investigation', `UPDATE investigations SET state=state`],
      ['a review event', `UPDATE expert_review_events SET note='x'`],
      ['a delete of a review event', 'DELETE FROM expert_review_events'],
      ['the key expiry', 'UPDATE public_credentials SET expires_at=expires_at'],
      ['a key', 'DELETE FROM public_credentials'],
      ['an owner', 'DELETE FROM public_owners'],
    ] as const) await expect(adminPool.query(sql), what).rejects.toMatchObject({ code: '42501' });
    // What it may write: the two review columns.
    await expect(adminPool.query(`UPDATE experts SET review_status='approved',review_note=NULL WHERE id=$1`, [expert])).resolves.toBeDefined();
    expect((await statusOf(expert)).review_status).toBe('approved');
    for (const list of [ROLE_GRANTS[ADMIN_WEB_ROLE].user, ROLE_GRANTS[PORTAL_ROLE].user]) {
      for (const scope of [list?.insert, list?.update]) expect(scope === '*' || scope?.includes('role') === true).toBe(false);
    }
  });

  it.each([
    ['a table it never reads', 'GRANT SELECT ON investigations TO askhuman_admin_web', 'REVOKE ALL ON investigations FROM askhuman_admin_web'],
    ['UPDATE on user.role', 'GRANT UPDATE("role") ON "user" TO askhuman_admin_web', 'REVOKE ALL ON "user" FROM askhuman_admin_web'],
    ['the key digest', 'GRANT SELECT(token_digest) ON public_credentials TO askhuman_admin_web', 'REVOKE SELECT(token_digest) ON public_credentials FROM askhuman_admin_web'],
    ['UPDATE on the audit', 'GRANT UPDATE ON admin_audit_events TO askhuman_admin_web', 'REVOKE UPDATE ON admin_audit_events FROM askhuman_admin_web'],
    ['the CREATEROLE attribute', 'ALTER ROLE askhuman_admin_web CREATEROLE', 'ALTER ROLE askhuman_admin_web NOCREATEROLE'],
  ])('refuses to start when the admin role holds %s', async (_name, grant, revoke) => {
    await owner.query(grant);
    try {
      await expect(assertAccountDatabaseRole(adminPool, ADMIN_WEB_ROLE)).rejects.toThrow(/ACCOUNT_DATABASE_ROLE_(EXCESS_PRIVILEGE|PRIVILEGED)/);
      await expect(buildAdminApp({ pool: adminPool, config: { origin: admin.origin, secret: TEST_SECRET, supportEmail: TEST_SUPPORT_EMAIL }, logger: false }))
        .rejects.toThrow(/ACCOUNT_DATABASE_ROLE_(EXCESS_PRIVILEGE|PRIVILEGED)/);
    } finally { await owner.query(revoke); }
    await installAccountDatabaseRoles(owner);
    await expect(assertAccountDatabaseRole(adminPool, ADMIN_WEB_ROLE)).resolves.toBeUndefined();
  });

  it('refuses the owner credential and any other role in place of the admin role', async () => {
    for (const pool of [owner, portalPool, apiPool, operatorPool])
      await expect(buildAdminApp({ pool, config: { origin: admin.origin, secret: TEST_SECRET, supportEmail: TEST_SUPPORT_EMAIL }, logger: false })).rejects.toThrow('ACCOUNT_DATABASE_ROLE_MISMATCH');
  });
});

describe('M21.6.1 who may enter /admin', () => {
  const pagePaths = async () => {
    const { expert } = await seedExpert();
    return ['/admin', '/admin/experts', `/admin/experts/${expert}`, '/admin/users', '/admin/users/someone', '/admin/operations', '/admin/audit'];
  };
  const actionPaths = async () => {
    const { expert } = await seedExpert();
    return [...ACTIONS.map(name => `/admin/experts/${expert}/${name}`), '/admin/users/someone/deactivate', `/admin/users/someone/keys/${randomUUID()}/revoke`,
      '/admin/users/someone/apps/consent1/revoke', '/admin/operations/accepting-work'];
  };

  it('sends a visitor without a session to sign-in, with the page as next, and answers 401 to an action', async () => {
    for (const path of await pagePaths()) {
      const response = await get(path);
      expect(response.status, path).toBe(302);
      expect(response.headers.get('location'), path).toBe(`/sign-in?next=${encodeURIComponent(path)}`);
    }
    for (const path of await actionPaths()) {
      const response = await act(path, undefined, { reason: JUSTIFICATION, accepting: false });
      expect(response.status, path).toBe(401);
      expect(await response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    }
    expect(await audits()).toBe(0);
    expect(await events()).toBe(2); // only the two fixtures' own `submitted`
  });

  it('answers 403 to a signed-in person who is not an administrator, on every page and action, and changes nothing', async () => {
    const bob = await person('bob@example.org', 'user');
    const paths = await pagePaths();
    for (const path of paths) {
      const response = await get(path, bob);
      expect(response.status, path).toBe(403);
      const html = await response.text();
      expect(html).toContain('Access denied');
      expect(html).toContain('This area is for AskHuman administrators. Your account is not one.');
      expect(html).not.toContain('Review queue</h1>');
    }
    const before = await count('SELECT count(*) AS n FROM experts WHERE review_status=$1', ['pending_review']);
    for (const path of await actionPaths()) {
      const response = await act(path, bob, { reason: JUSTIFICATION, accepting: false });
      expect(response.status, path).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: 'ADMIN_REQUIRED' } });
    }
    expect(await audits()).toBe(0);
    expect(await count('SELECT count(*) AS n FROM experts WHERE review_status=$1', ['pending_review'])).toBe(before + 1);
    expect(await count('SELECT count(*) AS n FROM whatsapp_operations')).toBe(0);
    // The portal's own pages stay open to the same person: only /admin is closed.
    expect((await get('/app', bob, portal)).status).toBe(200);
  });

  it('reads the role from the database at every request, so removing it takes effect at once', async () => {
    const alice = await person('alice@example.org');
    expect((await get('/admin', alice)).status).toBe(200);
    await operatorPool.query(`UPDATE "user" SET role='user',"updatedAt"=now() WHERE id=$1`, [alice.userId]);
    expect((await get('/admin', alice)).status).toBe(403);
    expect((await act('/admin/operations/accepting-work', alice, { reason: JUSTIFICATION, accepting: false })).status).toBe(403);
    await operatorPool.query(`UPDATE "user" SET role='admin',"updatedAt"=now() WHERE id=$1`, [alice.userId]);
    expect((await get('/admin', alice)).status).toBe(200);
  });

  it('requires a new sign-in when the session is older than 12 hours, and accepts one that is not', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert();
    const age = (interval: string) => owner.query(`UPDATE session SET "createdAt"=now()-$1::interval WHERE "userId"=$2`, [interval, alice.userId]);
    await age('11 hours 55 minutes');
    expect((await get('/admin', alice)).status).toBe(200);
    expect((await act(`/admin/experts/${expert}/approve`, alice, { reason: JUSTIFICATION })).status).toBe(200);

    await age('12 hours 5 minutes');
    for (const path of ['/admin', '/admin/experts', '/admin/users', '/admin/operations', '/admin/audit']) {
      const response = await get(path, alice);
      expect(response.status, path).toBe(401);
      const html = await response.text();
      expect(html).toContain('Sign in again');
      expect(html).toContain('an administrator session lasts at most 12 hours');
      expect(html).toContain('id="sign-out"');
      expect(html).not.toContain('<h1>Review queue');
    }
    const others = await seedExpert({ status: 'approved' });
    const refused = await act(`/admin/experts/${others.expert}/suspend`, alice, { reason: JUSTIFICATION });
    expect(refused.status).toBe(401);
    expect(await refused.json()).toMatchObject({ error: { code: 'ADMIN_SESSION_EXPIRED' } });
    expect((await statusOf(others.expert)).review_status).toBe('approved');
    expect(await audits()).toBe(1);
    // The Portuguese page says the same.
    expect(await (await get('/admin?lang=pt-BR', alice)).text()).toContain('a sessão de administrador dura no máximo 12 horas');

    // Signing out works with the expired session, clears the cookie, logs no error from the library, and a new sign-in starts a new 12 hours.
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const signedOut = await act('/admin/sign-out', alice);
    expect(logged).not.toHaveBeenCalled();
    logged.mockRestore();
    expect(signedOut.status).toBe(200);
    expect(await signedOut.json()).toEqual({ success: true });
    expect(signedOut.headers.get('set-cookie')).toMatch(/^askhuman\.session_token=; Max-Age=0; Path=\/; HttpOnly; SameSite=Lax$/);
    expect(await count('SELECT count(*) AS n FROM session WHERE "userId"=$1', [alice.userId])).toBe(0);
    expect((await get('/admin', alice)).status).toBe(302);
    const again = await signInWithLink(portal, mailer, 'alice@example.org', '/app');
    expect((await get('/admin', { ...alice, cookie: again.cookie })).status).toBe(200);
  });

  it('keeps every state change off the page of a person whose session ended: a deleted session is a visitor', async () => {
    const alice = await person('alice@example.org');
    await owner.query('DELETE FROM session WHERE "userId"=$1', [alice.userId]);
    expect((await get('/admin', alice)).status).toBe(302);
    expect((await act('/admin/operations/accepting-work', alice, { reason: JUSTIFICATION, accepting: false })).status).toBe(401);
  });

  it('refuses a POST without the admin Origin, with another site, without JSON or with a cross-site fetch, and changes nothing', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert();
    const path = `${admin.origin}/admin/experts/${expert}/approve`;
    const base = { 'content-type': 'application/json', cookie: alice.cookie, 'x-real-ip': freshAddress() };
    const body = JSON.stringify({ reason: JUSTIFICATION });
    expect((await fetch(path, { method: 'POST', headers: base, body })).status).toBe(403);
    expect((await fetch(path, { method: 'POST', headers: { ...base, origin: 'https://evil.example' }, body })).status).toBe(403);
    expect((await fetch(path, { method: 'POST', headers: { ...base, origin: 'null' }, body })).status).toBe(403);
    expect((await fetch(path, { method: 'POST', headers: { ...base, origin: portal.origin }, body })).status).toBe(403);
    expect((await fetch(path, { method: 'POST', headers: { ...base, origin: admin.origin, 'sec-fetch-site': 'cross-site' }, body })).status).toBe(403);
    expect((await fetch(path, { method: 'POST', headers: { ...base, origin: admin.origin, 'content-type': 'text/plain' }, body })).status).toBe(415);
    expect((await fetch(path, { method: 'POST', headers: { ...base, origin: admin.origin, 'content-type': 'application/x-www-form-urlencoded' }, body: 'reason=Reviewed+it+well' })).status).toBe(415);
    expect((await statusOf(expert)).review_status).toBe('pending_review');
    expect(await audits()).toBe(0);
  });
});

// ---------------------------------------------------------------- M21.6.2
describe('M21.6.2 the review queue', () => {
  it('lists the specialists waiting for a review with profile, LinkedIn, specialty, date and checklist, and only them', async () => {
    const alice = await person('alice@example.org');
    const waiting = await seedExpert({ name: 'Ada <b>Lovelace</b>', specialty: 'Analysis & engines' });
    const asked = await seedExpert({ name: 'Grace Hopper', specialty: 'Compilers', status: 'needs_information', linkedin: null });
    const incomplete = await seedExpert({ name: 'Placeholder', specialty: 'Pending profile', saved: false, consent: false, charges: true, submitted: false });
    await seedExpert({ name: 'Approved Person', status: 'approved' });
    await seedExpert({ name: 'Suspended Person', status: 'suspended' });
    const html = await page('/admin', alice);
    expect(html).toContain('<h1>Review queue</h1>');
    expect(html).toContain('Ada &lt;b&gt;Lovelace&lt;/b&gt;');
    expect(html).not.toContain('Ada <b>');
    expect(html).toContain('Analysis &amp; engines');
    expect(html).toContain('href="https://www.linkedin.com/in/synthetic-specialist/"');
    expect(html).toContain('Grace Hopper');
    expect(html).toContain('More information requested');
    expect(html).toContain('Pending review');
    expect(html).not.toContain('Approved Person');
    expect(html).not.toContain('Suspended Person');
    // The specialist who completed the checklist is dated; the one who did not says so and is shown without the placeholder as a name.
    expect(html).toMatch(/Submitted <time datetime="[^"]+">/);
    expect(html).toContain('Checklist not completed yet');
    expect(html).toContain('Profile not saved yet');
    expect(html).not.toContain('>Placeholder<');
    expect(html).toContain('WhatsApp linked');
    expect(html).toContain('Profile complete');
    expect(html).toContain('Terms accepted');
    expect(html).toContain('Free mode');
    expect(html).toContain('Profile incomplete');
    expect(html).toContain('Terms not accepted');
    expect(html).toContain('Charges for answers');
    for (const id of [waiting.expert, asked.expert, incomplete.expert]) expect(html).toContain(`href="/admin/experts/${id}"`);
    // Those who finished the checklist come first.
    expect(html.indexOf(waiting.expert)).toBeLessThan(html.indexOf(incomplete.expert));
  });

  it('shows an empty queue as such and pages a long one', async () => {
    const alice = await person('alice@example.org');
    expect(await page('/admin', alice)).toContain('No specialist is waiting for a review.');
    for (let n = 0; n < 26; n++) await seedExpert({ name: `Queued ${n}` });
    const first = await page('/admin', alice);
    expect(first.match(/class="row"/g)).toHaveLength(25);
    expect(first).toContain('rel="next" href="/admin?page=2"');
    const second = await page('/admin?page=2', alice);
    expect(second.match(/class="row"/g)).toHaveLength(1);
    expect(second).toContain('rel="prev"');
    expect((await get('/admin?page=0', alice)).status).toBe(400);
    expect(await (await get('/admin?page=x', alice)).text()).toContain('The filter or the page number is invalid.');
  });
});

describe('M21.6.2 the review actions', () => {
  it('approves: status, review event and audit event are written together, with the justification', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert();
    const response = await act(`/admin/experts/${expert}/approve`, alice, { reason: `  ${JUSTIFICATION}  ` });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'approved' });
    expect(await statusOf(expert)).toEqual({ review_status: 'approved', review_note: null });
    expect((await owner.query(`SELECT kind,actor,from_status,to_status,note FROM expert_review_events WHERE actor='admin'`)).rows)
      .toEqual([{ kind: 'approved', actor: 'admin', from_status: 'pending_review', to_status: 'approved', note: JUSTIFICATION }]);
    expect((await owner.query('SELECT actor_user_id,action,target_type,target_id,justification,metadata FROM admin_audit_events')).rows)
      .toEqual([{ actor_user_id: alice.userId, action: 'expert_approved', target_type: 'expert', target_id: expert, justification: JUSTIFICATION, metadata: { from: 'pending_review', to: 'approved' } }]);
    const detail = await page(`/admin/experts/${expert}`, alice);
    expect(detail).toContain(JUSTIFICATION);
    expect(await page('/admin', alice)).not.toContain(`/admin/experts/${expert}"`);
  });

  it('asks for information: the specialist sees the message on /expert, stays eligible, and an approval clears it', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org', 'user');
    const { expert } = await seedExpert();
    await owner.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [bob.userId, expert]);
    const message = 'Please add your registration number and the <i>year</i> you graduated.';
    const response = await act(`/admin/experts/${expert}/request-information`, alice, { reason: message });
    expect(response.status).toBe(200);
    expect(await statusOf(expert)).toEqual({ review_status: 'needs_information', review_note: message });
    const expertPage = await (await get('/expert', bob, portal)).text();
    expect(expertPage).toContain('More information requested');
    expect(expertPage).toContain('Please add your registration number and the &lt;i&gt;year&lt;/i&gt; you graduated.');
    expect(expertPage).not.toContain('<i>year</i>');
    expect(expertPage).toContain('Available for invitations');
    expect((await owner.query<{ ok: boolean }>('SELECT expert_is_eligible($1,$2) AS ok', [expert, account.namespace])).rows[0]!.ok).toBe(true);
    expect(await catalog()).toContain(expert);
    expect((await owner.query(`SELECT action,justification FROM admin_audit_events`)).rows).toEqual([{ action: 'expert_information_requested', justification: message }]);
    // A second request replaces the message; the approval ends the request.
    const newer = 'Thanks. One more thing: a link to a publication.';
    expect((await act(`/admin/experts/${expert}/request-information`, alice, { reason: newer })).status).toBe(200);
    expect((await statusOf(expert)).review_note).toBe(newer);
    expect((await act(`/admin/experts/${expert}/approve`, alice, { reason: JUSTIFICATION })).status).toBe(200);
    expect(await statusOf(expert)).toEqual({ review_status: 'approved', review_note: null });
    expect(await (await get('/expert', bob, portal)).text()).not.toContain('Message from AskHuman');
    expect(await audits()).toBe(3);
  });

  it('suspends and reactivates, and the review history keeps both', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status: 'approved' });
    expect((await act(`/admin/experts/${expert}/suspend`, alice, { reason: 'Complaint confirmed by two agents.' })).status).toBe(200);
    expect((await statusOf(expert)).review_status).toBe('suspended');
    expect((await act(`/admin/experts/${expert}/reactivate`, alice, { reason: 'The complaint was withdrawn.' })).status).toBe(200);
    expect(await statusOf(expert)).toEqual({ review_status: 'approved', review_note: null });
    expect((await owner.query(`SELECT kind,from_status,to_status FROM expert_review_events WHERE actor='admin' ORDER BY created_at,id`)).rows).toEqual([
      { kind: 'suspended', from_status: 'approved', to_status: 'suspended' }, { kind: 'reactivated', from_status: 'suspended', to_status: 'approved' }]);
    expect((await owner.query(`SELECT action,target_id FROM admin_audit_events ORDER BY created_at,id`)).rows).toEqual([
      { action: 'expert_suspended', target_id: expert }, { action: 'expert_reactivated', target_id: expert }]);
    const detail = await page(`/admin/experts/${expert}`, alice);
    expect(detail).toContain('Complaint confirmed by two agents.');
    expect(detail).toContain('The complaint was withdrawn.');
  });

  it.each([
    ['approve', 'approved'], ['approve', 'suspended'], ['request-information', 'approved'], ['request-information', 'suspended'],
    ['suspend', 'suspended'], ['reactivate', 'pending_review'], ['reactivate', 'approved'], ['reactivate', 'needs_information'],
  ] as const)('refuses %s for a specialist who is %s, and writes nothing', async (action, status) => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status });
    const before = [await events(), await audits()];
    const response = await act(`/admin/experts/${expert}/${action}`, alice, { reason: JUSTIFICATION });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: { code: 'INVALID_REVIEW_TRANSITION' } });
    expect((await statusOf(expert)).review_status).toBe(status);
    expect([await events(), await audits()]).toEqual(before);
  });

  it('answers 404 for a specialist that does not exist or an id that is not one, and writes nothing', async () => {
    const alice = await person('alice@example.org');
    for (const id of [randomUUID(), 'not-a-uuid', '1; DROP TABLE experts'])
      expect((await act(`/admin/experts/${encodeURIComponent(id)}/approve`, alice, { reason: JUSTIFICATION })).status).toBe(404);
    expect((await get(`/admin/experts/${randomUUID()}`, alice)).status).toBe(404);
    expect(await (await get('/admin/experts/not-a-uuid', alice)).text()).toContain('Specialist not found.');
    expect(await audits()).toBe(0);
  });

  it('refuses a missing or unusable justification for every decision, and nothing is written', async () => {
    const alice = await person('alice@example.org');
    const pending = await seedExpert();
    const suspended = await seedExpert({ status: 'suspended' });
    const before = [await events(), await audits()];
    const bad: unknown[] = [undefined, null, '', '         ', 'Nine char', 'x'.repeat(1001), 'tab\there is not allowed', 'null\u0000byte in the reason', 42, ['a long enough array'], { reason: JUSTIFICATION }];
    for (const reason of bad) {
      for (const [id, name] of [[pending.expert, 'approve'], [pending.expert, 'request-information'], [pending.expert, 'suspend'], [suspended.expert, 'reactivate']] as const) {
        const response = await act(`/admin/experts/${id}/${name}`, alice, reason === undefined ? {} : { reason });
        expect(response.status, `${name} ${JSON.stringify(reason)?.slice(0, 20)}`).toBe(400);
        expect(await response.json()).toMatchObject({ error: { code: 'JUSTIFICATION_REQUIRED' } });
      }
    }
    expect((await statusOf(pending.expert)).review_status).toBe('pending_review');
    expect((await statusOf(suspended.expert)).review_status).toBe('suspended');
    expect([await events(), await audits()]).toEqual(before);
    // The limits are inclusive: exactly 10 and exactly 1,000 characters are accepted.
    expect((await act(`/admin/experts/${pending.expert}/suspend`, alice, { reason: '1234567890' })).status).toBe(200);
    expect((await act(`/admin/experts/${pending.expert}/reactivate`, alice, { reason: 'é'.repeat(1000) })).status).toBe(200);
    expect(await audits()).toBe(2);
  });

  it('writes the status, the event and the audit as one transaction: a failing audit leaves the specialist untouched', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert();
    await owner.query(`CREATE FUNCTION fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit unavailable'; END $$`);
    await owner.query('CREATE TRIGGER fail_audit BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION fail_audit()');
    try {
      const before = await events();
      const response = await act(`/admin/experts/${expert}/approve`, alice, { reason: JUSTIFICATION });
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error: { code: 'ADMIN_UNAVAILABLE' } });
      expect(await statusOf(expert)).toEqual({ review_status: 'pending_review', review_note: null });
      expect(await events()).toBe(before);
    } finally {
      await owner.query('DROP TRIGGER fail_audit ON admin_audit_events');
      await owner.query('DROP FUNCTION fail_audit()');
    }
    expect((await act(`/admin/experts/${expert}/approve`, alice, { reason: JUSTIFICATION })).status).toBe(200);
  });

  it('records no decision twice when two administrators decide at once: one wins, the other is refused', async () => {
    const alice = await person('alice@example.org');
    const carol = await person('carol@example.org');
    const { expert } = await seedExpert();
    const results = await Promise.all([act(`/admin/experts/${expert}/approve`, alice, { reason: JUSTIFICATION }), act(`/admin/experts/${expert}/suspend`, carol, { reason: JUSTIFICATION }),
      act(`/admin/experts/${expert}/approve`, carol, { reason: JUSTIFICATION })]);
    const statuses = results.map(result => result.status).sort();
    // approve+suspend both start from pending_review; the second approve can only follow an approve (409) or find pending (200).
    expect(statuses.filter(code => code === 200).length).toBeGreaterThanOrEqual(1);
    expect(await audits()).toBe(statuses.filter(code => code === 200).length);
    expect(await count(`SELECT count(*) AS n FROM expert_review_events WHERE actor='admin'`)).toBe(await audits());
  });
});

describe('M21.6.2 criterion: a suspension takes the specialist out of the catalog and the invitations at once', () => {
  it('removes a suspended specialist from the catalog and refuses the invitation, and reactivation brings them back', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status: 'approved' });
    const investigation = await seedInvestigation();
    expect(await catalog()).toContain(expert);
    expect((await owner.query<{ ok: boolean }>('SELECT expert_is_eligible($1,$2) AS ok', [expert, account.namespace])).rows[0]!.ok).toBe(true);
    expect((await page(`/admin/experts/${expert}`, alice))).toContain('Yes: listed in the catalog and invited');

    expect((await act(`/admin/experts/${expert}/suspend`, alice, { reason: 'Suspended while the complaint is checked.' })).status).toBe(200);
    expect(await catalog()).not.toContain(expert);
    await expect(invite(investigation, expert)).rejects.toMatchObject({ code: 'WHATSAPP_PARTICIPATION_REQUIRED' });
    expect(await count('SELECT count(*) AS n FROM whatsapp_invitations')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM channel_outbox')).toBe(0);
    expect(await page(`/admin/experts/${expert}`, alice)).toContain('No: not listed and not invited');

    expect((await act(`/admin/experts/${expert}/reactivate`, alice, { reason: 'The complaint was not confirmed.' })).status).toBe(200);
    expect(await catalog()).toContain(expert);
    await expect(invite(investigation, expert)).resolves.toMatchObject({ status: 'awaiting_expert_acceptance' });
  });

  it('stops an invitation already created from being dispatched once the specialist is suspended', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status: 'approved' });
    const investigation = await seedInvestigation();
    await invite(investigation, expert);
    expect(await count(`SELECT count(*) AS n FROM channel_outbox WHERE state='pending'`)).toBe(1);
    expect((await act(`/admin/experts/${expert}/suspend`, alice, { reason: 'Suspended for the review of a complaint.' })).status).toBe(200);
    // The same function the dispatch point calls now says no.
    expect((await owner.query<{ ok: boolean }>('SELECT expert_can_participate($1,$2) AS ok', [expert, account.namespace])).rows[0]!.ok).toBe(false);
  });
});

// ---------------------------------------------------------------- M21.6.3
describe('M21.6.3 search and detail of specialists', () => {
  it('finds specialists by review status and by part of the specialty, ignoring case and treating % and _ literally', async () => {
    const alice = await person('alice@example.org');
    const a = await seedExpert({ name: 'Ann', specialty: 'Cardiology', status: 'approved' });
    const b = await seedExpert({ name: 'Ben', specialty: 'Pediatric cardiology', status: 'suspended' });
    const c = await seedExpert({ name: 'Cat', specialty: 'Law 100%_clear', status: 'approved' });
    const d = await seedExpert({ name: 'Dan', specialty: 'Law 100 clear', status: 'approved' });
    const ids = (html: string) => [...html.matchAll(/href="\/admin\/experts\/([0-9a-f-]{36})"/g)].map(match => match[1]).sort();
    expect(ids(await page('/admin/experts', alice))).toEqual([a.expert, b.expert, c.expert, d.expert].sort());
    expect(ids(await page('/admin/experts?status=approved', alice))).toEqual([a.expert, c.expert, d.expert].sort());
    expect(ids(await page('/admin/experts?specialty=CARDIO', alice))).toEqual([a.expert, b.expert].sort());
    expect(ids(await page('/admin/experts?status=suspended&specialty=cardio', alice))).toEqual([b.expert]);
    expect(ids(await page('/admin/experts?specialty=100%25_', alice))).toEqual([c.expert]);
    expect(await page('/admin/experts?specialty=zzz', alice)).toContain('No specialist matches this search.');
    const html = await page('/admin/experts?status=approved&specialty=cardio', alice);
    expect(html).toContain('<option value="approved" selected>Approved</option>');
    expect(html).toContain('value="cardio"');
    for (const bad of ['status=archived', 'status=a&status=b', 'specialty=x&specialty=y', `specialty=${'x'.repeat(121)}`, 'specialty=%00']) {
      expect((await get(`/admin/experts?${bad}`, alice)).status, bad).toBe(400);
    }
    expect(await (await get('/admin/experts?status=archived', alice)).text()).toContain('The filter or the page number is invalid.');
  });

  it('shows the detail: profile, checklist, channels with the destination masked, consent and the review history', async () => {
    const alice = await person('alice@example.org');
    const { expert, jid } = await seedExpert({ name: 'Ada Lovelace', specialty: 'Analysis', jid: '5511999991234@s.whatsapp.net' });
    await owner.query(`INSERT INTO expert_review_events(expert_id,kind,actor,from_status,to_status,note) VALUES($1,'needs_information','admin','pending_review','needs_information','Earlier request for a link.')`, [expert]);
    const bob = await person('bob@example.org', 'user');
    await owner.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [bob.userId, expert]);
    const html = await page(`/admin/experts/${expert}`, alice);
    expect(html).toContain('<h1>Ada Lovelace</h1>');
    expect(rowValue(html, 'Specialty')).toBe('Analysis');
    expect(rowValue(html, 'Education')).toBe('Synthetic education');
    expect(rowValue(html, 'Account e-mail')).toBe('bob@example.org');
    expect(rowValue(html, 'Billing')).toBe('Free mode');
    expect(rowValue(html, 'Receives invitations')).toContain('Yes');
    expect(html.match(/<span class="badge done">Done<\/span>/g)).toHaveLength(4);
    // The destination is masked: the last four digits only, never the number, the JID or the contact data.
    expect(html).toContain('Destination ••••1234');
    expect(html).not.toContain('5511999991234');
    expect(html).not.toContain(jid);
    expect(html).not.toContain('specialist@example.test');
    expect(html).not.toContain('+15550000010');
    expect(html).toContain(`Consent given <time datetime=`);
    expect(html).toContain(`(version ${WHATSAPP_CONSENT_VERSION})`);
    expect(html).toContain('Earlier request for a link.');
    expect(html).toContain('submitted');
    expect(html).toContain('by administrator');
    // A specialist whose WhatsApp consent is missing or whose number is not a phone number is shown without a guess.
    const other = await seedExpert({ consent: false, jid: '771@lid' });
    const otherHtml = await page(`/admin/experts/${other.expert}`, alice);
    expect(otherHtml).toContain('No consent');
    expect(otherHtml).toContain('Destination ••••');
    expect(otherHtml).not.toContain('771@lid');
    expect(rowValue(otherHtml, 'Receives invitations')).toContain('No');
    // The decision forms match the status.
    expect(html).toContain(`data-path="/admin/experts/${expert}/approve"`);
    expect(html).toContain(`data-path="/admin/experts/${expert}/request-information"`);
    expect(html).toContain(`data-path="/admin/experts/${expert}/suspend"`);
    expect(html).not.toContain('/reactivate"');
    await owner.query(`UPDATE experts SET review_status='suspended' WHERE id=$1`, [expert]);
    const suspended = await page(`/admin/experts/${expert}`, alice);
    expect(suspended).toContain(`data-path="/admin/experts/${expert}/reactivate"`);
    expect(suspended).not.toContain('/approve"');
    expect(suspended).not.toContain('/suspend"');
  });
});

describe('M21.6.3 search of accounts and the actions on them', () => {
  it('finds accounts by part of the e-mail or by the exact id, shows their role and owner, and nothing private', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob.smith@example.org', 'user');
    const carol = await person('carol.100@example.org', 'user');
    const investigation = await seedInvestigation();
    await owner.query(`UPDATE investigations SET objective='PRIVATE OBJECTIVE', dossier='{"secret":"PRIVATE DOSSIER"}' WHERE id=$1`, [investigation]);
    const rows = (html: string) => [...html.matchAll(/href="\/admin\/users\/([^"]+)"/g)].map(match => decodeURIComponent(match[1]!)).sort();
    const everyone = await page('/admin/users', alice);
    expect(rows(everyone)).toEqual([alice.userId, bob.userId, carol.userId].sort());
    expect(rows(await page('/admin/users?q=SMITH', alice))).toEqual([bob.userId]);
    expect(rows(await page(`/admin/users?q=${bob.userId}`, alice))).toEqual([bob.userId]);
    expect(rows(await page('/admin/users?q=.100@', alice))).toEqual([carol.userId]);
    // A wildcard typed by the administrator is a literal character, not a pattern.
    expect(rows(await page('/admin/users?q=%25', alice))).toEqual([]);
    expect(rows(await page('/admin/users?q=_', alice))).toEqual([]);
    expect(await page('/admin/users?q=nobody', alice)).toContain('No account matches this search.');
    expect(everyone).toContain('Role: admin');
    expect(everyone).toContain('Role: user');
    for (const html of [everyone, await page(`/admin/users/${bob.userId}`, alice)]) {
      expect(html).not.toContain('PRIVATE');
      expect(html).not.toContain(token);
    }
    const domainToken = (await owner.query<{ domain_token: string }>('SELECT domain_token FROM public_owners WHERE user_id=$1', [bob.userId])).rows[0]!.domain_token;
    expect(await page(`/admin/users/${bob.userId}`, alice)).not.toContain(domainToken);
    expect((await get('/admin/users?q=x&q=y', alice)).status).toBe(400);
    expect((await get(`/admin/users?q=${'x'.repeat(255)}`, alice)).status).toBe(400);
    expect((await get(`/admin/users/${encodeURIComponent('no such/id')}`, alice)).status).toBe(404);
    expect((await get('/admin/users/missing', alice)).status).toBe(404);
  });

  async function issueKey(who: Person, label: string) {
    const response = await postJson(portal.origin, '/app/keys', { label }, { cookie: who.cookie });
    expect(response.status).toBe(201);
    return (await response.json()) as { key: { id: string }; token: string };
  }
  async function seedApp(who: Person, clientId: string, name: string) {
    await owner.query(`INSERT INTO "oauthClient"(id,"clientId",name,"redirectUris") VALUES($1,$1,$2,'["https://app.example/callback"]'::jsonb) ON CONFLICT DO NOTHING`, [clientId, name]);
    const consent = randomUUID();
    await owner.query(`INSERT INTO "oauthConsent"(id,"clientId","userId",scopes,"createdAt","updatedAt") VALUES($1,$2,$3,'["openid","offline_access"]'::jsonb,now(),now())`, [consent, clientId, who.userId]);
    const refresh = randomUUID();
    await owner.query(`INSERT INTO "oauthRefreshToken"(id,token,"clientId","userId","expiresAt","createdAt",scopes) VALUES($1,$2,$3,$4,now()+interval '1 day',now(),'["openid"]'::jsonb)`, [refresh, `r-${refresh}`, clientId, who.userId]);
    await owner.query(`INSERT INTO "oauthAccessToken"(id,token,"clientId","userId","refreshId","expiresAt","createdAt",scopes) VALUES($1,$2,$3,$4,$5,now()+interval '15 minutes',now(),'["openid"]'::jsonb)`, [randomUUID(), `a-${refresh}`, clientId, who.userId, refresh]);
    return consent;
  }

  it('deactivates an account with a justification instead of the e-mail: keys, apps and sessions go, the history stays', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org', 'user');
    const dan = await person('dan@example.org', 'user');
    const key = await issueKey(bob, 'Laptop');
    await issueKey(dan, 'Other laptop');
    await seedApp(bob, 'client-a', 'Claude');
    await seedApp(dan, 'client-a', 'Claude');
    const investigation = await seedInvestigation();
    const ownerHash = (await owner.query<{ owner_hash: string }>('SELECT owner_hash FROM investigations WHERE id=$1', [investigation])).rows[0]!.owner_hash;
    const detail = await page(`/admin/users/${bob.userId}`, alice);
    expect(detail).toContain('Laptop');
    expect(detail).toContain(`${key.token.slice(0, 9)}…`);
    expect(detail).not.toContain(key.token);
    expect(detail).toContain('Claude');
    expect(detail).toContain(`data-path="/admin/users/${bob.userId}/deactivate"`);

    const response = await act(`/admin/users/${bob.userId}/deactivate`, alice, { reason: 'Requested by the account holder by e-mail.' });
    expect(response.status).toBe(200);
    expect((await owner.query<{ off: boolean }>('SELECT disabled_at IS NOT NULL AS off FROM public_owners WHERE user_id=$1', [bob.userId])).rows[0]!.off).toBe(true);
    expect(await count('SELECT count(*) AS n FROM public_credentials c JOIN public_owners o ON o.id=c.owner_id WHERE o.user_id=$1 AND c.revoked_at IS NULL', [bob.userId])).toBe(0);
    for (const table of ['session', 'oauthConsent', 'oauthRefreshToken', 'oauthAccessToken'])
      expect(await count(`SELECT count(*) AS n FROM "${table}" WHERE "userId"=$1`, [bob.userId]), table).toBe(0);
    // Another account is untouched, and so is the consultation history.
    expect(await count('SELECT count(*) AS n FROM public_credentials c JOIN public_owners o ON o.id=c.owner_id WHERE o.user_id=$1 AND c.revoked_at IS NULL', [dan.userId])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1', [dan.userId])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM investigations WHERE owner_hash=$1', [ownerHash])).toBe(1);
    expect((await owner.query('SELECT action,target_type,target_id,justification FROM admin_audit_events')).rows)
      .toEqual([{ action: 'user_deactivated', target_type: 'user', target_id: bob.userId, justification: 'Requested by the account holder by e-mail.' }]);
    // The person's own session is gone, so their pages answer as a visitor does.
    expect((await get('/app', bob, portal)).status).toBe(302);
    expect(await page(`/admin/users/${bob.userId}`, alice)).toContain('This account is already deactivated.');
    // A second deactivation and an unknown account are refused without a trace.
    expect((await act(`/admin/users/${bob.userId}/deactivate`, alice, { reason: JUSTIFICATION })).status).toBe(404);
    expect((await act('/admin/users/missing/deactivate', alice, { reason: JUSTIFICATION })).status).toBe(404);
    expect(await audits()).toBe(1);
  });

  it('refuses to deactivate an administrator, including the one acting, and refuses without a justification', async () => {
    const alice = await person('alice@example.org');
    const carol = await person('carol@example.org');
    const bob = await person('bob@example.org', 'user');
    for (const target of [alice, carol]) {
      const response = await act(`/admin/users/${target.userId}/deactivate`, alice, { reason: JUSTIFICATION });
      expect(response.status).toBe(403);
      expect(await response.json()).toMatchObject({ error: { code: 'ADMIN_ACCOUNT_PROTECTED' } });
      expect((await owner.query<{ disabled_at: Date | null }>('SELECT disabled_at FROM public_owners WHERE user_id=$1', [target.userId])).rows[0]!.disabled_at).toBeNull();
    }
    expect(await page(`/admin/users/${carol.userId}`, alice)).toContain('An administrator account cannot be deactivated here.');
    expect(await count('SELECT count(*) AS n FROM session WHERE "userId"=$1', [alice.userId])).toBe(1);
    for (const reason of [undefined, 'short', '   ']) {
      const response = await act(`/admin/users/${bob.userId}/deactivate`, alice, reason === undefined ? {} : { reason, email: 'bob@example.org' });
      expect(response.status).toBe(400);
    }
    // The e-mail of the account is not what this action asks for: typing it does not replace the justification.
    expect((await act(`/admin/users/${bob.userId}/deactivate`, alice, { email: 'bob@example.org' })).status).toBe(400);
    expect((await owner.query<{ disabled_at: Date | null }>('SELECT disabled_at FROM public_owners WHERE user_id=$1', [bob.userId])).rows[0]!.disabled_at).toBeNull();
    expect(await audits()).toBe(0);
  });

  it('revokes one key of an account with a justification, leaving the others, and a key of another account is not found', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org', 'user');
    const dan = await person('dan@example.org', 'user');
    const first = await issueKey(bob, 'First');
    const second = await issueKey(bob, 'Second');
    const foreign = await issueKey(dan, 'Foreign');
    expect((await act(`/admin/users/${bob.userId}/keys/${first.key.id}/revoke`, alice, {})).status).toBe(400);
    expect((await act(`/admin/users/${bob.userId}/keys/${first.key.id}/revoke`, alice, { reason: JUSTIFICATION })).status).toBe(200);
    const revoked = async (id: string) => (await owner.query<{ revoked: boolean }>('SELECT revoked_at IS NOT NULL AS revoked FROM public_credentials WHERE id=$1', [id])).rows[0]!.revoked;
    expect(await revoked(first.key.id)).toBe(true);
    expect(await revoked(second.key.id)).toBe(false);
    // Another account's key through this account's address, an already revoked key and a malformed id: nothing changes.
    for (const id of [foreign.key.id, first.key.id, 'x', randomUUID()]) {
      expect((await act(`/admin/users/${bob.userId}/keys/${encodeURIComponent(id)}/revoke`, alice, { reason: JUSTIFICATION })).status, id).toBe(404);
    }
    expect(await revoked(foreign.key.id)).toBe(false);
    expect((await owner.query('SELECT action,target_type,target_id,justification,metadata FROM admin_audit_events')).rows)
      .toEqual([{ action: 'credential_revoked', target_type: 'credential', target_id: first.key.id, justification: JUSTIFICATION, metadata: { userId: bob.userId } }]);
    // The revoked key no longer lists on the account page.
    const html = await page(`/admin/users/${bob.userId}`, alice);
    expect(html).not.toContain('First');
    expect(html).toContain('Second');
  });

  it('revokes one connected application with its consent and tokens, leaving other apps and other people', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org', 'user');
    const dan = await person('dan@example.org', 'user');
    const claude = await seedApp(bob, 'client-claude', 'Claude');
    const chatgpt = await seedApp(bob, 'client-chatgpt', 'ChatGPT');
    const danClaude = await seedApp(dan, 'client-claude', 'Claude');
    expect((await act(`/admin/users/${bob.userId}/apps/${claude}/revoke`, alice, { reason: 'short' })).status).toBe(400);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE id=$1', [claude])).toBe(1);
    expect((await act(`/admin/users/${bob.userId}/apps/${claude}/revoke`, alice, { reason: JUSTIFICATION })).status).toBe(200);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE id=$1', [claude])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM "oauthRefreshToken" WHERE "userId"=$1 AND "clientId"='client-claude'`, [bob.userId])).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM "oauthAccessToken" WHERE "userId"=$1 AND "clientId"='client-claude'`, [bob.userId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE id=ANY($1)', [[chatgpt, danClaude]])).toBe(2);
    expect(await count(`SELECT count(*) AS n FROM "oauthRefreshToken" WHERE "clientId"='client-chatgpt' OR "userId"=$1`, [dan.userId])).toBe(2);
    // A consent of another person through this account, and an unknown one, are not found.
    expect((await act(`/admin/users/${bob.userId}/apps/${danClaude}/revoke`, alice, { reason: JUSTIFICATION })).status).toBe(404);
    expect((await act(`/admin/users/${bob.userId}/apps/${claude}/revoke`, alice, { reason: JUSTIFICATION })).status).toBe(404);
    expect((await owner.query('SELECT action,target_type,target_id,justification,metadata FROM admin_audit_events')).rows)
      .toEqual([{ action: 'app_revoked', target_type: 'app', target_id: claude, justification: JUSTIFICATION, metadata: { userId: bob.userId, clientId: 'client-claude' } }]);
  });

  it('never changes the role of anyone: no page offers it and a role in the request is ignored', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org', 'user');
    const roles = async () => (await owner.query<{ email: string; role: string }>('SELECT email,role FROM "user" ORDER BY email')).rows;
    const before = await roles();
    const html = await page(`/admin/users/${bob.userId}`, alice);
    expect(html).toContain('. Changed only from the command line.');
    expect(html).not.toMatch(/name="role"|data-path="[^"]*role/);
    await act(`/admin/users/${bob.userId}/keys/${randomUUID()}/revoke`, alice, { reason: JUSTIFICATION, role: 'admin' });
    await act(`/admin/users/${bob.userId}/deactivate`, alice, { reason: JUSTIFICATION, role: 'admin' });
    await act('/admin/users/' + alice.userId + '/role', alice, { role: 'user' });
    await act('/admin/users/' + bob.userId, alice, { role: 'admin' });
    expect(await roles()).toEqual(before);
    expect(before).toEqual([{ email: 'alice@example.org', role: 'admin' }, { email: 'bob@example.org', role: 'user' }]);
  });
});

// ---------------------------------------------------------------- M21.6.4
describe('M21.6.4 operation', () => {
  it('shows the counts of WhatsAppOperations.status() and nothing that identifies a destination, a message or a key', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status: 'approved' });
    await seedExpert({ status: 'suspended' });
    const investigation = await seedInvestigation();
    await invite(investigation, expert);
    const status = await new WhatsAppOperations(owner, account).status();
    expect(status.active_invitations).toBe(1);
    expect(status.pending_output).toBeGreaterThan(0);
    const html = await page('/admin/operations', alice);
    expect(rowValue(html, 'Accepting new work')).toBe('Yes');
    expect(rowValue(html, 'Open consultations')).toBe(String(status.open_calls));
    expect(rowValue(html, 'Active invitations')).toBe('1');
    expect(rowValue(html, 'Pending inbound events')).toBe(String(status.pending_input));
    expect(rowValue(html, 'Pending outbound messages')).toBe(String(status.pending_output));
    expect(rowValue(html, 'Uncertain outbound messages')).toBe(String(status.uncertain_output));
    expect(rowValue(html, 'Open financial rounds')).toBe(String(status.financial_rounds));
    expect(rowValue(html, 'Blocked notices')).toBe(String(status.blocked_notices));
    expect(rowValue(html, 'Safe to stop the worker')).toBe('No');
    expect(rowValue(html, 'Approved')).toBe('1');
    expect(rowValue(html, 'Suspended')).toBe('1');
    expect(html).not.toContain(account.namespace);
    expect(html).not.toContain(account.accountJid);
    expect(html).not.toContain('Which approach should we compare?');
  });

  it('says only what the database knows about the last activity, and never that the worker is healthy', async () => {
    const alice = await person('alice@example.org');
    const empty = await page('/admin/operations', alice);
    expect(rowValue(empty, 'Last inbound WhatsApp activity')).toBe('No inbound activity recorded.');
    await owner.query(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,content,state,processed_at,received_at)
      VALUES($1,'k1','text','m1','15550000002@s.whatsapp.net','SECRET INBOUND TEXT','processed',now(),'2026-11-16T10:30:00Z')`, [account.namespace]);
    const html = await page('/admin/operations', alice);
    expect(rowValue(html, 'Last inbound WhatsApp activity')).toContain('Last event');
    expect(html).toContain('<time datetime="2026-11-16T10:30:00.000Z">');
    expect(html).toContain('It does not say whether the worker is running.');
    expect(html).not.toMatch(/healthy|operational/i);
    expect(html).not.toContain('SECRET INBOUND TEXT');
    expect(html).not.toContain('15550000002');
    expect(await (await get('/admin/operations?lang=pt-BR', alice)).text()).toContain('Ela não diz se o worker está em execução.');
  });

  it('pauses and resumes the intake with a justification and one audit event each, and the pause blocks new invitations', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status: 'approved' });
    const investigation = await seedInvestigation();
    const accepting = async () => (await owner.query<{ accepting_work: boolean }>('SELECT accepting_work FROM whatsapp_operations')).rows[0]?.accepting_work;
    expect((await page('/admin/operations', alice))).toContain('data-accepting="false"');
    // No justification, no change.
    for (const body of [{ accepting: false }, { accepting: false, reason: 'short' }, { reason: JUSTIFICATION }, { accepting: 'no', reason: JUSTIFICATION }, { accepting: 0, reason: JUSTIFICATION }]) {
      const refused = await act('/admin/operations/accepting-work', alice, body);
      expect(refused.status, JSON.stringify(body)).toBe(400);
    }
    expect(await accepting()).toBeUndefined();
    expect(await audits()).toBe(0);

    const paused = await act('/admin/operations/accepting-work', alice, { accepting: false, reason: 'Upgrading the worker image tonight.' });
    expect(paused.status).toBe(200);
    expect(await paused.json()).toEqual({ accepting: false });
    expect(await accepting()).toBe(false);
    const html = await page('/admin/operations', alice);
    expect(rowValue(html, 'Accepting new work')).toBe('No');
    expect(html).toContain('data-accepting="true"');
    expect(html).toContain('Intake changed');
    await expect(invite(investigation, expert)).rejects.toThrow();
    expect(await count('SELECT count(*) AS n FROM whatsapp_invitations')).toBe(0);

    const resumed = await act('/admin/operations/accepting-work', alice, { accepting: true, reason: 'The new worker image is running.' });
    expect(await resumed.json()).toEqual({ accepting: true });
    expect(await accepting()).toBe(true);
    await expect(invite(investigation, expert)).resolves.toMatchObject({ status: 'awaiting_expert_acceptance' });
    expect((await owner.query('SELECT actor_user_id,action,target_type,target_id,justification,metadata FROM admin_audit_events ORDER BY created_at,id')).rows).toEqual([
      { actor_user_id: alice.userId, action: 'accepting_work_paused', target_type: 'whatsapp_account', target_id: account.namespace, justification: 'Upgrading the worker image tonight.', metadata: { accepting: false } },
      { actor_user_id: alice.userId, action: 'accepting_work_resumed', target_type: 'whatsapp_account', target_id: account.namespace, justification: 'The new worker image is running.', metadata: { accepting: true } }]);
  });

  it('changes the switch and writes its audit as one transaction', async () => {
    const alice = await person('alice@example.org');
    await owner.query(`CREATE FUNCTION fail_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit unavailable'; END $$`);
    await owner.query('CREATE TRIGGER fail_audit BEFORE INSERT ON admin_audit_events FOR EACH ROW EXECUTE FUNCTION fail_audit()');
    try {
      const response = await act('/admin/operations/accepting-work', alice, { accepting: false, reason: JUSTIFICATION });
      expect(response.status).toBe(503);
      expect(await count('SELECT count(*) AS n FROM whatsapp_operations')).toBe(0);
    } finally {
      await owner.query('DROP TRIGGER fail_audit ON admin_audit_events');
      await owner.query('DROP FUNCTION fail_audit()');
    }
  });

  it('is explicit when no WhatsApp account, or more than one, is bound', async () => {
    const alice = await person('alice@example.org');
    // The binding is immutable row by row (a trigger), so the test empties the table the way the fixtures do.
    await owner.query('TRUNCATE baileys_accounts CASCADE');
    const none = await get('/admin/operations', alice);
    expect(none.status).toBe(503);
    expect(await none.text()).toContain('No WhatsApp account is bound in the database.');
    const action = await act('/admin/operations/accepting-work', alice, { accepting: false, reason: JUSTIFICATION });
    expect(action.status).toBe(503);
    expect(await action.json()).toMatchObject({ error: { code: 'WHATSAPP_ACCOUNT_UNBOUND' } });
    await owner.query(`INSERT INTO baileys_accounts(namespace,account_jid) VALUES($1,'15550000001@s.whatsapp.net'),($2,'15550000002@s.whatsapp.net')`, [`baileys:${randomUUID()}`, `baileys:${randomUUID()}`]);
    const many = await get('/admin/operations', alice);
    expect(many.status).toBe(503);
    expect(await many.text()).toContain('More than one WhatsApp account is bound in the database.');
    expect(await audits()).toBe(0);
  });

  it('links the pre-registration runbook when its address is configured and names the file otherwise', async () => {
    const alice = await person('alice@example.org');
    const plain = await page('/admin/operations', alice);
    expect(plain).toContain('<code>docs/expert-landing.md</code>');
    expect(plain).toContain('Pre-registrations from the landing page stay on the command line.');
    const linked = await page('/admin/operations', alice, adminWithRunbook);
    expect(linked).toContain(`<a href="${RUNBOOK}" target="_blank" rel="noopener noreferrer">the pre-registration runbook</a>`);
  });
});

// ---------------------------------------------------------------- audit page and pages
describe('M21.6 the audit page', () => {
  it('lists every action newest first with its justification, target and actor, escaped, and pages a long trail', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert({ status: 'approved' });
    expect(await page('/admin/audit', alice)).toContain('No action recorded yet.');
    await act(`/admin/experts/${expert}/suspend`, alice, { reason: 'Because <script>alert(1)</script> was found.' });
    await act(`/admin/experts/${expert}/reactivate`, alice, { reason: 'It was a false alarm, reactivated.' });
    const html = await page('/admin/audit', alice);
    expect(html.indexOf('Specialist reactivated')).toBeLessThan(html.indexOf('Specialist suspended'));
    expect(html).toContain('Because &lt;script&gt;alert(1)&lt;/script&gt; was found.');
    expect(html).not.toContain('<script>alert');
    expect(html).toContain(`<code>${expert}</code>`);
    expect(html).toContain('by alice@example.org');
    for (let n = 0; n < 25; n++) await owner.query(`INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id,justification) VALUES($1,'expert_approved','expert',$2,$3)`, [alice.userId, `t${n}`, JUSTIFICATION]);
    expect((await page('/admin/audit', alice)).match(/class="row"/g)).toHaveLength(25);
    expect((await page('/admin/audit?page=2', alice)).match(/class="row"/g)).toHaveLength(2);
  });
});

describe('M21.6 the pages', () => {
  it('render in English and Portuguese under the strict CSP, with one external script, no inline script and no caching', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org', 'user');
    const { expert } = await seedExpert();
    await act(`/admin/experts/${expert}/request-information`, alice, { reason: JUSTIFICATION });
    const paths = ['/admin', '/admin/experts', `/admin/experts/${expert}`, '/admin/users', `/admin/users/${bob.userId}`, '/admin/operations', '/admin/audit'];
    for (const path of paths) {
      for (const lang of ['en', 'pt-BR'] as const) {
        const response = await get(`${path}${path.includes('?') ? '&' : '?'}lang=${lang}`, alice);
        expect(response.status, `${path} ${lang}`).toBe(200);
        expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
        expect(response.headers.get('cache-control')).toBe('no-store');
        expect(response.headers.get('content-language')).toBe(lang);
        const html = await response.text();
        expect(html).toContain(`<html lang="${lang}">`);
        expect(html.match(/<script\b/g)).toHaveLength(1);
        expect(html).toContain('<script src="/portal-assets/admin.js" defer></script>');
        expect(html).not.toMatch(/<script>|\son[a-z]+=|style=/);
        // Every message has a translation: no English key leaks into the Portuguese page.
        if (lang === 'pt-BR') {
          expect(html).toContain('Fila de revisão');
          expect(html).not.toContain('Review queue');
          expect(html).not.toContain('Sign out<');
        } else expect(html).toContain('Sign out');
      }
    }
    // Both languages of the access pages.
    expect(await (await get('/admin?lang=pt-BR', bob)).text()).toContain('Acesso negado');
    for (const asset of ['admin.js', 'accounts.css']) {
      const response = await get(`/portal-assets/${asset}`);
      expect(response.status, asset).toBe(200);
    }
    const script = await (await get('/portal-assets/admin.js')).text();
    expect(script).toContain('/admin/sign-out');
    expect(script).not.toMatch(/eval\(|innerHTML/);
  });

  it('serves the pages of a specialist who asked for information in Portuguese with the decision forms translated', async () => {
    const alice = await person('alice@example.org');
    const { expert } = await seedExpert();
    const html = await (await get(`/admin/experts/${expert}?lang=pt-BR`, alice)).text();
    for (const text of ['Aprovar', 'Pedir informação', 'Suspender', 'Justificativa (10 a 1.000 caracteres)', 'Histórico de revisão', 'Trilha de auditoria', 'Etapas', 'por especialista']) expect(html, text).toContain(text);
  });
});
