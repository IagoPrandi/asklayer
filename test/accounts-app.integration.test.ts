import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { CREDENTIAL_LIFETIME_DAYS, issuePublicCredential } from '../src/runtime/public-identity.js';
import { createPublicMcpFunction } from '../src/runtime/public-mcp.js';
import { MAX_ACTIVE_KEYS, issueAccountKey } from '../src/accounts/keys.js';
import { ACCESS_TOKEN_LIFETIME_SECONDS } from '../src/accounts/auth.js';
import { CapturingMailer, approveInBrowser, freshAddress, navigate, pkce, postJson, signInWithLink, startPortal, type RunningPortal } from './helpers/portal-server.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback ACCOUNTS APP TEST_DATABASE_URL ending in _test required');

const REDIRECT = 'http://127.0.0.1:9/callback';
const SCOPE = 'openid profile email offline_access';
const IN_WINDOW = new Date('2026-11-15T15:00:00Z'); // 12:00 in America/Sao_Paulo
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
let owner: DatabasePool, api: DatabasePool, portalPool: DatabasePool;
let apiUrl: string;
let portal: RunningPortal;
let mailer: CapturingMailer;
let assetsDirectory: string;
const closers: (() => Promise<void>)[] = [];

const roleUrl = async (role: string) => {
  const password = randomBytes(32).toString('hex');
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
  apiUrl = await roleUrl(FREE_API_ROLE);
  api = track(createPool(apiUrl));
  portalPool = track(createPool(await roleUrl(PORTAL_ROLE)));
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  assetsDirectory = await mkdtemp(join(tmpdir(), 'askhuman-app-assets-'));
  await buildAccountAssets(assetsDirectory);
  mailer = new CapturingMailer();
  portal = await startPortal({ pool: portalPool, mailer, assets: pathToFileURL(`${assetsDirectory}/`) });
}, 120_000);
afterAll(async () => {
  for (const close of closers.splice(0)) await close();
  await portal?.close();
  await Promise.all([api?.end(), portalPool?.end(), owner?.end()]);
  if (assetsDirectory) await rm(assetsDirectory, { recursive: true, force: true });
});
beforeEach(async () => {
  await owner.query('TRUNCATE "user","verification","rateLimit",public_request_limits,experts,investigations,baileys_accounts CASCADE');
  await installAccountDatabaseRoles(owner);
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
}, 60_000);

