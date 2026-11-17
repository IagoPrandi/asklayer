import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_IDENTITY_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { issuePublicCredential, revokePublicCredential } from '../src/runtime/public-identity.js';
import { PUBLIC_LIMITS } from '../src/runtime/public-function.js';
import { createPublicMcpFunction } from '../src/runtime/public-mcp.js';
import { startFakeIssuer } from './helpers/fake-issuer.js';
import { CapturingMailer, approveInBrowser, freshAddress, pkce, startPortal, type RunningPortal } from './helpers/portal-server.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback PUBLIC MCP TEST_DATABASE_URL ending in _test required');

const REDIRECT = 'http://127.0.0.1:9/callback';
const SCOPE = 'openid profile email offline_access';
const IN_WINDOW = new Date('2026-11-15T15:00:00Z'); // 12:00 in America/Sao_Paulo
const AFTER_HOURS = new Date('2026-11-16T00:00:00Z'); // 21:00: the window is over
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
let owner: DatabasePool, api: DatabasePool, operator: DatabasePool, portalPool: DatabasePool;
let apiUrl: string;
let portal: RunningPortal;
let mailer: CapturingMailer;
let clock = IN_WINDOW;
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
  operator = track(createPool(await roleUrl(FREE_IDENTITY_ROLE)));
  portalPool = track(createPool(await roleUrl(PORTAL_ROLE)));
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  mailer = new CapturingMailer();
  portal = await startPortal({ pool: portalPool, mailer });
}, 120_000);
afterAll(async () => {
  for (const close of closers.splice(0)) await close();
  await portal?.close();
  await Promise.all([api?.end(), operator?.end(), portalPool?.end(), owner?.end()]);
});
beforeEach(async () => {
  clock = IN_WINDOW;
  await owner.query('TRUNCATE "user","verification","rateLimit",public_request_limits,experts,investigations,baileys_accounts CASCADE');
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
});

