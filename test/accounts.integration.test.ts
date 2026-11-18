import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { getMigrations } from 'better-auth/db/migration';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, assertAccountDatabaseRole, installAccountDatabaseRoles, type AccountRole } from '../src/db/portal-roles.js';
import { buildPortalApp } from '../src/accounts/app.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { createAuth } from '../src/accounts/auth.js';
import { ensureOwner } from '../src/accounts/owners.js';
import { ResendMailer, type Mailer, type OutgoingEmail } from '../src/accounts/mailer.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback ACCOUNTS TEST_DATABASE_URL ending in _test required');

const ORIGIN = 'http://127.0.0.1:3101';
const SECURE_ORIGIN = 'https://portal.example';
const authConfig = (origin = ORIGIN) => ({ origin, secret: 'test-only-secret-with-at-least-32-characters-0',
  google: { clientId: 'test-google-client-id', clientSecret: 'test-google-client-secret' },
  whatsappNumber: '+15550000009', supportEmail: 'support@askhuman.test' });

class CapturingMailer implements Mailer {
  readonly sent: OutgoingEmail[] = [];
  send(email: OutgoingEmail): Promise<void> { this.sent.push(email); return Promise.resolve(); }
  link(origin = ORIGIN): string {
    const match = this.sent.at(-1)?.text.match(/https?:\/\/\S+/);
    if (!match) throw new Error('No sign-in link was sent');
    return match[0].slice(origin.length);
  }
}

let owner: DatabasePool, portal: DatabasePool, admin: DatabasePool, operator: DatabasePool;
const connections: Partial<Record<AccountRole, string>> = {};
let addressCounter = 0;
const freshAddress = () => `10.${Math.floor(addressCounter / 250)}.${addressCounter++ % 250}.1`;

async function openRoleUrls(): Promise<void> {
  for (const role of [PORTAL_ROLE, ADMIN_WEB_ROLE, ACCOUNT_OPERATOR_ROLE] as const) {
    const password = randomBytes(32).toString('hex');
    await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
    const connection = new URL(url!); connection.username = role; connection.password = password;
    connections[role] = connection.toString();
  }
}

beforeAll(async () => {
  owner = createPool(url);
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  await openRoleUrls();
  portal = createPool(connections[PORTAL_ROLE]!); admin = createPool(connections[ADMIN_WEB_ROLE]!);
  operator = createPool(connections[ACCOUNT_OPERATOR_ROLE]!);
}, 120_000);
afterAll(async () => { await Promise.all([portal?.end(), admin?.end(), operator?.end(), owner?.end()]); });
beforeEach(async () => {
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  await installAccountDatabaseRoles(owner);
});

const app = async (mailer: Mailer, options: { origin?: string; logStream?: Writable } = {}): Promise<FastifyInstance> =>
  buildPortalApp({ pool: portal, config: authConfig(options.origin), mailer, logger: false,
    ...(options.logStream ? { logStream: options.logStream } : {}) });
const post = (instance: FastifyInstance, path: string, payload: unknown, headers: Record<string, string | undefined> = {}) =>
  instance.inject({ method: 'POST', url: path, payload: JSON.stringify(payload),
    headers: Object.fromEntries(Object.entries({ origin: ORIGIN, 'content-type': 'application/json', 'x-real-ip': freshAddress(), ...headers })
      .filter(([, value]) => value !== undefined)) as Record<string, string> });
const cookieHeader = (response: { cookies: { name: string; value: string }[] }) => response.cookies.map(cookie => `${cookie.name}=${cookie.value}`).join('; ');
const setCookies = (response: { headers: Record<string, unknown> }) => [response.headers['set-cookie']].flat().join('\n');

/** Requests a link, opens it and returns the session cookie, like a person clicking the e-mail. */
async function signIn(instance: FastifyInstance, mailer: CapturingMailer, email = 'person@example.org', callbackURL = '/app') {
  const request = await post(instance, '/api/auth/sign-in/magic-link', { email, callbackURL });
  expect(request.statusCode).toBe(200);
  const verify = await instance.inject({ method: 'GET', url: mailer.link(), headers: { 'x-real-ip': freshAddress() } });
  return { verify, cookie: cookieHeader(verify) };
}
const count = async (sql: string, parameters: unknown[] = []) => Number((await owner.query<{ n: string }>(sql, parameters)).rows[0]!.n);