// ---------------------------------------------------------------- helpers
const mcpService = () => {
  const app = createPublicMcpFunction({ now: () => IN_WINDOW, env: { FREE_API_DATABASE_URL: apiUrl, PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
    WHATSAPP_ACCOUNT_NAMESPACE: account.namespace, WHATSAPP_ACCOUNT_JID: account.accountJid, PORTAL_ORIGIN: portal.origin } });
  closers.push(() => app.close());
  return app;
};
let mcp: ReturnType<typeof mcpService>;
beforeAll(() => { mcp = mcpService(); });
const rpc = (method: string, params: Record<string, unknown> = {}) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
const call = (name: string, args: Record<string, unknown> = {}) => rpc('tools/call', { name, arguments: args });
/** Status of a `get_service_status` call: 200 when the credential is accepted, 401 when it is not. */
const mcpStatus = async (token: string): Promise<number> => (await mcp.fetch(new Request('https://mcp.test/mcp', { method: 'POST',
  headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` }, body: call('get_service_status') }))).status;
const investigationInput = (objective: string) => ({ requestId: randomUUID(), objective, deliverable: 'A recommendation',
  plan: ['Ask a specialist'], completionCriteria: ['A confirmed answer'], maxRounds: 2, maxWaitSeconds: 300 });
async function createInvestigation(token: string, objective: string): Promise<void> {
  const response = await mcp.fetch(new Request('https://mcp.test/mcp', { method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: `Bearer ${token}` },
    body: call('create_investigation', investigationInput(objective)) }));
  const body = await response.json() as { result?: { isError?: boolean } };
  expect(response.status).toBe(200);
  expect(body.result?.isError).not.toBe(true);
}

type Person = { email: string; cookie: string; userId: string; ownerId: string; domainToken: string };
/** A signed-in person exactly as a browser gets one: a magic link opened, the session cookie kept. */
async function person(email: string): Promise<Person> {
  const { cookie } = await signInWithLink(portal, mailer, email);
  const row = (await owner.query<{ user_id: string; id: string; domain_token: string }>(
    'SELECT o.user_id,o.id,o.domain_token FROM public_owners o JOIN "user" u ON u.id=o.user_id WHERE u.email=$1', [email])).rows[0]!;
  return { email, cookie, userId: row.user_id, ownerId: row.id, domainToken: row.domain_token };
}
const get = (path: string, cookie?: string, headers: Record<string, string> = {}) => fetch(`${portal.origin}${path}`, { redirect: 'manual',
  headers: { 'x-real-ip': freshAddress(), ...(cookie ? { cookie } : {}), ...headers } });
const act = (path: string, cookie: string, payload: unknown = {}, headers: Record<string, string> = {}) => postJson(portal.origin, path, payload, { cookie, ...headers });
type Created = { status: number; token: string; id: string; prefix: string; code: string | undefined };
async function createKey(who: Person, label = 'Laptop'): Promise<Created> {
  const response = await act('/app/keys', who.cookie, { label });
  const body = await response.json() as { token?: string; key?: { id: string; prefix: string }; error?: { code: string } };
  return { status: response.status, token: body.token ?? '', id: body.key?.id ?? '', prefix: body.key?.prefix ?? '', code: body.error?.code };
}
const count = async (sql: string, parameters: unknown[] = []) => Number((await owner.query<{ n: string }>(sql, parameters)).rows[0]!.n);

/** A real OAuth connection of `who`: dynamic registration, PKCE, browser approval and the code exchange, as an MCP client does. */
async function connectApp(email: string, name: string, existingClientId?: string) {
  const registration = existingClientId ? { client_id: existingClientId } : await (await fetch(`${portal.origin}/api/auth/oauth2/register`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress() },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: name, token_endpoint_auth_method: 'none' }) })).json() as { client_id: string };
  const { verifier, challenge } = pkce();
  const authorization = new URL(`${portal.origin}/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: registration.client_id,
    redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: SCOPE, resource: `${portal.origin}/mcp` })}`);
  const code = (await approveInBrowser(portal, mailer, authorization, email)).searchParams.get('code')!;
  const exchanged = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: registration.client_id,
    code_verifier: verifier, resource: `${portal.origin}/mcp` });
  const tokens = await exchanged.json() as { access_token: string; refresh_token: string };
  return { clientId: registration.client_id, authorization, accessToken: tokens.access_token, refreshToken: tokens.refresh_token };
}
const tokenRequest = (form: Record<string, string>, address = freshAddress()) => fetch(`${portal.origin}/api/auth/oauth2/token`, { method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': address }, body: new URLSearchParams(form) });
const refresh = (clientId: string, refreshToken: string) => tokenRequest({ grant_type: 'refresh_token', refresh_token: refreshToken, client_id: clientId, resource: `${portal.origin}/mcp` });
const consentFor = async (who: Person) => (await owner.query<{ id: string; clientId: string }>('SELECT "id","clientId" FROM "oauthConsent" WHERE "userId"=$1 ORDER BY "createdAt"', [who.userId])).rows;

// ---------------------------------------------------------------- access
describe('M21.4.1 /app requires a session and defends its actions', () => {
  const pages = ['/app', '/app/keys', '/app/apps', '/app/activity', '/app/account'];

  it.each(pages)('redirects %s to sign-in without a session', async path => {
    const response = await navigate(`${portal.origin}${path}`);
    expect(response.status).toBe(302);
    expect(response.location).toBe(`/sign-in?next=${encodeURIComponent(path)}`);
    expect(response.body).toBe('');
  });

  it('answers 401 to every action without a session and creates nothing', async () => {
    for (const path of ['/app/keys', `/app/keys/${randomUUID()}/revoke`, `/app/apps/${randomUUID()}/revoke`, '/app/account/deactivate']) {
      const response = await postJson(portal.origin, path, { label: 'x', email: 'a@example.org' });
      expect(response.status, path).toBe(401);
    }
    expect(await count('SELECT count(*) AS n FROM public_credentials')).toBe(0);
  });

  it('refuses every POST without the portal Origin, from another origin or cross-site, and one that is not JSON', async () => {
    const alice = await person('alice@example.org');
    const { id } = await createKey(alice, 'first');
    const targets: [string, unknown][] = [['/app/keys', { label: 'x' }], [`/app/keys/${id}/revoke`, {}], [`/app/apps/${randomUUID()}/revoke`, {}],
      ['/app/account/deactivate', { email: alice.email }]];
    for (const [path, payload] of targets) {
      const base: Record<string, string> = { 'content-type': 'application/json', cookie: alice.cookie, 'x-real-ip': freshAddress() };
      for (const headers of [base, { ...base, origin: 'https://evil.example' }, { ...base, origin: 'null' },
        { ...base, origin: portal.origin, 'sec-fetch-site': 'cross-site' }]) {
        const response = await fetch(`${portal.origin}${path}`, { method: 'POST', headers, body: JSON.stringify(payload) });
        expect(response.status, `${path} ${headers.origin ?? 'no origin'}`).toBe(403);
      }
      // The right Origin is not enough for a body that is not JSON (a classic form post).
      const form = await fetch(`${portal.origin}${path}`, { method: 'POST', body: 'label=x',
        headers: { 'content-type': 'application/x-www-form-urlencoded', origin: portal.origin, cookie: alice.cookie, 'x-real-ip': freshAddress() } });
      expect(form.status, path).toBe(415);
      // Fastify parses text/plain too, and a cross-site page can send it as a simple request: the action still refuses it.
      const plain = await fetch(`${portal.origin}${path}`, { method: 'POST', body: '{}',
        headers: { 'content-type': 'text/plain', origin: portal.origin, cookie: alice.cookie, 'x-real-ip': freshAddress() } });
      expect(plain.status, path).toBe(415);
    }
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE revoked_at IS NULL')).toBe(1);
    expect((await owner.query<{ disabled_at: Date | null }>('SELECT disabled_at FROM public_owners WHERE id=$1', [alice.ownerId])).rows[0]!.disabled_at).toBeNull();
  });

  it('renders each page for a signed-in person under the strict CSP, in English and in Portuguese', async () => {
    const alice = await person('alice@example.org');
    for (const path of pages) {
      const en = await get(path, alice.cookie, { 'accept-language': 'en' });
      const html = await en.text();
      expect(en.status, path).toBe(200);
      expect(en.headers.get('content-security-policy')).toContain("script-src 'self'");
      expect(en.headers.get('content-security-policy')).not.toContain('unsafe-inline');
      expect(en.headers.get('cache-control')).toBe('no-store');
      expect(html).toContain('<html lang="en">');
      expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/app.js" defer>']);
      const pt = await get(`${path}${path === '/app/activity' ? '?page=1&' : '?'}lang=pt-BR`, alice.cookie);
      const portuguese = await pt.text();
      expect(pt.status, path).toBe(200);
      expect(portuguese).toContain('<html lang="pt-BR">');
      expect(pt.headers.get('set-cookie')).toContain('pt-BR');
    }
    const connect = await (await get('/app', alice.cookie)).text();
    expect(connect).toContain(`<pre id="address"><code>${portal.origin}/mcp</code></pre>`);
    expect(connect).toContain('alt="AskHuman"');
    expect(connect).not.toContain('/app/keys');
    const codex = await (await get('/app?client=codex&lang=en', alice.cookie)).text();
    expect(codex).toContain(`codex mcp add askhuman --url ${portal.origin}/mcp`);
    expect(codex).not.toContain('Add custom connector');
    expect(await (await get('/app/account', alice.cookie)).text()).toContain('alice@example.org');
  });

  it('serves the bundled /app script with the portal assets', async () => {
    const script = await get('/portal-assets/app.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('application/javascript');
    expect(await script.text()).toContain('/app/keys');
  });

  it('refuses an invalid activity page and a write to the read-only list', async () => {
    const alice = await person('alice@example.org');
    for (const page of ['0', '-1', 'abc', '1.5', '99999999']) expect((await get(`/app/activity?page=${page}`, alice.cookie)).status, page).toBe(400);
    expect((await act('/app/activity', alice.cookie, {})).status).toBe(404);
  });
});

// ---------------------------------------------------------------- keys
describe('M21.4.2 API keys', () => {
  it('creates a key that works in /mcp, shows it once, stores only its digest and fails after revocation', async () => {
    const alice = await person('alice@example.org');
    const created = await createKey(alice, '  Laptop  ');
    expect(created.status).toBe(201);
    expect(created.token).toMatch(/^ah_[A-Za-z0-9_-]{43}$/);
    expect(created.prefix).toBe(created.token.slice(0, 9));
    expect(await mcpStatus(created.token)).toBe(200);

    const stored = (await owner.query<{ token_digest: string; label: string; token_prefix: string; owner_id: string; expires_at: Date; created_at: Date }>(
      'SELECT token_digest,label,token_prefix,owner_id,expires_at,created_at FROM public_credentials WHERE id=$1', [created.id])).rows[0]!;
    expect(stored.token_digest).toBe(sha256(created.token));
    expect(stored.label).toBe('Laptop');
    expect(stored.token_prefix).toBe(created.prefix);
    expect(stored.owner_id).toBe(alice.ownerId);
    expect(Math.round((stored.expires_at.getTime() - stored.created_at.getTime()) / 86_400_000)).toBe(CREDENTIAL_LIFETIME_DAYS);
    expect((await owner.query<{ n: string }>('SELECT count(*) AS n FROM public_credentials WHERE token_digest=$1 OR token_prefix=$1 OR label=$1', [created.token])).rows[0]!.n).toBe('0');

    // Exactly once: no later page or list carries the secret, only its prefix.
    for (const path of ['/app', '/app/keys', '/app/account']) {
      const html = await (await get(path, alice.cookie)).text();
      expect(html, path).not.toContain(created.token);
    }
    const list = await (await get('/app/keys', alice.cookie)).text();
    expect(list).toContain('Laptop');
    expect(list).toContain(`${created.prefix}…`);
    expect(list).toContain('Last used');

    const revoked = await act(`/app/keys/${created.id}/revoke`, alice.cookie);
    expect(revoked.status).toBe(200);
    expect(await mcpStatus(created.token)).toBe(401);
    expect(await (await get('/app/keys', alice.cookie)).text()).not.toContain(`${created.prefix}…`);
    expect((await act(`/app/keys/${created.id}/revoke`, alice.cookie)).status).toBe(404);
  });

  it('issues several keys without revoking the others, unlike the operator path', async () => {
    const alice = await person('alice@example.org');
    const first = await createKey(alice, 'one');
    const second = await createKey(alice, 'two');
    expect(first.token).not.toBe(second.token);
    expect(await mcpStatus(first.token)).toBe(200);
    expect(await mcpStatus(second.token)).toBe(200);
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [alice.ownerId])).toBe(2);
    await act(`/app/keys/${first.id}/revoke`, alice.cookie);
    expect(await mcpStatus(first.token)).toBe(401);
    expect(await mcpStatus(second.token)).toBe(200);
  });

  it('validates the label (1 to 60 characters) and stores nothing otherwise', async () => {
    const alice = await person('alice@example.org');
    for (const label of ['', '   ', 'a'.repeat(61), 'tab\there', 5, null]) {
      const created = await createKey(alice, label as string);
      expect(created.status, String(label)).toBe(400);
      expect(created.code).toBe('API_KEY_LABEL_INVALID');
    }
    expect((await act('/app/keys', alice.cookie, {})).status).toBe(400);
    expect(await count('SELECT count(*) AS n FROM public_credentials')).toBe(0);
    expect((await createKey(alice, 'a'.repeat(60))).status).toBe(201);
  });

  it('allows at most 5 active keys, counting operator keys but not revoked or expired ones', async () => {
    const alice = await person('alice@example.org');
    const keys: Created[] = [];
    for (let index = 1; index <= MAX_ACTIVE_KEYS; index += 1) keys.push(await createKey(alice, `key ${index}`));
    expect(keys.map(key => key.status)).toEqual([201, 201, 201, 201, 201]);
    const sixth = await createKey(alice, 'key 6');
    expect(sixth.status).toBe(409);
    expect(sixth.code).toBe('API_KEY_LIMIT_REACHED');
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE owner_id=$1', [alice.ownerId])).toBe(5);
    // The page says so and offers no way past it.
    const page = await (await get('/app/keys', alice.cookie)).text();
    expect(page).toContain('5 of 5 keys in use');
    expect(page.match(/ disabled>/g)).toHaveLength(2);
    // A revoked key frees a slot; an expired one is not active.
    await act(`/app/keys/${keys[0]!.id}/revoke`, alice.cookie);
    expect((await createKey(alice, 'replacement')).status).toBe(201);
    await owner.query("UPDATE public_credentials SET created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 day' WHERE id=$1", [keys[1]!.id]);
    expect((await createKey(alice, 'after expiry')).status).toBe(201);
    expect((await createKey(alice, 'over again')).status).toBe(409);
    // Another account has its own allowance.
    const bob = await person('bob@example.org');
    expect((await createKey(bob, 'bob key')).status).toBe(201);
  });

  it('counts a key issued by the operator toward the limit of its owner', async () => {
    const alice = await person('alice@example.org');
    await issuePublicCredential(owner, alice.ownerId);
    for (let index = 1; index < MAX_ACTIVE_KEYS; index += 1) expect((await createKey(alice, `key ${index}`)).status).toBe(201);
    expect((await createKey(alice, 'one too many')).status).toBe(409);
  });

  it('holds the limit under concurrent creation by locking the owner row', async () => {
    const alice = await person('alice@example.org');
    const results = await Promise.all(Array.from({ length: 12 }, (_, index) => createKey(alice, `parallel ${index}`)));
    expect(results.filter(result => result.status === 201)).toHaveLength(MAX_ACTIVE_KEYS);
    expect(results.filter(result => result.status === 409)).toHaveLength(12 - MAX_ACTIVE_KEYS);
    expect(results.filter(result => result.status !== 201).every(result => result.code === 'API_KEY_LIMIT_REACHED')).toBe(true);
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [alice.ownerId])).toBe(MAX_ACTIVE_KEYS);
  });

  it('scopes listing and revocation to the signed-in owner', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    const aliceKey = await createKey(alice, 'alice laptop');
    const bobKey = await createKey(bob, 'bob server');
    const bobList = await (await get('/app/keys', bob.cookie)).text();
    expect(bobList).toContain('bob server');
    expect(bobList).toContain('Never used');
    expect(bobList).not.toContain('alice laptop');
    expect(bobList).not.toContain(`${aliceKey.prefix}…`);
    const attempt = await act(`/app/keys/${aliceKey.id}/revoke`, bob.cookie);
    expect(attempt.status).toBe(404);
    expect(await mcpStatus(aliceKey.token)).toBe(200);
    expect((await act(`/app/keys/not-an-id/revoke`, alice.cookie)).status).toBe(404);
    expect(await mcpStatus(bobKey.token)).toBe(200);
  });

  it('refreshes last_used_at at most once an hour per key', async () => {
    const alice = await person('alice@example.org');
    const key = await createKey(alice, 'throttled');
    const lastUsed = async () => (await owner.query<{ last_used_at: Date | null }>('SELECT last_used_at FROM public_credentials WHERE id=$1', [key.id])).rows[0]!.last_used_at;
    expect(await lastUsed()).toBeNull();
    expect(await mcpStatus(key.token)).toBe(200);
    const first = await lastUsed();
    expect(first).not.toBeNull();
    // Within the hour a second call leaves it alone.
    await owner.query("UPDATE public_credentials SET last_used_at=clock_timestamp()-interval '30 minutes' WHERE id=$1", [key.id]);
    const recent = await lastUsed();
    expect(await mcpStatus(key.token)).toBe(200);
    expect(await lastUsed()).toEqual(recent);
    // After the hour it moves forward.
    await owner.query("UPDATE public_credentials SET last_used_at=clock_timestamp()-interval '2 hours' WHERE id=$1", [key.id]);
    const old = await lastUsed();
    expect(await mcpStatus(key.token)).toBe(200);
    expect((await lastUsed())!.getTime()).toBeGreaterThan(old!.getTime() + 3_600_000);
    expect(await (await get('/app/keys', alice.cookie)).text()).toContain('Last used');
  });

  it('does not touch last_used_at for a refused key and gives the API role no other column to write', async () => {
    const alice = await person('alice@example.org');
    const key = await createKey(alice, 'revoked');
    await act(`/app/keys/${key.id}/revoke`, alice.cookie);
    expect(await mcpStatus(key.token)).toBe(401);
    expect((await owner.query<{ last_used_at: Date | null }>('SELECT last_used_at FROM public_credentials WHERE id=$1', [key.id])).rows[0]!.last_used_at).toBeNull();
    await expect(api.query('UPDATE public_credentials SET revoked_at=NULL')).rejects.toMatchObject({ code: '42501' });
    await expect(api.query('UPDATE public_credentials SET expires_at=expires_at')).rejects.toMatchObject({ code: '42501' });
    await expect(api.query('UPDATE public_credentials SET last_used_at=last_used_at')).resolves.toBeDefined();
  });

  it('never lets the portal role read the digest of a key back, nor change anything but its revocation', async () => {
    const alice = await person('alice@example.org');
    const key = await createKey(alice, 'digest');
    await expect(portalPool.query('SELECT token_digest FROM public_credentials')).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('SELECT * FROM public_credentials')).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('UPDATE public_credentials SET expires_at=expires_at WHERE id=$1', [key.id])).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('UPDATE public_credentials SET token_digest=token_digest WHERE id=$1', [key.id])).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('DELETE FROM public_credentials WHERE id=$1', [key.id])).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('SELECT id,label,token_prefix,last_used_at FROM public_credentials WHERE id=$1', [key.id])).resolves.toMatchObject({ rowCount: 1 });
  });

  it('refuses to issue a key for a deactivated owner even when the request guard is bypassed', async () => {
    const alice = await person('alice@example.org');
    await owner.query('UPDATE public_owners SET disabled_at=clock_timestamp() WHERE id=$1', [alice.ownerId]);
    await expect(issueAccountKey(portalPool, alice.ownerId, 'late')).rejects.toMatchObject({ code: 'ACCOUNT_DEACTIVATED' });
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE owner_id=$1', [alice.ownerId])).toBe(0);
  });

  it('leaves the role of the account untouched across every action', async () => {
    const alice = await person('alice@example.org');
    const created = await createKey(alice, 'role');
    await act(`/app/keys/${created.id}/revoke`, alice.cookie);
    await act('/app/account/deactivate', alice.cookie, { email: alice.email });
    expect((await owner.query<{ role: string }>('SELECT role FROM "user" WHERE id=$1', [alice.userId])).rows[0]!.role).toBe('user');
    await expect(portalPool.query(`UPDATE "user" SET role='admin' WHERE id=$1`, [alice.userId])).rejects.toMatchObject({ code: '42501' });
  });
});

// ---------------------------------------------------------------- apps
describe('M21.4.3 connected apps', () => {
  it('lists the applications the person allowed, with name, permissions and date, and only theirs', async () => {
    const alice = await person('alice@example.org');
    await connectApp(alice.email, 'Claude Desktop');
    await connectApp(alice.email, 'Codex CLI');
    const bob = await person('bob@example.org');
    await connectApp(bob.email, 'Bob Private Agent');
    const html = await (await get('/app/apps', alice.cookie)).text();
    expect(html).toContain('Claude Desktop');
    expect(html).toContain('Codex CLI');
    expect(html).not.toContain('Bob Private Agent');
    expect(html).toContain('Confirm who you are, See your name, See your email address, Stay connected until you revoke access');
    expect(html).toMatch(/<time datetime="\d{4}-\d{2}-\d{2}T[^"]+">[^<]+<\/time>/);
    expect(html.match(/data-revoke-app=/g)).toHaveLength(2);
    expect(await (await get('/app/apps?lang=pt-BR', alice.cookie)).text()).toContain('Permissões:');
  });

  it('revokes one application: its refresh fails, no new token is obtained and the other application keeps working', async () => {
    const alice = await person('alice@example.org');
    const claude = await connectApp(alice.email, 'Claude Desktop');
    const codex = await connectApp(alice.email, 'Codex CLI');
    const bobApp = await connectApp('bob@example.org', 'Bob Agent');
    const bob = await person('bob@example.org');

    // Before: the refresh works and the authorization endpoint resumes without asking again.
    const resumed = await navigate(claude.authorization, alice.cookie);
    expect(resumed.location).toContain(`${REDIRECT}?`);
    expect(await mcpStatus(claude.accessToken)).toBe(200);

    const consent = (await consentFor(alice)).find(row => row.clientId === claude.clientId)!;
    // Opaque access tokens (stored, unlike the MCP JWT) of each application and person, to prove exactly which ones go.
    const opaque = (who: Person, clientId: string) => owner.query(`INSERT INTO "oauthAccessToken"("id","token","clientId","userId","expiresAt","createdAt","scopes")
      VALUES($1,$1,$2,$3,now()+interval '1 hour',now(),'["openid"]'::jsonb)`, [randomUUID(), clientId, who.userId]);
    await opaque(alice, claude.clientId); await opaque(alice, codex.clientId); await opaque(bob, bobApp.clientId);
    // Another person cannot revoke it.
    expect((await act(`/app/apps/${consent.id}/revoke`, bob.cookie)).status).toBe(404);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1', [alice.userId])).toBe(2);

    const revoked = await act(`/app/apps/${consent.id}/revoke`, alice.cookie);
    expect(revoked.status).toBe(200);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1 AND "clientId"=$2', [alice.userId, claude.clientId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthRefreshToken" WHERE "userId"=$1 AND "clientId"=$2', [alice.userId, claude.clientId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthAccessToken" WHERE "userId"=$1 AND "clientId"=$2', [alice.userId, claude.clientId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthAccessToken" WHERE "userId"=$1 AND "clientId"=$2', [alice.userId, codex.clientId])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM "oauthAccessToken" WHERE "userId"=$1', [bob.userId])).toBe(1);

    // After: the refresh token is refused and the application needs a new consent to get any token.
    const denied = await refresh(claude.clientId, claude.refreshToken);
    expect(denied.status).toBe(400);
    expect((await denied.json() as { error: string }).error).toBe('invalid_grant');
    const again = await navigate(claude.authorization, alice.cookie);
    expect(again.location).not.toContain(`${REDIRECT}?`);
    expect(again.location).toContain('/consent');

    // Everything else is untouched.
    expect((await refresh(codex.clientId, codex.refreshToken)).status).toBe(200);
    expect((await refresh(bobApp.clientId, bobApp.refreshToken)).status).toBe(200);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1', [bob.userId])).toBe(1);
    const html = await (await get('/app/apps', alice.cookie)).text();
    expect(html).not.toContain('Claude Desktop');
    expect(html).toContain('Codex CLI');
    expect((await act(`/app/apps/${consent.id}/revoke`, alice.cookie)).status).toBe(404);
  });

  it('revokes only the connection of the person who revokes when two people use the same application', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    const first = await connectApp(alice.email, 'Shared Agent');
    const second = await connectApp(bob.email, 'Shared Agent', first.clientId);
    expect(second.clientId).toBe(first.clientId);
    const consent = (await consentFor(alice))[0]!;
    expect((await act(`/app/apps/${consent.id}/revoke`, alice.cookie)).status).toBe(200);
    expect((await refresh(first.clientId, first.refreshToken)).status).toBe(400);
    expect((await refresh(second.clientId, second.refreshToken)).status).toBe(200);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1', [bob.userId])).toBe(1);
    expect(await count('SELECT count(*) AS n FROM "oauthRefreshToken" WHERE "userId"=$1', [bob.userId])).toBeGreaterThanOrEqual(1);
  });

  it('documents that an access token already issued stays valid until its own expiry, while no new one can be obtained', async () => {
    const alice = await person('alice@example.org');
    const app = await connectApp(alice.email, 'Claude Desktop');
    const payload = JSON.parse(Buffer.from(app.accessToken.split('.')[1]!, 'base64url').toString('utf8')) as { exp: number; iat: number };
    expect(payload.exp - payload.iat).toBe(ACCESS_TOKEN_LIFETIME_SECONDS);
    expect(ACCESS_TOKEN_LIFETIME_SECONDS).toBe(900);
    await act(`/app/apps/${(await consentFor(alice))[0]!.id}/revoke`, alice.cookie);
    // The JWT is stateless (verified against the JWKS only): it keeps working until exp, which is at most 15 minutes away (PRD-21 D-E21-13).
    expect(await mcpStatus(app.accessToken)).toBe(200);
    expect((await refresh(app.clientId, app.refreshToken)).status).toBe(400);
  });
});

// ---------------------------------------------------------------- activity
describe('M21.4.3 activity', () => {
  const seed = (who: Person, objective: string, total: number) => owner.query(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,max_rounds,wait_until,state,created_at)
    SELECT $1,gen_random_uuid(),'h',$2||' '||lpad(g::text,2,'0'),'{"secret":"dossier"}'::jsonb,1,now(),'active',now()-g*interval '1 minute'
    FROM generate_series(1,$3::int) g`, [sha256(who.domainToken), objective, total]);

  it('lists only the owner investigations, newest first, summarised and paginated', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    await seed(alice, 'Alice objective', 25);
    await seed(bob, 'Bob objective', 3);
    const first = await (await get('/app/activity', alice.cookie)).text();
    expect(first).not.toContain('Bob objective');
    expect(first).not.toContain('dossier');
    expect(first.match(/class="objective"/g)).toHaveLength(20);
    expect(first.indexOf('Alice objective 01')).toBeLessThan(first.indexOf('Alice objective 02'));
    expect(first).toContain('rel="next" href="/app/activity?page=2"');
    expect(first).not.toContain('rel="prev"');
    expect(first).toContain('Active');
    const second = await (await get('/app/activity?page=2', alice.cookie)).text();
    expect(second.match(/class="objective"/g)).toHaveLength(5);
    expect(second).toContain('Alice objective 25');
    expect(second).toContain('rel="prev" href="/app/activity?page=1"');
    expect(second).not.toContain('rel="next"');
    const none = await (await get('/app/activity?page=3', alice.cookie)).text();
    expect(none).toContain('No consultations yet.');
    expect((await get('/app/activity?page=1', bob.cookie).then(response => response.text())).match(/class="objective"/g)).toHaveLength(3);
  });

  it('shows an investigation created through /mcp with the account key and shortens a long objective', async () => {
    const alice = await person('alice@example.org');
    const key = await createKey(alice, 'agent');
    await createInvestigation(key.token, `Long ${'x'.repeat(300)}`);
    const html = await (await get('/app/activity?lang=pt-BR', alice.cookie)).text();
    expect(html).toContain('Rascunho');
    expect(html).toContain('Iniciada em');
    const shown = html.match(/<span class="objective">([^<]*)<\/span>/)![1]!;
    expect([...shown]).toHaveLength(140);
    expect(shown.endsWith('…')).toBe(true);
  });

  it('reads only the columns it needs: the portal role cannot read the dossier or write investigations', async () => {
    await expect(portalPool.query('SELECT dossier FROM investigations')).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('INSERT INTO investigations(owner_hash) VALUES($1)', ['x'])).rejects.toMatchObject({ code: '42501' });
    await expect(portalPool.query('DELETE FROM investigations')).rejects.toMatchObject({ code: '42501' });
  });
});

