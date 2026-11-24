import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { createPool, withTransaction, type DatabaseClient, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_IDENTITY_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { issuePublicCredential, revokePublicCredential } from '../src/runtime/public-identity.js';
import { PUBLIC_LIMITS } from '../src/runtime/public-function.js';
import { createPublicMcpFunction } from '../src/runtime/public-mcp.js';
import { buildApp } from '../src/app.js';
import { ExpertSessionService } from '../src/consultations/expert-session.js';
import type { InvestigationReport } from '../src/interactions/schema.js';
import { syntheticPrivacy } from './helpers/privacy.js';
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
  plan: ['Ask a specialist'], completionCriteria: ['A confirmed answer'], maxWaitSeconds: 300 });
const ownerOf = async (email: string) => (await owner.query<{ id: string }>(
  'SELECT o.id FROM public_owners o JOIN "user" u ON u.id=o.user_id WHERE u.email=$1', [email])).rows[0]!.id;
const count = async (sql: string) => Number((await owner.query<{ n: string }>(sql)).rows[0]!.n);

function completionReport(answerId?: string): InvestigationReport {
  return { version: 1, scope: 'Compare research methods', method: 'Review available evidence', partial: !answerId,
    findings: [{ kind: answerId ? 'expert_finding' : 'inference', text: 'Replicating the comparison could help.',
      sourceAnswerIds: answerId ? [answerId] : [] }], disagreements: [], recommendations: [],
    gaps: answerId ? [] : ['No released specialist answer was available.'], limitations: ['Limited observations.'], nextSteps: [] };
}

async function fixtureInvitation(client: DatabaseClient, investigationId: string, state: 'accepted' | 'consumed') {
  const expertId = (await client.query<{ id: string }>(`INSERT INTO experts(name,specialty,preferred_channel)
    VALUES('Synthetic Specialist','Research','whatsapp') RETURNING id`)).rows[0]!.id;
  const identityId = (await client.query<{ id: string }>(`INSERT INTO expert_channel_identities
    (expert_id,channel,business_account_id,external_user_id)
    VALUES($1,'whatsapp',$2,'15550000002@s.whatsapp.net') RETURNING id`, [expertId, account.namespace])).rows[0]!.id;
  const consentEvent = (await client.query<{ id: string }>(`WITH event AS (
    INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
    VALUES($1,'synthetic-consent','text','synthetic-consent','15550000002@s.whatsapp.net','processed',clock_timestamp()) RETURNING id
  ) INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy)
    SELECT $2,id,'opt_in','synthetic-policy' FROM event RETURNING id`, [account.namespace, identityId])).rows[0]!.id;
  const invitationId = (await client.query<{ id: string }>(`INSERT INTO whatsapp_invitations
    (investigation_id,request_id,input_digest,identity_id,expert_id,investigation_version,question,question_digest,
     inspection_id,consent_event_id,expires_at,state)
    VALUES($1,$2,'synthetic',$3,$4,1,'What should we compare?','synthetic',
      (SELECT id FROM privacy_inspections WHERE investigation_id=$1 AND purpose='investigation'),$5,
      clock_timestamp()+interval '1 minute',$6) RETURNING id`,
  [investigationId, randomUUID(), identityId, expertId, consentEvent, state])).rows[0]!.id;
  return { invitationId, expertId, identityId };
}

async function fixtureCall(investigationId: string) {
  return withTransaction(owner, async client => {
    const { invitationId, expertId, identityId } = await fixtureInvitation(client, investigationId, 'consumed');
    const callId = randomUUID(), questionId = randomUUID();
    await client.query(`INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id,
      channel_identity_id,investigation_id,whatsapp_invitation_id) VALUES($1,$2,'What should we compare?','Research',$3,$3,$4,$5,$6)`,
    [callId, expertId, questionId, identityId, investigationId, invitationId]);
    await client.query(`INSERT INTO messages(id,call_id,author,content,created_at)
      VALUES($1,$2,'user','What should we compare?',clock_timestamp())`, [questionId, callId]);
    return { callId, questionId, identityId };
  });
}

async function fixtureAnswer(callId: string, questionId: string, content: string, version = 1) {
  return (await owner.query<{ id: string }>(`INSERT INTO messages(call_id,author,content,reply_to_message_id,version,created_at)
    VALUES($1,'expert',$2,$3,$4,clock_timestamp()) RETURNING id`, [callId, content, questionId, version])).rows[0]!.id;
}