describe('M21.2.1 migration 031 against a scratch database', () => {
  const scratchName = 'askhuman_accounts031_test';
  let scratch: DatabasePool;
  const scratchUrl = () => { const target = new URL(url); target.pathname = `/${scratchName}`; return target.toString(); };
  beforeAll(async () => {
    await owner.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
    await owner.query(`CREATE DATABASE ${scratchName}`);
    scratch = createPool(scratchUrl());
    // Dropping the database with FORCE ends idle connections; that disconnect is expected during cleanup.
    scratch.on('error', () => undefined);
    await runMigrations(scratch);
  }, 120_000);
  afterAll(async () => { await scratch?.end(); await owner.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`); }, 60_000);

  it('creates the 13 Better Auth tables, the restricted role column and the E21 columns', async () => {
    const tables = (await scratch.query<{ table_name: string }>(`SELECT table_name FROM information_schema.tables WHERE table_schema='public'
      AND table_name IN ('user','session','account','verification','jwks','oauthClient','oauthResource','oauthClientResource',
        'oauthRefreshToken','oauthAccessToken','oauthConsent','oauthClientAssertion','rateLimit')`)).rows;
    expect(tables).toHaveLength(13);
    expect((await scratch.query("SELECT 1 FROM schema_migrations WHERE name='031_accounts.up.sql'")).rowCount).toBe(1);
    const role = (await scratch.query<{ column_default: string; is_nullable: string }>(
      `SELECT column_default,is_nullable FROM information_schema.columns WHERE table_name='user' AND column_name='role'`)).rows[0];
    expect(role).toEqual({ column_default: "'user'::text", is_nullable: 'NO' });
    await expect(scratch.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES('u1','n','a@example.org',true,'superuser')`))
      .rejects.toMatchObject({ code: '23514' });
    const columns = (await scratch.query<{ table_name: string; column_name: string }>(`SELECT table_name,column_name FROM information_schema.columns
      WHERE (table_name='public_owners' AND column_name='user_id') OR (table_name='public_credentials' AND column_name IN ('label','token_prefix','last_used_at'))`)).rows;
    expect(columns.map(row => `${row.table_name}.${row.column_name}`).sort()).toEqual(
      ['public_credentials.label', 'public_credentials.last_used_at', 'public_credentials.token_prefix', 'public_owners.user_id']);
  });

  it('matches exactly what Better Auth requires, so configuration and migration cannot diverge', async () => {
    const auth = createAuth({ pool: scratch, config: authConfig(), mailer: new CapturingMailer() });
    const plan = await getMigrations(auth.options);
    expect({ create: plan.toBeCreated, add: plan.toBeAdded }).toEqual({ create: [], add: [] });
  });

  it('protects the rollback while accounts exist and removes the schema when none do', async () => {
    const down = await readFile(new URL('../src/db/migrations/031_accounts.down.sql', import.meta.url), 'utf8');
    await scratch.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES('u1','n','a@example.org',true)`);
    await expect(scratch.query(down)).rejects.toThrow('ACCOUNTS_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN');
    expect((await scratch.query(`SELECT 1 FROM information_schema.tables WHERE table_name='user'`)).rowCount).toBe(1);
    await scratch.query('DELETE FROM "user"');
    // Migrations 032 and 033 refer to the accounts: they are rolled back first, as the order of the migrations requires.
    await scratch.query(await readFile(new URL('../src/db/migrations/033_admin_audit.down.sql', import.meta.url), 'utf8'));
    await scratch.query(await readFile(new URL('../src/db/migrations/032_expert_portal.down.sql', import.meta.url), 'utf8'));
    await scratch.query(down);
    expect((await scratch.query(`SELECT 1 FROM information_schema.tables WHERE table_name IN ('user','session','jwks','rateLimit')`)).rowCount).toBe(0);
    expect((await scratch.query(`SELECT 1 FROM information_schema.columns WHERE table_name='public_owners' AND column_name='user_id'`)).rowCount).toBe(0);
  });
});

describe('M21.2.4 account roles and startup verification', () => {
  it('gives each role exactly its grants and keeps user.role writable only by the operator role', async () => {
    for (const [pool, role] of [[portal, PORTAL_ROLE], [admin, ADMIN_WEB_ROLE], [operator, ACCOUNT_OPERATOR_ROLE]] as const)
      await expect(assertAccountDatabaseRole(pool, role)).resolves.toBeUndefined();
    await owner.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES('u1','n','a@example.org',true)`);
    await expect(portal.query(`UPDATE "user" SET role='admin'`)).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query(`INSERT INTO "user"(id,name,email,"emailVerified",role) VALUES('u2','n','b@example.org',true,'admin')`)).rejects.toMatchObject({ code: '42501' });
    // The specialist portal reads some columns of experts (M21.5); everything else stays closed.
    await expect(portal.query('SELECT wallet_address FROM experts')).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query('DELETE FROM public_owners')).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query('SELECT token_digest FROM public_credentials')).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query('UPDATE public_credentials SET expires_at=expires_at')).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query('DELETE FROM public_credentials')).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query('SELECT dossier FROM investigations')).rejects.toMatchObject({ code: '42501' });
    await expect(portal.query('UPDATE investigations SET state=state')).rejects.toMatchObject({ code: '42501' });
    await expect(admin.query(`UPDATE "user" SET name='x'`)).rejects.toMatchObject({ code: '42501' });
    await expect(admin.query('SELECT 1 FROM session')).resolves.toBeDefined();
    await expect(operator.query(`UPDATE "user" SET name='x'`)).rejects.toMatchObject({ code: '42501' });
    await expect(operator.query('SELECT 1 FROM session')).rejects.toMatchObject({ code: '42501' });
    await operator.query(`UPDATE "user" SET role='admin',"updatedAt"=now() WHERE email='a@example.org'`);
    expect((await owner.query<{ role: string }>(`SELECT role FROM "user"`)).rows[0]!.role).toBe('admin');
  });

  it.each([
    ['a table the role never reads', 'GRANT SELECT ON experts TO askhuman_portal', 'REVOKE ALL ON experts FROM askhuman_portal'],
    ['UPDATE on user.role', 'GRANT UPDATE("role") ON "user" TO askhuman_portal', 'REVOKE ALL ON "user" FROM askhuman_portal'],
    ['DELETE on public_owners', 'GRANT DELETE ON public_owners TO askhuman_portal', 'REVOKE DELETE ON public_owners FROM askhuman_portal'],
    ['TRUNCATE on session', 'GRANT TRUNCATE ON session TO askhuman_portal', 'REVOKE TRUNCATE ON session FROM askhuman_portal'],
    ['CREATE on the public schema', 'GRANT CREATE ON SCHEMA public TO askhuman_portal', 'REVOKE CREATE ON SCHEMA public FROM askhuman_portal'],
    ['the CREATEROLE attribute', 'ALTER ROLE askhuman_portal CREATEROLE', 'ALTER ROLE askhuman_portal NOCREATEROLE'],
    ['membership of another role', 'GRANT pg_read_all_data TO askhuman_portal', 'REVOKE pg_read_all_data FROM askhuman_portal'],
    ['a privilege granted to PUBLIC', 'GRANT SELECT ON experts TO PUBLIC', 'REVOKE SELECT ON experts FROM PUBLIC'],
  ])('refuses to start when the portal role holds %s (excess privilege prevents the startup)', async (_name, grant, revoke) => {
    await owner.query(grant);
    try {
      await expect(assertAccountDatabaseRole(portal, PORTAL_ROLE)).rejects.toThrow(/ACCOUNT_DATABASE_ROLE_(EXCESS_PRIVILEGE|PRIVILEGED)/);
      await expect(buildPortalApp({ pool: portal, config: authConfig(), mailer: new CapturingMailer(), logger: false }))
        .rejects.toThrow(/ACCOUNT_DATABASE_ROLE_(EXCESS_PRIVILEGE|PRIVILEGED)/);
    } finally { await owner.query(revoke); }
    await expect(assertAccountDatabaseRole(portal, PORTAL_ROLE)).resolves.toBeUndefined();
  });

  it('refuses the owner credential and a role used in place of another', async () => {
    await expect(assertAccountDatabaseRole(owner, PORTAL_ROLE)).rejects.toThrow('ACCOUNT_DATABASE_ROLE_MISMATCH');
    await expect(assertAccountDatabaseRole(admin, PORTAL_ROLE)).rejects.toThrow('ACCOUNT_DATABASE_ROLE_MISMATCH');
    await expect(buildPortalApp({ pool: owner, config: authConfig(), mailer: new CapturingMailer(), logger: false }))
      .rejects.toThrow('ACCOUNT_DATABASE_ROLE_MISMATCH');
  });
});