// ---------------------------------------------------------------- deactivation
describe('M21.4.3 account deactivation', () => {
  it('asks for the e-mail and changes nothing until it matches', async () => {
    const alice = await person('alice@example.org');
    const key = await createKey(alice, 'kept');
    for (const email of ['', 'bob@example.org', 'alice@example.org.']) {
      const response = await act('/app/account/deactivate', alice.cookie, { email });
      expect(response.status, email).toBe(400);
      expect(((await response.json()) as { error: { code: string } }).error.code).toBe('EMAIL_CONFIRMATION_MISMATCH');
    }
    expect((await owner.query<{ disabled_at: Date | null }>('SELECT disabled_at FROM public_owners WHERE id=$1', [alice.ownerId])).rows[0]!.disabled_at).toBeNull();
    expect(await mcpStatus(key.token)).toBe(200);
    expect((await get('/app', alice.cookie)).status).toBe(200);
  });

  it('revokes keys, consents, tokens and sessions, stops /mcp and keeps the investigations', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    const aliceKey = await createKey(alice, 'one');
    const aliceSecond = await createKey(alice, 'two');
    const bobKey = await createKey(bob, 'bob');
    const aliceApp = await connectApp(alice.email, 'Claude Desktop');
    const bobApp = await connectApp(bob.email, 'Bob Agent');
    await createInvestigation(aliceKey.token, 'Alice keeps this history');
    expect(await mcpStatus(aliceKey.token)).toBe(200);
    expect(await mcpStatus(aliceApp.accessToken)).toBe(200);
    const investigations = await count('SELECT count(*) AS n FROM investigations');
    expect(await count('SELECT count(*) AS n FROM session WHERE "userId"=$1', [alice.userId])).toBeGreaterThanOrEqual(2);
    // Opaque access tokens are stored (the MCP JWT is not): one of each person, to prove which ones go.
    for (const [who, clientId] of [[alice, aliceApp.clientId], [bob, bobApp.clientId]] as const)
      await owner.query(`INSERT INTO "oauthAccessToken"("id","token","clientId","userId","expiresAt","createdAt","scopes")
        VALUES($1,$1,$2,$3,now()+interval '1 hour',now(),'["openid"]'::jsonb)`, [randomUUID(), clientId, who.userId]);

    // Typed in another case and with spaces, the confirmation still matches the account e-mail.
    const response = await act('/app/account/deactivate', alice.cookie, { email: '  ALICE@example.org ' });
    expect(response.status).toBe(200);

    expect((await owner.query<{ disabled_at: Date | null }>('SELECT disabled_at FROM public_owners WHERE id=$1', [alice.ownerId])).rows[0]!.disabled_at).not.toBeNull();
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE owner_id=$1 AND revoked_at IS NULL', [alice.ownerId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1', [alice.userId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthRefreshToken" WHERE "userId"=$1', [alice.userId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM "oauthAccessToken" WHERE "userId"=$1', [alice.userId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM session WHERE "userId"=$1', [alice.userId])).toBe(0);
    expect(await count('SELECT count(*) AS n FROM investigations')).toBe(investigations);
    expect(await count('SELECT count(*) AS n FROM "user" WHERE id=$1', [alice.userId])).toBe(1);

    // /mcp refuses every credential of the account, and the application cannot renew.
    expect(await mcpStatus(aliceKey.token)).toBe(401);
    expect(await mcpStatus(aliceSecond.token)).toBe(401);
    expect(await mcpStatus(aliceApp.accessToken)).toBe(401);
    expect((await refresh(aliceApp.clientId, aliceApp.refreshToken)).status).toBe(400);
    // The old session is gone: the portal sends the browser to sign-in.
    expect((await get('/app', alice.cookie)).status).toBe(302);

    // Another account is untouched.
    expect(await mcpStatus(bobKey.token)).toBe(200);
    expect((await refresh(bobApp.clientId, bobApp.refreshToken)).status).toBe(200);
    expect(await count('SELECT count(*) AS n FROM session WHERE "userId"=$1', [bob.userId])).toBeGreaterThanOrEqual(1);
    expect(await count('SELECT count(*) AS n FROM "oauthAccessToken" WHERE "userId"=$1', [bob.userId])).toBe(1);
    expect((await get('/app', bob.cookie)).status).toBe(200);
  });

  it('shows a deactivated account only its notice and refuses to create anything', async () => {
    const alice = await person('alice@example.org');
    await act('/app/account/deactivate', alice.cookie, { email: alice.email });
    const again = await person('alice@example.org');
    for (const path of ['/app', '/app/keys', '/app/apps', '/app/activity', '/app/account']) {
      const response = await get(path, again.cookie);
      expect(response.status, path).toBe(403);
      expect(await response.text()).toContain('This account is deactivated.');
    }
    expect((await get('/app?lang=pt-BR', again.cookie).then(response => response.text()))).toContain('Conta desativada');
    expect((await createKey(again, 'nope')).status).toBe(403);
    expect(await count('SELECT count(*) AS n FROM public_credentials WHERE owner_id=$1', [alice.ownerId])).toBe(0);
    expect((await act('/app/account/deactivate', again.cookie, { email: alice.email })).status).toBe(403);
  });
});