function feedbackInput(answerId: string, answerVersion = 1) {
  return { requestId: randomUUID(), answerId, answerVersion, origin: 'agent',
    criteria: { relevance: 'met', completeness: 'not_assessed', clarity: 'met', usefulness: 'partially_met' },
    comment: 'Internal evidence review.', specialistComment: 'An example would make the recommendation clearer.',
    safetySignals: ['low_value'] };
}

const completionInput = (investigationId: string, expectedVersion: number, answerId?: string) => ({
  investigationId, expectedVersion, state: 'completed', sourceAnswerIds: answerId ? [answerId] : [], report: completionReport(answerId),
});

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
    await expect(new Client({ name: 'm21-3-sdk', version: '1.0.0' }).connect(first)).rejects.toBeInstanceOf(UnauthorizedError);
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
      await client.connect(connected);
      expect(client.getServerVersion()).toBeDefined();
      const names = (await client.listTools()).tools.map(item => item.name);
      expect(names).toEqual(expect.arrayContaining(['get_service_status', 'create_investigation', 'ask_expert', 'get_answer', 'wait_for_answer']));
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
      for (const [name, args] of [['get_consultation_context', { subject: 'Research' }], ['create_investigation', investigationInput()]] as const) {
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
    expect((await tool(app, token, 'get_consultation_context', { subject: 'Research' })).isError).toBe(false);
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

describe('M23.2 public investigation completion', () => {
  it('keeps delivery and stop immediate, and resumes all feedback including answers omitted from the report', async () => {
    const publicKey = (await issuePublicCredential(operator)).token;
    const foreignKey = (await issuePublicCredential(operator)).token;
    const app = service(portal.origin);
    const created = await tool(app, publicKey, 'create_investigation', investigationInput());
    expect(created.isError).toBe(false);
    const investigationId = created.body.investigationId as string;
    const { callId, questionId } = await fixtureCall(investigationId);
    const included = await fixtureAnswer(callId, questionId, 'Compare costs.');
    const omitted = await fixtureAnswer(callId, questionId, 'Measure consistency.', 2);
    const completion = completionInput(investigationId, 1, included);

    const unconsumed = await tool(app, publicKey, 'get_answer', { callId });
    expect(unconsumed.isError).toBe(false);
    expect(unconsumed.body.messages).toMatchObject([{ id: included, version: 1 }, { id: omitted, version: 2 }]);
    expect((await tool(app, publicKey, 'update_investigation', completion)).raw).toContain('COLLECTION_OPEN');
    expect((await tool(app, foreignKey, 'get_investigation_history', { investigationId })).raw).toContain('INVESTIGATION_NOT_FOUND');
    expect((await tool(app, foreignKey, 'record_answer_feedback', { investigationId, ...feedbackInput(included) })).raw)
      .toContain('INVESTIGATION_NOT_FOUND');
    expect((await tool(app, foreignKey, 'update_investigation', completion)).raw).toContain('INVESTIGATION_NOT_FOUND');

    // A new MCP instance recovers the consumed answers and can close collection after hours.
    const resumed = service(portal.origin);
    clock = AFTER_HOURS;
    // PRD-27 §5.9 (D-E27-9): the agent's own stop needs its feedback of both released answers, also after hours; nothing is closed.
    const refused = await tool(resumed, publicKey, 'stop_responses', { callId });
    expect(refused.isError).toBe(true);
    expect(refused.raw).toContain('FEEDBACK_PENDING');
    expect(refused.raw).toContain(included);
    expect(refused.raw).toContain(omitted);
    expect(await count(`SELECT count(*) AS n FROM calls WHERE id='${callId}' AND status<>'closed'`)).toBe(1);
    // The system closes the call (deadline or window): that path is not blocked. The rest of the scenario continues from there.
    await owner.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE id=$1", [callId]);
    expect((await tool(resumed, publicKey, 'update_investigation', completion)).raw).toContain('FEEDBACK_PENDING');
    const first = (await tool(resumed, publicKey, 'get_investigation_history', { investigationId, limit: 1 })).body;
    expect(first.messages).toMatchObject([{ id: questionId, author: 'user' }]);
    const second = (await tool(resumed, publicKey, 'get_investigation_history',
      { investigationId, limit: 1, cursor: first.nextCursor })).body;
    expect(second.messages).toMatchObject([{ id: included, version: 1, feedbackStatus: 'feedback_pending' }]);
    const last = (await tool(resumed, publicKey, 'get_investigation_history',
      { investigationId, limit: 1, cursor: second.nextCursor })).body;
    expect(last.messages).toMatchObject([{ id: omitted, version: 2, feedbackStatus: 'feedback_pending' }]);
    expect(last.nextCursor).toBeNull();

    const firstFeedback = { investigationId, ...feedbackInput(included) };
    const recorded = await tool(resumed, publicKey, 'record_answer_feedback', firstFeedback);
    expect(recorded.body).toMatchObject({ status: 'recorded', sharing: 'system_only' });
    expect((await tool(resumed, publicKey, 'record_answer_feedback', firstFeedback)).body).toEqual(recorded.body);
    expect((await tool(resumed, publicKey, 'record_answer_feedback', { investigationId, ...feedbackInput(omitted) })).raw)
      .toContain('ANSWER_NOT_FOUND');
    const userFeedback = await tool(resumed, publicKey, 'record_answer_feedback',
      { investigationId, ...feedbackInput(omitted, 2), origin: 'user' });
    expect(userFeedback.body).toMatchObject({ status: 'recorded' });
    expect((await tool(resumed, publicKey, 'update_investigation', completion)).raw).toContain('FEEDBACK_PENDING');
    await owner.query(`INSERT INTO answer_feedback
      (investigation_id,answer_id,answer_version,question_id,origin,request_id,input_hash,assessment)
      VALUES($1,$2,1,$3,'agent',$4,'historical-version','{}')`, [investigationId, omitted, questionId, randomUUID()]);
    expect((await tool(resumed, publicKey, 'update_investigation', completion)).raw).toContain('FEEDBACK_PENDING');
    const detail = (await tool(resumed, publicKey, 'get_investigation', { investigationId })).body;
    expect(detail).toMatchObject({ state: 'draft', version: 1, feedbackCoverage: [
      { answerId: included, agentFeedback: true, status: 'recorded' },
      { answerId: omitted, agentFeedback: false, userFeedback: true, status: 'feedback_pending' },
    ] });
    expect((await tool(resumed, publicKey, 'record_answer_feedback', { investigationId, ...feedbackInput(omitted, 2) })).isError)
      .toBe(false);
    expect((await tool(resumed, publicKey, 'update_investigation', completion)).body)
      .toMatchObject({ state: 'completed', version: 2, report: { evidence: [{ answerId: included }] } });
    const stored = (await tool(resumed, publicKey, 'get_answer_feedback', { investigationId })).body;
    expect((stored.feedback as Record<string, unknown>[]).find(row => row.feedbackId === recorded.body.feedbackId))
      .toMatchObject({ assessment: { criteria: { completeness: 'not_assessed' }, comment: firstFeedback.comment,
        specialistComment: firstFeedback.specialistComment, safetySignals: firstFeedback.safetySignals } });
    expect(await count('SELECT count(*) AS n FROM feedback_deliveries')).toBe(0);
  });

  it('enforces the same gate at the HTTP update route and allows a partial report after interruption without answers', async () => {
    const key = await issuePublicCredential(operator);
    const domainToken = (await owner.query<{ domain_token: string }>('SELECT domain_token FROM public_owners WHERE id=$1',
      [key.ownerId])).rows[0]!.domain_token;
    const app = service(portal.origin);
    const investigationId = (await tool(app, key.token, 'create_investigation', investigationInput())).body.investigationId as string;
    const { callId, questionId, identityId } = await fixtureCall(investigationId);
    await owner.query(`INSERT INTO expert_answer_drafts(call_id,question_id,identity_id,content,review_key)
      VALUES($1,$2,$3,'Undelivered draft','synthetic-review')`, [callId, questionId, identityId]);
    const http = buildApp({ pool: owner, privacy: syntheticPrivacy, requireCompletionFeedback: true });
    try {
      const origin = await http.listen({ host: '127.0.0.1', port: 0 });
      const post = (path: string, payload: Record<string, unknown>) => fetch(new URL(path, origin), { method: 'POST',
        headers: { authorization: `Bearer ${domainToken}`, 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const { report, expectedVersion, state, sourceAnswerIds } = completionInput(investigationId, 1);
      const payload = { report, expectedVersion, state, sourceAnswerIds };
      const update = () => post(`/investigations/${investigationId}`, payload);
      const open = await update();
      expect(open.status).toBe(409);
      expect(await open.json()).toMatchObject({ error: { code: 'COLLECTION_OPEN' } });
      expect((await post(`/calls/${callId}/stop-responses`, {})).status).toBe(200);
      expect(await count('SELECT count(*) AS n FROM expert_answer_drafts')).toBe(0);
      const completed = await update();
      expect(completed.status).toBe(200);
      expect(await completed.json()).toMatchObject({ state: 'completed', feedbackCoverage: [], report: { evidence: [] } });
    } finally {
      await http.close();
    }
  });

  it('returns HTTP FEEDBACK_PENDING before completion and preserves legacy completed investigations', async () => {
    const key = await issuePublicCredential(operator);
    const domainToken = (await owner.query<{ domain_token: string }>('SELECT domain_token FROM public_owners WHERE id=$1',
      [key.ownerId])).rows[0]!.domain_token;
    const app = service(portal.origin);
    const investigationId = (await tool(app, key.token, 'create_investigation', investigationInput())).body.investigationId as string;
    const { callId, questionId } = await fixtureCall(investigationId);
    const answerId = await fixtureAnswer(callId, questionId, 'Compare costs.');
    expect((await tool(app, key.token, 'stop_responses', { callId })).raw).toContain('FEEDBACK_PENDING');
    await owner.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE id=$1", [callId]);
    const http = buildApp({ pool: owner, privacy: syntheticPrivacy, requireCompletionFeedback: true });
    const { report, expectedVersion, state, sourceAnswerIds } = completionInput(investigationId, 1, answerId);
    const payload = { report, expectedVersion, state, sourceAnswerIds };
    try {
      const origin = await http.listen({ host: '127.0.0.1', port: 0 });
      const post = (suffix: string, data: Record<string, unknown>) => fetch(new URL(`/investigations/${investigationId}${suffix}`, origin),
        { method: 'POST', headers: { authorization: `Bearer ${domainToken}`, 'content-type': 'application/json' }, body: JSON.stringify(data) });
      const blocked = await post('', payload);
      expect(blocked.status).toBe(409);
      expect(await blocked.json()).toMatchObject({ error: { code: 'FEEDBACK_PENDING' } });
      expect((await post('/feedback', feedbackInput(answerId))).status).toBe(200);
      const completed = await post('', payload);
      expect(completed.status).toBe(200);
      expect(await completed.json()).toMatchObject({ state: 'completed', version: 2 });
    } finally {
      await http.close();
    }

    // Represent a historical completed row from before the gate was introduced.
    await owner.query('DELETE FROM answer_feedback WHERE investigation_id=$1', [investigationId]);
    const historical = await tool(app, key.token, 'get_investigation', { investigationId });
    expect(historical.body).toMatchObject({ state: 'completed', version: 2,
      feedbackCoverage: [{ answerId, status: 'feedback_pending' }] });
  });

  it('blocks completion while an accepted invitation remains usable and permits it after expiry', async () => {
    const { token } = await issuePublicCredential(operator);
    const app = service(portal.origin);
    const investigationId = (await tool(app, token, 'create_investigation', investigationInput())).body.investigationId as string;
    const { invitationId } = await withTransaction(owner, client => fixtureInvitation(client, investigationId, 'accepted'));
    const completion = completionInput(investigationId, 1);
    expect((await tool(app, token, 'update_investigation', completion)).raw).toContain('COLLECTION_OPEN');
    await owner.query("UPDATE whatsapp_invitations SET expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [invitationId]);
    expect((await tool(app, token, 'update_investigation', completion)).body).toMatchObject({ state: 'completed' });
  });

  it('waits for concurrent confirmation and closure and includes the newly released answer in the gate', async () => {
    const { token } = await issuePublicCredential(operator);
    const app = service(portal.origin);
    const investigationId = (await tool(app, token, 'create_investigation', investigationInput())).body.investigationId as string;
    const { callId, questionId, identityId } = await fixtureCall(investigationId);
    // A session can accept a late extra answer while it is still reserved in answered state.
    await owner.query("UPDATE calls SET status='answered',pending_message_id=NULL WHERE id=$1", [callId]);
    const sessions = new ExpertSessionService(owner);
    const client = await owner.connect();
    let updating: Promise<ToolReply> | undefined;
    try {
      await client.query('BEGIN');
      await client.query(`INSERT INTO consultation_response_windows(question_id,started_at,deadline_at)
        VALUES($1,clock_timestamp()-interval '1 minute',clock_timestamp()+interval '1 minute')`, [questionId]);
      await client.query(`INSERT INTO expert_answer_drafts(call_id,question_id,identity_id,content,review_key)
        VALUES($1,$2,$3,'Compare the two methods.','synthetic-review')`, [callId, questionId, identityId]);
      const accepted = await sessions.handle(client, { identityId, content: 'YES', receivedAt: new Date(),
        notice: () => Promise.resolve('synthetic-notice'), reviewClaimed: () => Promise.resolve(true) });
      expect(accepted.accepted).toBeDefined();
      await sessions.close(client, callId, 'The session has ended. You can receive new consultation requests.');
      updating = tool(app, token, 'update_investigation', completionInput(investigationId, 1));
      await vi.waitFor(async () => {
        const waiting = await owner.query<{ query: string }>("SELECT query FROM pg_stat_activity WHERE wait_event_type='Lock'");
        expect(waiting.rows.map(row => row.query)).toEqual([expect.stringContaining('SELECT status FROM calls WHERE investigation_id=')]);
      }, { timeout: 5000 });
      await client.query('COMMIT');
      expect((await updating).raw).toContain('FEEDBACK_PENDING');
      const history = (await tool(app, token, 'get_investigation_history', { investigationId })).body;
      expect(history.messages).toMatchObject([{ id: questionId }, { id: accepted.accepted, feedbackStatus: 'feedback_pending' }]);
    } finally {
      await client.query('ROLLBACK');
      client.release();
      await updating;
    }
  });
});

describe('M25.2 the public MCP answers the specialty directory, the match and the no-match', () => {
  const specialist = async (name: string, specialty: string, external: string) => {
    const id = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
      VALUES($1,$2,false,'whatsapp','Synthetic education','synthetic.specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`, [name, specialty])).rows[0]!.id;
    await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4)`, [id, account.namespace, `${external}@s.whatsapp.net`, WHATSAPP_CONSENT_VERSION]);
    return id;
  };
  type Directory = { experts: { id: string }[]; pagination: { nextCursor: string | null };
    search: { status: string; notice?: string; availability?: { availableSpecialists: number; specialties: { specialty: string; count: number }[]; moreSpecialties: boolean } } };

  it('lists the specialties without a subject, finds by specialization alone and explains an unmatched subject', async () => {
    const key = (await issuePublicCredential(operator)).token;
    const app = service(portal.origin);
    const ia = await specialist('Synthetic IA One', 'IA', '15551000001');
    await specialist('Synthetic Research One', 'Research', '15551000002');
    await owner.query('UPDATE expert_privacy_settings SET disclose_name=true');

    // No subject is a valid call: the directory, with nobody searched and nothing personal.
    const directory = await tool(app, key, 'get_consultation_context');
    expect(directory.isError).toBe(false);
    expect(directory.body).toMatchObject({ experts: [], pagination: { nextCursor: null }, search: { status: 'directory', availability: {
      availableSpecialists: 2, moreSpecialties: false, specialties: [{ specialty: 'IA', count: 1 }, { specialty: 'Research', count: 1 }] } } });
    expect((directory.body as Directory).search.notice).toContain('specialty directory');
    expect(JSON.stringify((directory.body as Directory).search)).not.toMatch(/Synthetic|alias|example\.test/);

    // The reported case: a subject unrelated to the specialty, qualified by the specialization.
    const found = (await tool(app, key, 'get_consultation_context', { subject: 'Weather forecasts', specialization: 'IA' })).body as Directory;
    expect(found.experts.map(expert => expert.id)).toEqual([ia]);
    expect(found.search).toEqual({ status: 'matched' });

    // An unmatched subject is explained and lists the real specialties; a listed one then finds the specialist.
    const missed = await tool(app, key, 'get_consultation_context', { subject: 'Weather forecasts' });
    expect(missed.isError).toBe(false);
    const missedBody = missed.body as Directory;
    expect(missedBody.experts).toEqual([]);
    expect(missedBody.search.status).toBe('no_match');
    expect(missedBody.search.notice).toContain('This does not mean there are no specialists');
    expect(missedBody.search.availability).toEqual({ availableSpecialists: 2, moreSpecialties: false,
      specialties: [{ specialty: 'IA', count: 1 }, { specialty: 'Research', count: 1 }] });
    const second = (await tool(app, key, 'get_consultation_context', { subject: missedBody.search.availability!.specialties[0]!.specialty })).body as Directory;
    expect(second.experts.map(expert => expert.id)).toEqual([ia]);
    expect(second.search).toEqual({ status: 'matched' });

    // Ranking-only filters and a cursor need a search term, with the explicit errors.
    const rankingOnly = await tool(app, key, 'get_consultation_context', { language: 'en' });
    expect(rankingOnly.isError).toBe(true);
    expect(rankingOnly.raw).toContain('SEARCH_TERM_REQUIRED');
    const cursorOnly = await tool(app, key, 'get_consultation_context', { cursor: 'unrelated-cursor' });
    expect(cursorOnly.isError).toBe(true);
    expect(cursorOnly.raw).toContain('INVALID_DIRECTORY_CURSOR');
  }, 120_000);
});