const service = (issuer: string, extra: Record<string, string> = {}) => {
  const app = createPublicMcpFunction({ now: () => clock, env: { FREE_API_DATABASE_URL: apiUrl, PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
    WHATSAPP_ACCOUNT_NAMESPACE: account.namespace, WHATSAPP_ACCOUNT_JID: account.accountJid, PORTAL_ORIGIN: issuer, ...extra } });
  closers.push(() => app.close());
  return app;
};
type Mcp = ReturnType<typeof service>;
const rpc = (method: string, params: Record<string, unknown> = {}) => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params });
const call = (name: string, args: Record<string, unknown> = {}) => rpc('tools/call', { name, arguments: args });
const request = (token: string | null, body = call('get_service_status'), headers: Record<string, string> = {}) =>
  new Request('https://mcp.test/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }, body });
const text = (body: unknown) => JSON.stringify(body);
type ToolReply = { status: number; isError: boolean; body: Record<string, unknown>; raw: string };
async function tool(app: Mcp, token: string, name: string, args: Record<string, unknown> = {}): Promise<ToolReply> {
  const response = await app.fetch(request(token, call(name, args)));
  const raw = await response.text();
  const body = JSON.parse(raw) as { result?: { isError?: boolean; structuredContent?: Record<string, unknown> } };
  return { status: response.status, isError: body.result?.isError === true, body: body.result?.structuredContent ?? {}, raw };
}
const investigationInput = () => ({ requestId: randomUUID(), objective: 'Compare methods', deliverable: 'A recommendation',
  plan: ['Ask a specialist'], completionCriteria: ['A confirmed answer'], maxRounds: 2, maxWaitSeconds: 300 });
const ownerOf = async (email: string) => (await owner.query<{ id: string }>(
  'SELECT o.id FROM public_owners o JOIN "user" u ON u.id=o.user_id WHERE u.email=$1', [email])).rows[0]!.id;
const count = async (sql: string) => Number((await owner.query<{ n: string }>(sql)).rows[0]!.n);

/** A real OAuth access token for `email`, obtained exactly as an MCP client does (DCR, PKCE, browser approval, code exchange). */
async function oauthToken(email: string, name = 'Isolation Client'): Promise<string> {
  const registration = await (await fetch(`${portal.origin}/api/auth/oauth2/register`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress() },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: name, token_endpoint_auth_method: 'none' }) })).json() as { client_id: string };
  const { verifier, challenge } = pkce();
  const authorization = new URL(`${portal.origin}/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: registration.client_id,
    redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 's', scope: SCOPE, resource: `${portal.origin}/mcp` })}`);
  const code = (await approveInBrowser(portal, mailer, authorization, email)).searchParams.get('code')!;
  const exchanged = await fetch(`${portal.origin}/api/auth/oauth2/token`, { method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': freshAddress() },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: registration.client_id, code_verifier: verifier, resource: `${portal.origin}/mcp` }) });
  return ((await exchanged.json()) as { access_token: string }).access_token;
}

/** The MCP client's own persistence of an OAuth connection. */
class MemoryProvider implements OAuthClientProvider {
  readonly redirectUrl = REDIRECT;
  readonly clientMetadata: OAuthClientMetadata = { client_name: 'SDK MCP Client', redirect_uris: [REDIRECT], grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'], token_endpoint_auth_method: 'none', scope: SCOPE };
  information: OAuthClientInformationMixed | undefined;
  saved: OAuthTokens | undefined;
  verifier: string | undefined;
  authorizationUrl: URL | undefined;
  clientInformation() { return this.information; }
  saveClientInformation(information: OAuthClientInformationMixed) { this.information = information; }
  tokens() { return this.saved; }
  saveTokens(tokens: OAuthTokens) { this.saved = tokens; }
  redirectToAuthorization(authorizationUrl: URL) { this.authorizationUrl = authorizationUrl; }
  saveCodeVerifier(verifier: string) { this.verifier = verifier; }
  codeVerifier() { return this.verifier!; }
}

/** Routes the MCP resource to the Function handler over an https URL and everything else to the real portal. */
const routedFetch = (app: Mcp): typeof fetch => async (input, init) => {
  const outbound = new Request(input, init);
  const target = new URL(outbound.url);
  if (target.origin === portal.origin && target.pathname === '/mcp') {
    const body = outbound.method === 'POST' ? Buffer.from(await outbound.arrayBuffer()) : undefined;
    return app.fetch(new Request('https://mcp.test/mcp', { method: outbound.method, headers: outbound.headers, ...(body ? { body } : {}) }));
  }
  const headers = new Headers(outbound.headers); headers.set('x-real-ip', freshAddress());
  return fetch(new Request(outbound, { headers }));
};

describe('M21.3 an MCP client connects with OAuth through the SDK', () => {
  it('registers, authorizes with PKCE, signs in, consents, gets a token, initializes, lists tools and calls a permitted tool', async () => {
    const app = service(portal.origin);
    const provider = new MemoryProvider();
    const first = new StreamableHTTPClientTransport(new URL(`${portal.origin}/mcp`), { authProvider: provider, fetch: routedFetch(app) });
    // The first call is refused with the metadata pointer; the SDK discovers, registers and asks for the browser.
    await expect(new Client({ name: 'm21-3-sdk', version: '1.0.0' }).connect(first as Transport)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(provider.information).toMatchObject({ client_name: 'SDK MCP Client', token_endpoint_auth_method: 'none' });
    const authorization = provider.authorizationUrl!;
    expect(authorization.origin + authorization.pathname).toBe(`${portal.origin}/api/auth/oauth2/authorize`);
    expect(authorization.searchParams.get('code_challenge_method')).toBe('S256');
    expect(authorization.searchParams.get('resource')).toBe(`${portal.origin}/mcp`);
    expect(provider.tokens()).toBeUndefined();

    const redirected = await approveInBrowser(portal, mailer, authorization, 'sdk.person@example.org');
    expect(redirected.origin + redirected.pathname).toBe(REDIRECT);
    expect(redirected.searchParams.get('state')).toBe(authorization.searchParams.get('state'));
    await first.finishAuth(redirected.searchParams.get('code')!);
    expect(provider.tokens()).toMatchObject({ token_type: 'Bearer' });

    const client = new Client({ name: 'm21-3-sdk', version: '1.0.0' });
    const connected = new StreamableHTTPClientTransport(new URL(`${portal.origin}/mcp`), { authProvider: provider, fetch: routedFetch(app) });
    try {
      await client.connect(connected as Transport);
      expect(client.getServerVersion()).toBeDefined();
      const names = (await client.listTools()).tools.map(item => item.name);
      expect(names).toEqual(expect.arrayContaining(['get_service_status', 'create_investigation', 'ask_expert', 'get_answer', 'send_followup']));
      for (const financialTool of ['start_session', 'get_session', 'end_session']) expect(names).not.toContain(financialTool);
      const status = await client.callTool({ name: 'get_service_status', arguments: {} });
      expect(status.isError).not.toBe(true);
      expect(status.structuredContent).toMatchObject({ access: 'individual', withinOperatingHours: true });
      const created = await client.callTool({ name: 'create_investigation', arguments: investigationInput() });
      expect(created.isError).not.toBe(true);
    } finally { await client.close(); }
    // The investigation belongs to the signed-in person, resolved from the token subject.
    expect(await count(`SELECT count(*) AS n FROM investigations i JOIN public_owners o ON i.owner_hash=encode(sha256(convert_to(o.domain_token,'UTF8')),'hex')
      JOIN "user" u ON u.id=o.user_id WHERE u.email='sdk.person@example.org'`)).toBe(1);
  }, 120_000);
});

describe('M21.3.2 which tokens /mcp accepts', () => {
  let issuer: Awaited<ReturnType<typeof startFakeIssuer>>;
  let app: Mcp;
  let userCounter = 0;
  const knownUser = async () => {
    const id = `forged-${userCounter++}-${randomBytes(4).toString('hex')}`;
    await owner.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,'Forged',$2,true)`, [id, `${id}@example.org`]);
    await owner.query('INSERT INTO public_owners(domain_token,user_id) VALUES($1,$2)', [randomBytes(32).toString('base64url'), id]);
    return id;
  };
  beforeAll(async () => { issuer = await startFakeIssuer(); app = service(issuer.origin); });
  afterAll(async () => { await issuer?.close(); });
  const refused = async (token: string) => {
    const response = await app.fetch(request(token));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer error="invalid_token", resource_metadata="${issuer.origin}/.well-known/oauth-protected-resource/mcp"`);
    expect(await count('SELECT count(*) AS n FROM investigations')).toBe(0);
  };

  it('accepts a JWT access token of the right issuer and audience (control for the refusals below)', async () => {
    const subject = await knownUser();
    for (const audience of [[`${issuer.origin}/mcp`], [`${issuer.origin}/mcp`, `${issuer.origin}/api/auth/oauth2/userinfo`]]) {
      const reply = await tool(app, issuer.token(subject, { payload: { aud: audience } }), 'get_service_status');
      expect(reply).toMatchObject({ status: 200, isError: false });
    }
  });

  type Forge = (issuer: Awaited<ReturnType<typeof startFakeIssuer>>) => Parameters<typeof issuer.token>[1];
  const now = () => Math.floor(Date.now() / 1000);
  it.each<[string, Forge]>([
    ['another audience', () => ({ payload: { aud: ['https://other.example/mcp'] } })],
    ['the portal origin as audience (what a session token carries)', i => ({ payload: { aud: [i.origin] } })],
    ['an audience list without the resource', () => ({ payload: { aud: ['https://other.example/mcp', 'https://third.example'] } })],
    ['no audience', () => ({ omit: ['aud'] })],
    ['another issuer', () => ({ payload: { iss: 'https://evil.example/api/auth' } })],
    ['the portal origin as issuer', i => ({ payload: { iss: i.origin } })],
    ['no issuer', () => ({ omit: ['iss'] })],
    ['no authorized party (azp)', () => ({ omit: ['azp'] })],
    ['an empty authorized party', () => ({ payload: { azp: '' } })],
    ['no subject', () => ({ omit: ['sub'] })],
    ['a token type other than at+jwt', () => ({ header: { typ: 'JWT' } })],
    ['no token type', () => ({ omit: ['typ'] })],
    ['an expired token', () => ({ payload: { exp: now() - 60, iat: now() - 3700 } })],
    ['a token that is not valid yet', () => ({ payload: { nbf: now() + 3600 } })],
    ['a signature by another key', i => ({ key: i.strangerKey })],
    ['an unknown key id', () => ({ header: { kid: 'unknown-key' } })],
    ['a forged signature', () => ({ signature: 'AAAA' })],
    ['the none algorithm', () => ({ header: { alg: 'none' }, signature: 'AAAA' })],
    ['a DPoP-bound token presented as Bearer', () => ({ payload: { cnf: { jkt: 'thumbprint' } } })],
  ])('refuses %s', async (_name, forge) => {
    await refused(issuer.token(await knownUser(), forge(issuer)));
  });

  it('refuses an opaque token and a token tampered after signing', async () => {
    const subject = await knownUser();
    await refused(randomBytes(32).toString('base64url'));
    const [header, payload, signature] = issuer.token(subject).split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')), sub: await knownUser() })).toString('base64url');
    await refused(`${header}.${forgedPayload}.${signature}`);
  });

  it('resolves the subject to the owner and refuses an unknown subject, an account without owner and a deactivated owner', async () => {
    const subject = await knownUser();
    const valid = issuer.token(subject);
    expect((await tool(app, valid, 'get_service_status')).status).toBe(200);
    await refused(issuer.token('no-such-user'));
    await owner.query(`INSERT INTO "user"(id,name,email,"emailVerified") VALUES('no-owner','n','no-owner@example.org',true)`);
    await refused(issuer.token('no-owner'));
    await owner.query('UPDATE public_owners SET disabled_at=clock_timestamp() WHERE user_id=$1', [subject]);
    await refused(valid);
    await owner.query('UPDATE public_owners SET disabled_at=NULL WHERE user_id=$1', [subject]);
    expect((await tool(app, valid, 'get_service_status')).status).toBe(200);
  });

  it('keeps ah_ keys working on the same endpoint, and revoked keys refused with the same challenge', async () => {
    const subject = await knownUser();
    const ownerId = (await owner.query<{ id: string }>('SELECT id FROM public_owners WHERE user_id=$1', [subject])).rows[0]!.id;
    const key = await issuePublicCredential(operator, ownerId);
    expect((await tool(app, key.token, 'get_service_status')).status).toBe(200);
    expect(request(null).headers.has('authorization')).toBe(false);
    const absent = await app.fetch(request(null));
    expect(absent.status).toBe(401);
    expect(absent.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${issuer.origin}/.well-known/oauth-protected-resource/mcp"`);
    await revokePublicCredential(operator, key.credentialId);
    await refused(key.token);
  });

  it('applies the origin, size and rate rules to OAuth tokens as to keys', async () => {
    const subject = await knownUser();
    const valid = issuer.token(subject);
    expect((await app.fetch(request(valid, call('get_service_status'), { origin: 'https://attacker.example' }))).status).toBe(403);
    expect((await app.fetch(request(valid, 'x'.repeat(16 * 1024 + 1)))).status).toBe(413);
    expect((await app.fetch(request(valid, call('get_service_status'), { 'content-type': 'text/plain' }))).status).toBe(415);
    expect((await app.fetch(new Request('https://mcp.test/mcp', { method: 'GET', headers: { authorization: `Bearer ${valid}` } }))).status).toBe(405);
    expect((await app.fetch(new Request('https://mcp.test/other', { method: 'POST', headers: { authorization: `Bearer ${valid}` } }))).status).toBe(404);
    expect((await app.fetch(new Request('http://mcp.test/mcp', { method: 'POST', headers: { authorization: `Bearer ${valid}` } }))).status).toBe(400);

    const connectionScope = (azp: string) => `credential:oauth:${createHash('sha256').update(`${subject}\u0000${azp}`).digest('hex')}`;
    const fill = (scope: string, requests: number) => owner.query(
      `INSERT INTO public_request_limits(scope,bucket,requests) VALUES($1,date_trunc('minute',clock_timestamp()),$2)
       ON CONFLICT(scope,bucket) DO UPDATE SET requests=$2`, [scope, requests]);
    await fill(connectionScope('client-a'), PUBLIC_LIMITS.credential);
    const limited = await app.fetch(request(valid));
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('60');
    // Another application of the same person has its own allowance.
    expect((await app.fetch(request(issuer.token(subject, { payload: { azp: 'client-b' } })))).status).toBe(200);
    await owner.query('TRUNCATE public_request_limits');
    const ownerId = (await owner.query<{ id: string }>('SELECT id FROM public_owners WHERE user_id=$1', [subject])).rows[0]!.id;
    for (const [scope, maximum, headers] of [[`owner:${ownerId}`, PUBLIC_LIMITS.owner, {}], ['global', PUBLIC_LIMITS.global, {}],
      ['origin:https://client.example', PUBLIC_LIMITS.origin, { origin: 'https://client.example' }]] as const) {
      await owner.query('TRUNCATE public_request_limits');
      await fill(scope, maximum);
      const allowed = service(issuer.origin, { FREE_PUBLIC_ALLOWED_ORIGINS: '["https://client.example"]' });
      expect((await allowed.fetch(request(valid, call('get_service_status'), headers))).status).toBe(429);
    }
  });
});

describe('M21.3.2 isolation between people and credentials', () => {
  it('keeps one owner per person across OAuth connections and ah_ keys, and refuses every other combination', async () => {
    const app = service(portal.origin);
    const aliceToken = await oauthToken('alice@example.org', 'Alice App');
    const aliceOtherApp = await oauthToken('alice@example.org', 'Alice Other App');
    const bobToken = await oauthToken('bob@example.org', 'Bob App');
    const aliceKey = (await issuePublicCredential(operator, await ownerOf('alice@example.org'))).token;
    const bobKey = (await issuePublicCredential(operator, await ownerOf('bob@example.org'))).token;
    expect(await count('SELECT count(*) AS n FROM public_owners')).toBe(2);

    const created = await tool(app, aliceToken, 'create_investigation', investigationInput());
    expect(created.isError).toBe(false);
    const investigationId = created.body.investigationId as string;
    expect(investigationId).toMatch(/^[0-9a-f-]{36}$/);

    // The same person, whichever credential: two OAuth connections and the ah_ key.
    for (const credential of [aliceToken, aliceOtherApp, aliceKey]) {
      const own = await tool(app, credential, 'get_investigation', { investigationId });
      expect(own.isError).toBe(false);
      expect(own.body.investigationId).toBe(investigationId);
    }
    // Another person, whichever credential: OAuth against OAuth, and OAuth against a foreign key.
    for (const credential of [bobToken, bobKey]) {
      for (const operation of ['get_investigation', 'get_investigation_history', 'update_investigation', 'get_answer_feedback']) {
        const foreign = await tool(app, credential, operation, { investigationId, expectedVersion: 1 });
        expect(foreign.isError, operation).toBe(true);
        expect(foreign.raw).toContain('INVESTIGATION_NOT_FOUND');
      }
    }
    // A token is never an owner by itself: the foreign credential cannot read through the other's token either.
    expect((await tool(app, bobToken, 'get_investigation', { investigationId })).raw).not.toContain('Compare methods');
    expect(await count('SELECT count(*) AS n FROM investigations')).toBe(1);
  }, 120_000);

  it('stops accepting a person whose owner is deactivated, for tokens and keys alike', async () => {
    const app = service(portal.origin);
    const token = await oauthToken('gone@example.org');
    const key = (await issuePublicCredential(operator, await ownerOf('gone@example.org'))).token;
    expect((await tool(app, token, 'get_service_status')).status).toBe(200);
    await owner.query(`UPDATE public_owners SET disabled_at=clock_timestamp() WHERE user_id=(SELECT id FROM "user" WHERE email='gone@example.org')`);
    for (const credential of [token, key]) {
      const response = await app.fetch(request(credential));
      expect(response.status).toBe(401);
      expect(response.headers.get('www-authenticate')).toContain(`resource_metadata="${portal.origin}/.well-known/oauth-protected-resource/mcp"`);
    }
  }, 120_000);
});

describe('M21.3.3 the operating window applies to consultations only', () => {
  it('connects, lists tools and reports the window after hours, while consultations get the explicit window error', async () => {
    const app = service(portal.origin);
    const token = await oauthToken('night@example.org');
    const key = (await issuePublicCredential(operator, await ownerOf('night@example.org'))).token;
    clock = AFTER_HOURS;
    for (const credential of [token, key]) {
      const initialize = await app.fetch(request(credential, rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'night', version: '1' } })));
      expect(initialize.status).toBe(200);
      expect(text(await initialize.json())).toContain('serverInfo');
      const list = await app.fetch(request(credential, rpc('tools/list')));
      expect(list.status).toBe(200);
      expect(text(await list.json())).toContain('get_service_status');
      const status = await tool(app, credential, 'get_service_status');
      expect(status).toMatchObject({ status: 200, isError: false });
      expect(status.body).toMatchObject({ withinOperatingHours: false, operatingHours: '09:00-21:00 America/Sao_Paulo' });
      for (const [name, args] of [['get_consultation_context', {}], ['create_investigation', investigationInput()]] as const) {
        const consultation = await tool(app, credential, name, args);
        expect(consultation.isError, name).toBe(true);
        expect(consultation.raw, name).toContain('09:00 to 21:00');
        expect(consultation.raw, name).toContain('OUTSIDE_OPERATING_HOURS');
      }
    }
    expect(await count('SELECT count(*) AS n FROM investigations')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM channel_outbox')).toBe(0);
    // The same credentials consult normally when the window opens.
    clock = IN_WINDOW;
    expect((await tool(app, token, 'get_consultation_context')).isError).toBe(false);
    expect((await tool(app, key, 'create_investigation', investigationInput())).isError).toBe(false);
    expect((await tool(app, token, 'get_service_status')).body).toMatchObject({ withinOperatingHours: true });
  }, 120_000);

  it('does not answer 503 for an unauthenticated connection attempt overnight and challenges it', async () => {
    const app = service(portal.origin);
    clock = AFTER_HOURS;
    const response = await app.fetch(request(null));
    expect(response.status).toBe(401);
    expect(response.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${portal.origin}/.well-known/oauth-protected-resource/mcp"`);
  });
});