// ---------------------------------------------------------------- decided settings
describe('D-E21-9 per-address limits of register and token', () => {
  it('allows 30 registrations a minute from one address and refuses the 31st', async () => {
    const address = freshAddress();
    const register = () => fetch(`${portal.origin}/api/auth/oauth2/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': address },
      body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Burst', token_endpoint_auth_method: 'none' }) });
    const statuses: number[] = [];
    for (let index = 0; index < 31; index += 1) statuses.push((await register()).status);
    expect(statuses.slice(0, 30).every(status => status === 201)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('allows 120 token requests a minute from one address and refuses the 121st', async () => {
    const address = freshAddress();
    const statuses: number[] = [];
    for (let index = 0; index < 121; index += 1)
      statuses.push((await tokenRequest({ grant_type: 'authorization_code', code: 'nope', redirect_uri: REDIRECT, client_id: 'unknown', code_verifier: 'x'.repeat(43) }, address)).status);
    expect(statuses.slice(0, 120).every(status => status !== 429)).toBe(true);
    expect(statuses[120]).toBe(429);
  }, 60_000);
});

describe('D-E21-10 client management by session is closed, registration stays open', () => {
  it('answers 404 for every session client endpoint and still registers through DCR', async () => {
    const alice = await person('alice@example.org');
    const registered = await (await fetch(`${portal.origin}/api/auth/oauth2/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress() },
      body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'DCR', token_endpoint_auth_method: 'none' }) })).json() as { client_id: string };
    expect(registered.client_id).toBeTruthy();
    const body = { redirect_uris: [REDIRECT], client_name: 'Session', client_id: registered.client_id, update: { client_name: 'x' } };
    for (const path of ['/oauth2/create-client', '/oauth2/update-client', '/oauth2/delete-client', '/oauth2/client/rotate-secret']) {
      const response = await postJson(portal.origin, `/api/auth${path}`, body, { cookie: alice.cookie });
      expect(response.status, path).toBe(404);
    }
    for (const path of ['/oauth2/get-clients', `/oauth2/get-client?client_id=${registered.client_id}`]) {
      const response = await get(`/api/auth${path}`, alice.cookie);
      expect(response.status, path).toBe(404);
    }
    expect(await count('SELECT count(*) AS n FROM "oauthClient"')).toBe(1);
    expect(await count(`SELECT count(*) AS n FROM "oauthClient" WHERE "name"='Session'`)).toBe(0);
  });
});