describe('M21.2.2 sign-in, sessions and security', () => {
  let mailer: CapturingMailer;
  let instance: FastifyInstance;
  beforeEach(async () => { await instance?.close(); mailer = new CapturingMailer(); instance = await app(mailer); });
  afterAll(async () => { await instance?.close(); });

  it('renders the sign-in page in English and Portuguese under a strict CSP without inline script', async () => {
    const english = await instance.inject({ method: 'GET', url: '/sign-in?next=%2Fapp%2Fkeys', headers: { 'accept-language': 'fr-FR' } });
    expect(english.statusCode).toBe(200);
    expect(english.headers['content-security-policy']).toBe("default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    expect(english.headers['cache-control']).toBe('no-store');
    expect(english.body).toContain('<html lang="en">');
    expect(english.body).toContain('Continue with Google');
    expect(english.body).toContain('Email me a sign-in link');
    expect(english.body).toContain('data-next="/app/keys"');
    expect(english.body.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/sign-in.js" defer>']);
    expect(english.body).not.toMatch(/\son[a-z]+=/);
    const portuguese = await instance.inject({ method: 'GET', url: '/sign-in?lang=pt-BR' });
    expect(portuguese.body).toContain('<html lang="pt-BR">');
    expect(portuguese.body).toContain('Entrar no AskHuman');
    expect(portuguese.body).toContain('Continuar com o Google');
    expect(portuguese.body).toContain('Enviar link de acesso por e-mail');
    expect(setCookies(portuguese)).toContain('askhuman_language=pt-BR');
    const negotiated = await instance.inject({ method: 'GET', url: '/sign-in', headers: { 'accept-language': 'pt-BR,pt;q=0.9' } });
    expect(negotiated.body).toContain('<html lang="pt-BR">');
  });

  it.each([
    ['an absolute URL', 'https://evil.example/steal'],
    ['a protocol-relative URL', '//evil.example/steal'],
    ['a backslash trick', '/\\evil.example'],
    ['a script URL', 'javascript:alert(1)'],
  ])('ignores %s as the sign-in next parameter (no open redirect)', async (_name, next) => {
    const page = await instance.inject({ method: 'GET', url: `/sign-in?next=${encodeURIComponent(next)}` });
    expect(page.body).toContain('data-next="/app"');
    expect(page.body).not.toContain('evil.example');
    expect(page.body).not.toContain('javascript:');
  });

  it.each([
    ['an absolute URL', 'https://evil.example/steal'],
    ['a protocol-relative URL', '//evil.example/steal'],
  ])('refuses %s as an API callback', async (_name, callbackURL) => {
    const request = await post(instance, '/api/auth/sign-in/magic-link', { email: 'person@example.org', callbackURL });
    expect(request.statusCode).toBe(400);
    expect(request.json()).toMatchObject({ code: 'INVALID_CALLBACK_URL' });
    expect(mailer.sent).toHaveLength(0);
    for (const field of ['newUserCallbackURL', 'errorCallbackURL'])
      expect((await post(instance, '/api/auth/sign-in/magic-link', { email: 'person@example.org', callbackURL: '/app', [field]: callbackURL })).statusCode).toBe(400);
    const verify = await instance.inject({ method: 'GET', url: `/api/auth/magic-link/verify?token=abc&callbackURL=${encodeURIComponent(callbackURL)}` });
    expect(verify.statusCode).toBe(400);
    const social = await post(instance, '/api/auth/sign-in/social', { provider: 'google', callbackURL });
    expect(social.statusCode).toBe(400);
  });

  it('refuses a POST without the portal origin, from another origin or cross-site', async () => {
    const body = { email: 'person@example.org', callbackURL: '/app' };
    expect((await post(instance, '/api/auth/sign-in/magic-link', body, { origin: undefined })).statusCode).toBe(403);
    const other = await post(instance, '/api/auth/sign-in/magic-link', body, { origin: 'https://evil.example' });
    expect(other.statusCode).toBe(403);
    expect(other.json()).toMatchObject({ error: { code: 'ORIGIN_FORBIDDEN' } });
    expect((await post(instance, '/api/auth/sign-in/magic-link', body, { 'sec-fetch-site': 'cross-site' })).statusCode).toBe(403);
    expect(mailer.sent).toHaveLength(0);
    expect((await post(instance, '/api/auth/sign-in/magic-link', body, { 'sec-fetch-site': 'same-origin' })).statusCode).toBe(200);
    expect(mailer.sent).toHaveLength(1);
  });

  it('signs in with a magic link, sets an HttpOnly SameSite=Lax cookie and creates the account owner', async () => {
    const { verify, cookie } = await signIn(instance, mailer, 'Person@Example.org', '/app/keys');
    expect(verify.statusCode).toBe(302);
    expect(verify.headers.location).toBe(`${ORIGIN}/app/keys`);
    const header = setCookies(verify);
    expect(header).toMatch(/HttpOnly/);
    expect(header).toMatch(/SameSite=Lax/);
    expect(header).not.toMatch(/Secure/);
    expect(mailer.sent[0]).toMatchObject({ to: 'Person@Example.org', subject: 'Your AskHuman sign-in link' });
    expect(await count('SELECT count(*) AS n FROM "user" WHERE email=$1 AND role=$2 AND "emailVerified"', ['person@example.org', 'user'])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM public_owners o JOIN "user" u ON u.id=o.user_id')).toBe(1);
    const page = await instance.inject({ method: 'GET', url: '/sign-in', headers: { cookie } });
    expect(page.body).toContain('You are signed in as person@example.org.');
    expect(page.body).toContain('id="sign-out"');
  });

  it('marks cookies Secure behind an HTTPS origin', async () => {
    const secureMailer = new CapturingMailer();
    const secure = await app(secureMailer, { origin: SECURE_ORIGIN });
    try {
      const request = await secure.inject({ method: 'POST', url: '/api/auth/sign-in/magic-link', payload: JSON.stringify({ email: 'secure@example.org', callbackURL: '/app' }),
        headers: { origin: SECURE_ORIGIN, 'content-type': 'application/json', 'x-real-ip': freshAddress() } });
      expect(request.statusCode).toBe(200);
      const verify = await secure.inject({ method: 'GET', url: secureMailer.link(SECURE_ORIGIN), headers: { 'x-real-ip': freshAddress() } });
      const header = setCookies(verify);
      expect(header).toContain('__Secure-askhuman.session_token=');
      expect(header).toMatch(/; Secure/);
      expect(header).toMatch(/HttpOnly/);
      expect(header).toMatch(/SameSite=Lax/);
      expect(verify.headers['strict-transport-security']).toBeDefined();
    } finally { await secure.close(); }
  });

  it('expires the magic link after 10 minutes', async () => {
    await post(instance, '/api/auth/sign-in/magic-link', { email: 'late@example.org', callbackURL: '/app' });
    const lifetime = await owner.query<{ seconds: number }>(
      `SELECT EXTRACT(EPOCH FROM ("expiresAt" - "createdAt"))::float AS seconds FROM verification WHERE identifier LIKE 'magic-link:%'`);
    expect(lifetime.rows[0]!.seconds).toBeGreaterThan(595);
    expect(lifetime.rows[0]!.seconds).toBeLessThanOrEqual(600);
    await owner.query(`UPDATE verification SET "expiresAt" = now() - interval '1 second' WHERE identifier LIKE 'magic-link:%'`);
    const verify = await instance.inject({ method: 'GET', url: mailer.link(), headers: { 'x-real-ip': freshAddress() } });
    expect(verify.statusCode).toBe(302);
    expect(new URL(verify.headers.location as string).searchParams.get('error')).toBe('INVALID_TOKEN');
    expect(verify.cookies).toHaveLength(0);
    expect(await count('SELECT count(*) AS n FROM session')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "user"')).toBe(0);
  });

  it('does not accept the magic link a second time and explains the failure on the sign-in page', async () => {
    const request = { email: 'once@example.org', callbackURL: '/app', errorCallbackURL: '/sign-in?next=%2Fapp' };
    expect((await post(instance, '/api/auth/sign-in/magic-link', request)).statusCode).toBe(200);
    const first = await instance.inject({ method: 'GET', url: mailer.link(), headers: { 'x-real-ip': freshAddress() } });
    expect(first.cookies).toHaveLength(1);
    const second = await instance.inject({ method: 'GET', url: mailer.link(), headers: { 'x-real-ip': freshAddress() } });
    expect(second.statusCode).toBe(302);
    expect(second.cookies).toHaveLength(0);
    const target = new URL(second.headers.location as string);
    expect(target.pathname).toBe('/sign-in');
    expect(target.searchParams.get('error')).toBe('INVALID_TOKEN');
    expect(await count('SELECT count(*) AS n FROM session')).toBe(1);
    const page = await instance.inject({ method: 'GET', url: `${target.pathname}${target.search}` });
    expect(page.body).toContain('This sign-in link is invalid, expired or already used. Request a new one.');
    const unknown = await instance.inject({ method: 'GET', url: '/sign-in?error=%3Cscript%3Ealert(1)%3C%2Fscript%3E' });
    expect(unknown.body).toContain('Sign-in failed. Please try again.');
    expect(unknown.body).not.toContain('<script>alert');
  });

  it('does not accept role as input from profile updates or sign-up, and keeps users as user', async () => {
    const { cookie } = await signIn(instance, mailer, 'member@example.org');
    const escalate = await post(instance, '/api/auth/update-user', { role: 'admin' }, { cookie });
    expect(escalate.statusCode).toBe(400);
    expect(escalate.json()).toMatchObject({ code: 'FIELD_NOT_ALLOWED' });
    const rename = await post(instance, '/api/auth/update-user', { name: 'New Name' }, { cookie });
    expect(rename.statusCode).toBe(200);
    const signUp = await post(instance, '/api/auth/sign-up/email', { email: 'rogue@example.org', password: 'password-123456', name: 'Rogue', role: 'admin' });
    expect(signUp.statusCode).toBe(400);
    // A role smuggled into the magic-link request is ignored by the schema; the new account is a plain user.
    await post(instance, '/api/auth/sign-in/magic-link', { email: 'smuggler@example.org', callbackURL: '/app', role: 'admin', metadata: { role: 'admin' } });
    await instance.inject({ method: 'GET', url: mailer.link(), headers: { 'x-real-ip': freshAddress() } });
    const roles = (await owner.query<{ email: string; role: string; name: string }>('SELECT email,role,name FROM "user" ORDER BY email')).rows;
    expect(roles).toEqual([
      { email: 'member@example.org', role: 'user', name: 'New Name' },
      { email: 'smuggler@example.org', role: 'user', name: '' },
    ]);
  });

  it('creates exactly one owner per account across repeated sign-ins and concurrent calls', async () => {
    await signIn(instance, mailer, 'repeat@example.org');
    await signIn(instance, mailer, 'repeat@example.org');
    await signIn(instance, mailer, 'repeat@example.org');
    const userId = (await owner.query<{ id: string }>(`SELECT id FROM "user" WHERE email='repeat@example.org'`)).rows[0]!.id;
    expect(await count('SELECT count(*) AS n FROM public_owners WHERE user_id=$1', [userId])).toBe(1);
    const results = await Promise.all(Array.from({ length: 25 }, () => ensureOwner(portal, userId)));
    expect(new Set(results.map(result => result.id)).size).toBe(1);
    expect(new Set(results.map(result => result.domainToken)).size).toBe(1);
    expect(await count('SELECT count(*) AS n FROM public_owners WHERE user_id=$1', [userId])).toBe(1);
    expect(results[0]!.disabled).toBe(false);
    await owner.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES('u-race','n','race@example.org',true)`);
    await Promise.all(Array.from({ length: 25 }, () => ensureOwner(portal, 'u-race')));
    expect(await count('SELECT count(*) AS n FROM public_owners WHERE user_id=$1', ['u-race'])).toBe(1);
    await expect(ensureOwner(portal, 'missing-account')).rejects.toMatchObject({ code: '23503' });
  });

  it('answers explicitly when the e-mail provider fails (HTTP 500 or no connection) and never reports a link as sent', async () => {
    const rejected = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"message":"internal"}', { status: 500 })));
    const failing = await app(new ResendMailer('re_test_key', 'AskHuman <login@example.org>', rejected));
    try {
      const response = await post(failing, '/api/auth/sign-in/magic-link', { email: 'person@example.org', callbackURL: '/app' });
      expect(response.statusCode).toBe(502);
      expect(response.json()).toMatchObject({ code: 'EMAIL_DELIVERY_FAILED' });
      expect(rejected).toHaveBeenCalledOnce();
      const [target, init] = rejected.mock.calls[0]!;
      expect(target).toBe('https://api.resend.com/emails');
      expect((init!.headers as Record<string, string>).authorization).toBe('Bearer re_test_key');
      expect(JSON.parse(init!.body as string)).toMatchObject({ from: 'AskHuman <login@example.org>', to: ['person@example.org'] });
    } finally { await failing.close(); }
    const offline = await app(new ResendMailer('re_test_key', 'login@example.org', () => Promise.reject(new TypeError('fetch failed'))));
    try {
      const response = await post(offline, '/api/auth/sign-in/magic-link', { email: 'person@example.org', callbackURL: '/app' });
      expect(response.statusCode).toBe(502);
      expect(response.json()).toMatchObject({ code: 'EMAIL_DELIVERY_FAILED' });
    } finally { await offline.close(); }
    const accepted = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"id":"1"}', { status: 200 })));
    const working = await app(new ResendMailer('re_test_key', 'login@example.org', accepted));
    try {
      expect((await post(working, '/api/auth/sign-in/magic-link', { email: 'person@example.org', callbackURL: '/app' })).statusCode).toBe(200);
    } finally { await working.close(); }
  });

  it('keeps rate limits in the database and answers 429 after the magic-link allowance', async () => {
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1)
      statuses.push((await post(instance, '/api/auth/sign-in/magic-link', { email: `limit${attempt}@example.org`, callbackURL: '/app' }, { 'x-real-ip': '203.0.113.9' })).statusCode);
    expect(statuses.slice(0, 5)).toEqual([200, 200, 200, 200, 200]);
    expect(statuses.slice(5)).toEqual([429, 429, 429]);
    expect(await count(`SELECT count(*) AS n FROM "rateLimit" WHERE key LIKE '203.0.113.9%'`)).toBeGreaterThan(0);
    expect(mailer.sent).toHaveLength(5);
    const other = await post(instance, '/api/auth/sign-in/magic-link', { email: 'other@example.org', callbackURL: '/app' }, { 'x-real-ip': '203.0.113.10' });
    expect(other.statusCode).toBe(200);
  });

  it('starts Google sign-in by building the authorization URL only, with no network call', async () => {
    const network = vi.spyOn(globalThis, 'fetch');
    try {
      const response = await post(instance, '/api/auth/sign-in/social', { provider: 'google', callbackURL: '/app' });
      expect(response.statusCode).toBe(200);
      const { url: authorizationUrl, redirect } = response.json<{ url: string; redirect: boolean }>();
      expect(redirect).toBe(true);
      const authorization = new URL(authorizationUrl);
      expect(authorization.origin + authorization.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
      expect(authorization.searchParams.get('client_id')).toBe('test-google-client-id');
      expect(authorization.searchParams.get('redirect_uri')).toBe(`${ORIGIN}/api/auth/callback/google`);
      expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
      expect(authorization.searchParams.get('state')).toBeTruthy();
      expect(authorization.searchParams.get('scope')).toContain('email');
      expect(setCookies(response)).toMatch(/askhuman\.state=.*HttpOnly.*SameSite=Lax/);
      expect(network).not.toHaveBeenCalled();
    } finally { network.mockRestore(); }
  });

  it('signs out by deleting the session and clearing the cookie', async () => {
    const { cookie } = await signIn(instance, mailer, 'leaving@example.org');
    expect(await count('SELECT count(*) AS n FROM session')).toBe(1);
    const crossSite = await post(instance, '/api/auth/sign-out', {}, { cookie, origin: 'https://evil.example' });
    expect(crossSite.statusCode).toBe(403);
    expect(await count('SELECT count(*) AS n FROM session')).toBe(1);
    const response = await post(instance, '/api/auth/sign-out', {}, { cookie });
    expect(response.statusCode).toBe(200);
    expect(setCookies(response)).toMatch(/askhuman\.session_token=;.*Max-Age=0/);
    expect(await count('SELECT count(*) AS n FROM session')).toBe(0);
    const page = await instance.inject({ method: 'GET', url: '/sign-in', headers: { cookie } });
    expect(page.body).not.toContain('You are signed in');
    expect(page.body).toContain('id="google"');
  });

  it('serves the bundled sign-in script and stylesheet built by the portal build step', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'askhuman-portal-assets-'));
    const served = await buildPortalApp({ pool: portal, config: authConfig(), mailer: mailer, logger: false, assets: pathToFileURL(`${directory}/`) });
    try {
      await buildAccountAssets(directory);
      const script = await served.inject({ method: 'GET', url: '/portal-assets/sign-in.js' });
      expect(script.statusCode).toBe(200);
      expect(script.headers['content-type']).toContain('application/javascript');
      expect(script.body).toContain('/sign-in/magic-link');
      expect(script.body).not.toMatch(/\beval\(|new Function/);
      const style = await served.inject({ method: 'GET', url: '/portal-assets/accounts.css' });
      expect(style.statusCode).toBe(200);
      expect(style.headers['content-type']).toContain('text/css');
      expect((await served.inject({ method: 'GET', url: '/portal-assets/other.js' })).statusCode).toBe(404);
    } finally { await served.close(); await rm(directory, { recursive: true, force: true }); }
  });

  it('serves the authorization-server and protected-resource discovery, JWKS and no session-token endpoint', async () => {
    const resource = await instance.inject({ method: 'GET', url: '/.well-known/oauth-protected-resource/mcp' });
    expect(resource.statusCode).toBe(200);
    expect(resource.json()).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [`${ORIGIN}/api/auth`] });
    const server = await instance.inject({ method: 'GET', url: '/.well-known/oauth-authorization-server/api/auth' });
    expect(server.statusCode).toBe(200);
    expect(server.json()).toMatchObject({ issuer: `${ORIGIN}/api/auth`, code_challenge_methods_supported: ['S256'] });
    expect((await instance.inject({ method: 'GET', url: '/api/auth/jwks' })).statusCode).toBe(200);
    const { cookie } = await signIn(instance, mailer, 'token@example.org');
    expect((await instance.inject({ method: 'GET', url: '/api/auth/token', headers: { cookie } })).statusCode).toBe(404);
    expect((await instance.inject({ method: 'POST', url: '/.well-known/oauth-protected-resource', headers: { origin: ORIGIN } })).statusCode).toBe(404);
  });

  it('starts without OAuth seeding errors and keeps tokens, e-mail addresses and cookies out of logs', async () => {
    const lines: string[] = [];
    const stream = new Writable({ write(chunk, _encoding, done) { lines.push(String(chunk)); done(); } });
    const consoleOutput: string[] = [];
    const spies = (['error', 'warn', 'log', 'info'] as const).map(method => vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => { consoleOutput.push(parts.map(String).join(' ')); }));
    const logged = new CapturingMailer();
    const watched = await app(logged, { logStream: stream });
    try {
      const { cookie } = await signIn(watched, logged, 'private.person@example.org');
      await watched.inject({ method: 'GET', url: '/api/auth/magic-link/verify?token=wrong-token-value&callbackURL=%2Fapp' });
      await post(watched, '/api/auth/sign-in/magic-link', { email: 'private.person@example.org', callbackURL: 'https://evil.example' });
      const failing = await app(new ResendMailer('re_secret_key_value', 'login@example.org', () => Promise.resolve(new Response('{}', { status: 500 }))), { logStream: stream });
      try { await post(failing, '/api/auth/sign-in/magic-link', { email: 'private.person@example.org', callbackURL: '/app' }); } finally { await failing.close(); }
      const everything = [...lines, ...consoleOutput].join('\n');
      const token = logged.sent[0]!.text.match(/token=([^&\s]+)/)![1]!;
      for (const secret of ['private.person@example.org', token, cookie.split('=')[1]!.slice(0, 20), 'wrong-token-value', 're_secret_key_value'])
        expect(everything).not.toContain(secret);
      expect(everything).not.toMatch(/could not seed/);
    } finally { spies.forEach(spy => spy.mockRestore()); await watched.close(); }
  });
});

describe('M21.2.3 the operator CLI', () => {
  const cli = (args: string[], databaseUrl: string | undefined = connections[ACCOUNT_OPERATOR_ROLE]) => {
    const environment: NodeJS.ProcessEnv = { ...process.env };
    delete environment.ACCOUNT_OPERATOR_DATABASE_URL;
    if (databaseUrl) environment.ACCOUNT_OPERATOR_DATABASE_URL = databaseUrl;
    return execFileSync(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'scripts/admin-role.ts', ...args],
      { windowsHide: true, encoding: 'utf8', env: environment, stdio: ['ignore', 'pipe', 'pipe'] });
  };
  const failure = (args: string[], databaseUrl?: string) => {
    try { cli(args, databaseUrl); } catch (error) { return (error as { stderr: string }).stderr.trim(); }
    throw new Error('The CLI was expected to fail');
  };

  it('grants and revokes admin only through the operator CLI, changing nothing else', async () => {
    await owner.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES('u1','Ana','ana@example.org',true),('u2','Bob','bob@example.org',true)`);
    const snapshot = `SELECT id,name,email,"emailVerified",image,"createdAt" FROM "user" ORDER BY id`;
    const before = (await owner.query(snapshot)).rows;
    expect(cli(['grant', 'Ana@Example.org']).trim()).toBe('ADMIN_ROLE_GRANTED');
    expect((await owner.query(`SELECT email,role FROM "user" ORDER BY email`)).rows).toEqual([
      { email: 'ana@example.org', role: 'admin' }, { email: 'bob@example.org', role: 'user' }]);
    expect((await owner.query(snapshot)).rows).toEqual(before);
    expect(cli(['revoke', 'ana@example.org']).trim()).toBe('ADMIN_ROLE_REVOKED');
    expect((await owner.query(`SELECT role FROM "user" WHERE email='ana@example.org'`)).rows[0]).toEqual({ role: 'user' });
  });

  it('fails explicitly for an unknown account, missing arguments or a connection that is not the operator role', () => {
    expect(failure(['grant', 'nobody@example.org'])).toBe('ACCOUNT_NOT_FOUND');
    expect(failure(['grant'])).toBe('ADMIN_ROLE_ARGUMENTS_INVALID');
    expect(failure(['grant', 'not-an-email'])).toBe('ADMIN_ROLE_ARGUMENTS_INVALID');
    expect(failure(['promote', 'ana@example.org'])).toBe('ADMIN_ROLE_ARGUMENTS_INVALID');
    expect(failure(['grant', 'ana@example.org'], connections[PORTAL_ROLE])).toBe('ACCOUNT_OPERATOR_DATABASE_REQUIRED');
    expect(failure(['grant', 'ana@example.org'], url)).toBe('ACCOUNT_OPERATOR_DATABASE_REQUIRED');
    expect(failure(['grant', 'ana@example.org'], 'not a url')).toBe('ACCOUNT_OPERATOR_DATABASE_REQUIRED');
  });

  it('refuses the CLI when the operator role holds more than its list', async () => {
    await owner.query('GRANT SELECT ON session TO askhuman_account_operator');
    try { expect(failure(['grant', 'ana@example.org'])).toMatch(/^ACCOUNT_DATABASE_ROLE_EXCESS_PRIVILEGE/); }
    finally { await owner.query('REVOKE SELECT ON session FROM askhuman_account_operator'); }
  });
});