describe('D-E21-12 the library consent endpoints are closed, the portal revocation is the only one', () => {
  it('answers 404 to delete-consent and update-consent while the consent stays listed and revocable through /app', async () => {
    const alice = await person('alice@example.org');
    const connected = await connectApp(alice.email, 'Claude Desktop');
    const consent = (await consentFor(alice))[0]!;
    for (const path of ['/oauth2/delete-consent', '/oauth2/update-consent']) {
      const response = await postJson(portal.origin, `/api/auth${path}`, { id: consent.id, update: { scopes: ['openid'] } }, { cookie: alice.cookie });
      expect(response.status, path).toBe(404);
    }
    // Nothing was deleted or changed, and the tokens still renew: only the portal routine removes the whole connection.
    expect(await count('SELECT count(*) AS n FROM "oauthConsent" WHERE "userId"=$1', [alice.userId])).toBe(1);
    expect((await refresh(connected.clientId, connected.refreshToken)).status).toBe(200);
    expect((await get('/api/auth/oauth2/get-consents', alice.cookie)).status).toBe(200);
    expect((await act(`/app/apps/${consent.id}/revoke`, alice.cookie)).status).toBe(200);
  });
});

describe('D-E21-11 grant types are authorization_code and refresh_token only', () => {
  it('announces only those two and refuses client_credentials at registration and at the token endpoint', async () => {
    const metadata = await (await fetch(`${portal.origin}/.well-known/oauth-authorization-server/api/auth`)).json() as { grant_types_supported: string[] };
    expect(metadata.grant_types_supported).toEqual(['authorization_code', 'refresh_token']);
    const registration = await fetch(`${portal.origin}/api/auth/oauth2/register`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress() },
      body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Machine', token_endpoint_auth_method: 'client_secret_basic', grant_types: ['client_credentials'] }) });
    expect(registration.status).toBe(400);
    const token = await tokenRequest({ grant_type: 'client_credentials', client_id: 'any', client_secret: 'any' });
    expect(token.status).toBe(400);
    expect((await token.json() as { error: string }).error).toBe('unsupported_grant_type');
    expect(await count('SELECT count(*) AS n FROM "oauthClient"')).toBe(0);
  });
});
