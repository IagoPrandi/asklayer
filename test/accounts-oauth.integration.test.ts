import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { buildPortalApp } from '../src/accounts/app.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { CapturingMailer, attribute, cookieOf, freshAddress, navigate, pkce, postJson, signInWithLink, startPortal, type RunningPortal } from './helpers/portal-server.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback ACCOUNTS TEST_DATABASE_URL ending in _test required');

const REDIRECT = 'http://127.0.0.1:9/callback';
const SCOPE = 'openid profile email offline_access';
const CIMD_CLIENT = 'https://client.example/oauth/metadata.json';
let owner: DatabasePool, portal: DatabasePool;
let running: RunningPortal;
let mailer: CapturingMailer;

const cimdDocument = (overrides: Record<string, unknown> = {}) => ({ client_id: CIMD_CLIENT, client_name: 'CIMD App',
  redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code'], response_types: ['code'], ...overrides });
let cimdBody: Record<string, unknown> = cimdDocument();
const fetchClientMetadata = (input: RequestInfo | URL): Promise<Response> => {
  if (new Request(input).url !== CIMD_CLIENT) return Promise.resolve(new Response('', { status: 404 }));
  return Promise.resolve(new Response(JSON.stringify(cimdBody), { headers: { 'content-type': 'application/json', 'cache-control': 'max-age=0' } }));
};

beforeAll(async () => {
  owner = createPool(url); owner.on('error', () => undefined);
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  const password = randomBytes(32).toString('hex');
  await owner.query(`ALTER ROLE ${PORTAL_ROLE} LOGIN PASSWORD '${password}'`);
  const connection = new URL(url); connection.username = PORTAL_ROLE; connection.password = password;
  portal = createPool(connection.toString()); portal.on('error', () => undefined);
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  mailer = new CapturingMailer();
  running = await startPortal({ pool: portal, mailer, fetchClientMetadata });
}, 120_000);
afterAll(async () => { await running?.close(); await Promise.all([portal?.end(), owner?.end()]); });
beforeEach(async () => {
  // Accounts, clients, consents, tokens and limits are per test; the signing key and the MCP resource row stay.
  await owner.query('TRUNCATE "user","verification","rateLimit" CASCADE');
  cimdBody = cimdDocument();
});

const register = async (body: Record<string, unknown> = {}, headers: Record<string, string> = {}) => {
  // A server-to-server call, like Claude or ChatGPT: no Origin header.
  const response = await fetch(`${running.origin}/api/auth/oauth2/register`, { method: 'POST',
    headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress(), ...headers },
    body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Test App', token_endpoint_auth_method: 'none', ...body }) });
  return { status: response.status, body: await response.json() as Record<string, unknown> };
};
const registered = async (body: Record<string, unknown> = {}) => (await register(body)).body.client_id as string;
const authorizeUrl = (clientId: string, challenge: string, extra: Record<string, string> = {}) => new URL(`${running.origin}/api/auth/oauth2/authorize?${new URLSearchParams({
  response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256',
  state: 'state-value', scope: SCOPE, resource: `${running.origin}/mcp`, ...extra })}`);
const tokenRequest = (form: Record<string, string>) => fetch(`${running.origin}/api/auth/oauth2/token`, { method: 'POST',
  headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': freshAddress() }, body: new URLSearchParams(form) });
const claims = (token: string) => JSON.parse(Buffer.from(token.split('.')[1]!, 'base64url').toString('utf8')) as Record<string, unknown>;

/** Drives the browser half of the flow up to the consent page, like a person approving in Claude or ChatGPT. */
async function reachConsent(clientId: string, email = 'person@example.org', extra: Record<string, string> = {}) {
  const { verifier, challenge } = pkce();
  const authorize = await navigate(authorizeUrl(clientId, challenge, extra));
  expect(authorize.status).toBe(302);
  const signIn = await navigate(new URL(authorize.location!, running.origin));
  expect(signIn.status).toBe(200);
  const next = attribute(signIn.body, 'data-next');
  const { cookie, location } = await signInWithLink(running, mailer, email, next);
  const resumed = await navigate(new URL(location, running.origin), cookie);
  expect(resumed.status).toBe(302);
  const consentUrl = new URL(resumed.location!, running.origin);
  const page = await navigate(consentUrl, cookie);
  return { verifier, challenge, cookie, signIn, next, consentUrl, page };
}
const decide = async (flow: Awaited<ReturnType<typeof reachConsent>>, accept: boolean) => {
  const response = await postJson(running.origin, '/api/auth/oauth2/consent', { accept, oauth_query: flow.consentUrl.search.slice(1) }, { cookie: flow.cookie });
  expect(response.status).toBe(200);
  return new URL(((await response.json()) as { url: string }).url);
};
const redeem = (clientId: string, code: string, verifier: string) => tokenRequest({ grant_type: 'authorization_code', code,
  redirect_uri: REDIRECT, client_id: clientId, code_verifier: verifier, resource: `${running.origin}/mcp` });

describe('M21.3.1 discovery metadata', () => {
  it('publishes the resource and authorization-server metadata, announcing CIMD and public clients as Claude requires', async () => {
    const resource = await fetch(`${running.origin}/.well-known/oauth-protected-resource/mcp`);
    expect(resource.status).toBe(200);
    expect(await resource.json()).toMatchObject({ resource: `${running.origin}/mcp`, authorization_servers: [`${running.origin}/api/auth`] });
    expect((await (await fetch(`${running.origin}/.well-known/oauth-protected-resource`)).json() as { resource: string }).resource).toBe(`${running.origin}/mcp`);
    const server = await (await fetch(`${running.origin}/.well-known/oauth-authorization-server/api/auth`)).json() as Record<string, unknown>;
    expect(server).toMatchObject({ issuer: `${running.origin}/api/auth`, client_id_metadata_document_supported: true,
      authorization_endpoint: `${running.origin}/api/auth/oauth2/authorize`, token_endpoint: `${running.origin}/api/auth/oauth2/token`,
      registration_endpoint: `${running.origin}/api/auth/oauth2/register`, jwks_uri: `${running.origin}/api/auth/jwks`,
      code_challenge_methods_supported: ['S256'] });
    expect(server.token_endpoint_auth_methods_supported).toContain('none');
    expect(server.response_types_supported).toEqual(['code']);
  });
});

describe('M21.3.1 the Origin rule of the portal POSTs', () => {
  it('lets the server-to-server OAuth endpoints answer without an Origin header', async () => {
    expect((await register()).status).toBe(201);
    const token = await tokenRequest({ grant_type: 'authorization_code', code: 'unknown', redirect_uri: REDIRECT, client_id: 'unknown', code_verifier: 'x'.repeat(43) });
    expect(token.status).toBe(400);
    expect(await token.json()).toMatchObject({ error: expect.stringMatching(/invalid_/) as unknown });
    const revoke = await fetch(`${running.origin}/api/auth/oauth2/revoke`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': freshAddress() },
      body: new URLSearchParams({ token: 'unknown', client_id: 'unknown' }) });
    expect(revoke.status).not.toBe(403);
    const introspect = await fetch(`${running.origin}/api/auth/oauth2/introspect`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', 'x-real-ip': freshAddress() },
      body: new URLSearchParams({ token: 'unknown', client_id: 'unknown' }) });
    expect(introspect.status).toBe(401);
    expect(await introspect.json()).toMatchObject({ error: 'invalid_client' });
  });

  it.each([
    ['register', 'a foreign Origin', { origin: 'https://evil.example' }],
    ['register', 'a null Origin', { origin: 'null' }],
    ['register', 'a cross-site browser request without Origin', { 'sec-fetch-site': 'cross-site' }],
    ['token', 'a foreign Origin', { origin: 'https://evil.example' }],
    ['revoke', 'a foreign Origin', { origin: 'https://evil.example' }],
    ['introspect', 'a foreign Origin', { origin: 'https://evil.example' }],
  ])('refuses %s with %s', async (endpoint, _case, headers) => {
    const response = await fetch(`${running.origin}/api/auth/oauth2/${endpoint}`, { method: 'POST',
      headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress(), ...headers },
      body: JSON.stringify({ redirect_uris: [REDIRECT], client_name: 'Evil', token_endpoint_auth_method: 'none' }) });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: { code: 'ORIGIN_FORBIDDEN' } });
    expect(await owner.query('SELECT 1 FROM "oauthClient"')).toHaveProperty('rowCount', 0);
  });

  it.each([
    ['consent', '/api/auth/oauth2/consent'],
    ['magic link', '/api/auth/sign-in/magic-link'],
    ['sign-out', '/api/auth/sign-out'],
    ['client creation', '/api/auth/oauth2/create-client'],
    ['token with a trailing slash', '/api/auth/oauth2/token/'],
    ['another OAuth path', '/api/auth/oauth2/continue'],
  ])('still requires the portal Origin for the browser POST %s', async (_name, path) => {
    const bare = await fetch(`${running.origin}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': freshAddress() }, body: '{}' });
    expect(bare.status).toBe(403);
    expect((await bare.json() as { error: { code: string } }).error.code).toBe('ORIGIN_FORBIDDEN');
    const other = await postJson(running.origin, path, {}, { origin: 'https://evil.example' });
    expect(other.status).toBe(403);
    expect((await postJson(running.origin, path, {})).status).not.toBe(403);
  });
});

describe('M21.3.1 registration, PKCE and clients', () => {
  it('registers a public client dynamically and links it to the MCP resource, never granting client credentials', async () => {
    const created = await register();
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ client_name: 'Test App', token_endpoint_auth_method: 'none', grant_types: ['authorization_code'],
      resources: [`${running.origin}/mcp`] });
    expect(created.body).not.toHaveProperty('client_secret');
    const credentials = await register({ token_endpoint_auth_method: 'client_secret_basic', grant_types: ['client_credentials'] });
    expect(credentials.status).toBe(400);
    expect(await owner.query('SELECT 1 FROM "oauthClient"')).toHaveProperty('rowCount', 1);
  });

  it('requires PKCE with S256 at authorization and at the token endpoint', async () => {
    const clientId = await registered();
    const { challenge, verifier } = pkce();
    const missing = new URL(authorizeUrl(clientId, challenge));
    missing.searchParams.delete('code_challenge'); missing.searchParams.delete('code_challenge_method');
    const plain = authorizeUrl(clientId, challenge, { code_challenge_method: 'plain' });
    for (const target of [missing, plain]) {
      const result = await navigate(target);
      expect(result.status).toBe(302);
      const location = new URL(result.location!, running.origin);
      expect(location.pathname).not.toBe('/sign-in');
      expect(location.searchParams.get('error')).toBe('invalid_request');
    }
    const flow = await reachConsent(clientId);
    const code = (await decide(flow, true)).searchParams.get('code')!;
    const wrong = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId, code_verifier: pkce().verifier });
    expect(wrong.status).toBe(400);
    const none = await tokenRequest({ grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: clientId });
    expect(none.status).toBe(400);
    expect(verifier).toHaveLength(43);
  });
});

describe('M21.3.1 sign-in and consent pages', () => {
  it('sends the person through sign-in and consent and issues a JWT access token for the MCP resource', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    // Sign-in resumes the exact authorization request, without the signature fields.
    expect(flow.next.startsWith('/api/auth/oauth2/authorize?')).toBe(true);
    const resumed = new URLSearchParams(flow.next.split('?')[1]);
    expect([...resumed.keys()].filter(key => key === 'sig' || key === 'exp' || key.startsWith('ba_'))).toEqual([]);
    expect(resumed.get('client_id')).toBe(clientId);
    expect(flow.page.status).toBe(200);
    expect(flow.page.body).toContain('<html lang="en">');
    expect(flow.page.body).toContain('Allow Test App to use AskHuman?');
    expect(flow.page.body).toContain('Test App is asking to connect to your AskHuman account as person@example.org.');
    for (const label of ['Confirm who you are', 'See your name', 'See your email address', 'Stay connected until you revoke access'])
      expect(flow.page.body).toContain(`<li>${label}</li>`);
    expect(flow.page.body).toContain('It will return you to 127.0.0.1:9.');
    expect(flow.page.body.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/consent.js" defer>']);
    expect(flow.page.body).not.toMatch(/\son[a-z]+=/);
    const code = (await decide(flow, true)).searchParams;
    expect(code.get('state')).toBe('state-value');
    expect(code.get('iss')).toBe(`${running.origin}/api/auth`);
    const tokens = await (await redeem(clientId, code.get('code')!, flow.verifier)).json() as { access_token: string; refresh_token: string; token_type: string };
    expect(tokens.token_type).toBe('Bearer');
    const header = JSON.parse(Buffer.from(tokens.access_token.split('.')[0]!, 'base64url').toString('utf8')) as Record<string, unknown>;
    expect(header).toMatchObject({ typ: 'at+jwt', alg: 'EdDSA' });
    const payload = claims(tokens.access_token);
    expect(payload).toMatchObject({ iss: `${running.origin}/api/auth`, azp: clientId });
    expect(payload.aud).toContain(`${running.origin}/mcp`);
    const userId = (await owner.query<{ id: string }>(`SELECT id FROM "user" WHERE email='person@example.org'`)).rows[0]!.id;
    expect(payload.sub).toBe(userId);
    const refreshed = await tokenRequest({ grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: clientId, resource: `${running.origin}/mcp` });
    expect(refreshed.status).toBe(200);
  });

  it('renders the consent page in Portuguese under the strict CSP and keeps the request in the language links', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    const portuguese = await navigate(`${flow.consentUrl.href}&lang=pt-BR`, flow.cookie);
    expect(portuguese.status).toBe(200);
    expect(portuguese.body).toContain('<html lang="pt-BR">');
    expect(portuguese.body).toContain('Permitir que Test App use o AskHuman?');
    expect(portuguese.body).toContain('Confirmar quem você é');
    expect(portuguese.body).toContain('>Permitir</button>');
    expect(portuguese.body).toContain('>Negar</button>');
    expect(attribute(portuguese.body, 'data-oauth-query')).toBe(flow.consentUrl.search.slice(1));
    const headers = await fetch(flow.consentUrl, { headers: { cookie: flow.cookie } });
    expect(headers.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(headers.headers.get('content-security-policy')).not.toContain('unsafe-inline');
    expect(headers.headers.get('cache-control')).toBe('no-store');
    expect(headers.headers.get('x-frame-options')).toBe('DENY');
    // The language picker is a GET form: its hidden fields carry the signed request, the select adds the language.
    const picker = flow.signIn.body.match(/<form class="language-picker" method="get" action="([^"]*)">(.*?)<label/)!;
    const target = new URL(picker[1]!, running.origin);
    for (const [, name, value] of picker[2]!.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)) target.searchParams.append(name!, value!.replace(/&amp;/g, '&'));
    target.searchParams.set('lang', 'pt-BR');
    const signIn = await navigate(target);
    expect(signIn.body).toContain('<html lang="pt-BR">');
    expect(signIn.body).toContain('Entrar no AskHuman');
  });

  it('answers Deny with access_denied and issues no code, consent or token', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    const denied = await decide(flow, false);
    expect(denied.origin + denied.pathname).toBe(REDIRECT);
    expect(denied.searchParams.get('error')).toBe('access_denied');
    expect(denied.searchParams.get('state')).toBe('state-value');
    expect(denied.searchParams.has('code')).toBe(false);
    expect(await owner.query('SELECT 1 FROM "oauthConsent"')).toHaveProperty('rowCount', 0);
    expect(await owner.query('SELECT 1 FROM "oauthRefreshToken"')).toHaveProperty('rowCount', 0);
  });

  it('refuses a forged, absent or unmatched authorization request on the consent and sign-in pages', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    const forged = new URL(flow.consentUrl); forged.searchParams.set('state', 'tampered');
    for (const target of [forged, new URL(`${running.origin}/consent`), new URL(`${running.origin}/consent?client_id=${clientId}`)]) {
      const page = await navigate(target, flow.cookie);
      expect(page.status).toBe(400);
      expect(page.body).toContain('This authorization request is invalid or has expired.');
      expect(page.body).not.toContain('id="accept"');
    }
    const signIn = new URL(`${running.origin}/sign-in${flow.consentUrl.search}`); signIn.searchParams.set('scope', 'openid admin');
    const refused = await navigate(signIn);
    expect(refused.status).toBe(400);
    expect(refused.body).toContain('This authorization request is invalid or has expired.');
    expect(refused.body).not.toContain('id="google"');
    // A real request survives only for the signed parameters: the consent endpoint repeats the check.
    const tampered = await postJson(running.origin, '/api/auth/oauth2/consent', { accept: true, oauth_query: forged.search.slice(1) }, { cookie: flow.cookie });
    expect(tampered.status).toBeGreaterThanOrEqual(400);
    expect(await owner.query('SELECT 1 FROM "oauthConsent"')).toHaveProperty('rowCount', 0);
  });

  it('sends a visitor without a session from the consent page back to sign-in with the same request', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    const anonymous = await navigate(flow.consentUrl);
    expect(anonymous.status).toBe(302);
    const back = new URL(anonymous.location!, running.origin);
    expect(back.pathname).toBe('/sign-in');
    expect(back.searchParams.get('client_id')).toBe(clientId);
    expect((await navigate(back)).status).toBe(200);
  });

  it('shows an explicit message when the application no longer exists', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    await owner.query('DELETE FROM "oauthClient" WHERE "clientId"=$1', [clientId]);
    const page = await navigate(flow.consentUrl, flow.cookie);
    expect(page.status).toBe(404);
    expect(page.body).toContain('This application could not be found.');
  });

  it('continues an authorization that needs a fresh login without sending the person back to sign-in', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId, 'person@example.org', { prompt: 'login consent', max_age: '0' });
    expect(new URLSearchParams(flow.next.split('?')[1]).get('prompt')).toBe('consent');
    expect(new URLSearchParams(flow.next.split('?')[1]).has('max_age')).toBe(false);
    expect(flow.page.status).toBe(200);
    expect(flow.page.body).toContain('id="accept"');
  });

  it('accepts the long authorization continuation as callback for Google sign-in and refuses anything over 2048 characters', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    const social = await postJson(running.origin, '/api/auth/sign-in/social', { provider: 'google', callbackURL: flow.next });
    expect(social.status).toBe(200);
    expect(new URL(((await social.json()) as { url: string }).url).origin).toBe('https://accounts.google.com');
    const oversized = await postJson(running.origin, '/api/auth/sign-in/social', { provider: 'google', callbackURL: `/api/auth/oauth2/authorize?state=${'a'.repeat(2040)}` });
    expect(oversized.status).toBe(400);
  });

  it('serves the bundled consent script', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'askhuman-consent-assets-'));
    await buildAccountAssets(directory);
    const served = await buildPortalApp({ pool: portal, mailer, logger: false, assets: pathToFileURL(`${directory}/`),
      config: { origin: running.origin, secret: 'test-only-secret-with-at-least-32-characters-0', google: { clientId: 'a', clientSecret: 'b' },
        whatsappNumber: '+15550000009', supportEmail: 'support@askhuman.test' } });
    try {
      const script = await served.inject({ method: 'GET', url: '/portal-assets/consent.js' });
      expect(script.statusCode).toBe(200);
      expect(script.headers['content-type']).toContain('application/javascript');
      expect(script.body).toContain('/oauth2/consent');
    } finally { await served.close(); await rm(directory, { recursive: true, force: true }); }
  });
});

describe('M21.3.1 the bundled consent script', () => {
  type Listener = () => void;
  async function run(respond: () => Promise<{ ok: boolean; body: unknown }>) {
    const directory = await mkdtemp(join(tmpdir(), 'askhuman-consent-script-'));
    try {
      await buildAccountAssets(directory);
      const source = await readFile(join(directory, 'consent.js'), 'utf8');
      const listeners = new Map<string, Listener>();
      const element = (id: string) => ({ id, textContent: id, disabled: false, hidden: true, dataset: { working: 'Working…' },
        addEventListener: (_event: string, listener: (event: { currentTarget: unknown }) => void) => { listeners.set(id, () => listener({ currentTarget: buttons[id] })); } });
      const buttons: Record<string, ReturnType<typeof element>> = { accept: element('accept'), deny: element('deny') };
      const failure = element('form-error');
      const panel = { dataset: { auth: '/api/auth', oauthQuery: 'client_id=abc&sig=xyz', messages: JSON.stringify({ FAILED: 'Failed.' }) } };
      const requests: { url: string; init: { method: string; credentials: string; body: string } }[] = [];
      const navigations: string[] = [];
      const sandbox = {
        document: {
          querySelector: (selector: string) => selector === '#consent' ? panel : selector === '#form-error' ? failure : buttons[selector.slice(1)] ?? null,
          querySelectorAll: () => Object.values(buttons),
        },
        fetch: (target: string, init: { method: string; credentials: string; body: string }) => {
          requests.push({ url: target, init });
          return respond().then(result => ({ ok: result.ok, json: () => Promise.resolve(result.body) }));
        },
        location: { href: 'http://portal.test/consent', assign: (target: string) => { navigations.push(target); } },
        URL, JSON,
      };
      runInNewContext(source, sandbox);
      return { listeners, requests, navigations, failure, buttons };
    } finally { await rm(directory, { recursive: true, force: true }); }
  }
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));

  it('posts the verified query to the consent endpoint on the same origin and follows the returned redirect', async () => {
    const page = await run(() => Promise.resolve({ ok: true, body: { redirect: true, url: 'http://127.0.0.1:9/callback?code=c&state=s' } }));
    page.listeners.get('accept')!(); await settle();
    expect(page.requests).toHaveLength(1);
    expect(page.requests[0]!.url).toBe('/api/auth/oauth2/consent');
    expect(page.requests[0]!.init).toMatchObject({ method: 'POST', credentials: 'same-origin' });
    expect(JSON.parse(page.requests[0]!.init.body)).toEqual({ accept: true, oauth_query: 'client_id=abc&sig=xyz' });
    expect(page.navigations).toEqual(['http://127.0.0.1:9/callback?code=c&state=s']);
    page.listeners.get('deny')!(); await settle();
    expect(JSON.parse(page.requests[1]!.init.body)).toMatchObject({ accept: false });
  });

  it.each([
    ['a server error', { ok: false, body: { error: 'x' } }],
    ['a redirect that would run code', { ok: true, body: { url: 'javascript:alert(1)' } }],
    ['a response without a redirect', { ok: true, body: {} }],
  ])('shows an explicit error and re-enables the buttons after %s', async (_name, reply) => {
    const page = await run(() => Promise.resolve(reply));
    page.listeners.get('accept')!(); await settle();
    expect(page.navigations).toEqual([]);
    expect(page.failure.textContent).toBe('Failed.');
    expect(page.failure.hidden).toBe(false);
    expect(page.buttons.accept!.disabled).toBe(false);
    expect(page.buttons.accept!.textContent).toBe('accept');
  });
});

describe('M21.3.1 Client ID Metadata Documents and token safety', () => {
  it('resolves a CIMD client from its metadata document and completes the flow', async () => {
    const flow = await reachConsent(CIMD_CLIENT);
    expect(flow.page.status).toBe(200);
    expect(flow.page.body).toContain('Allow CIMD App to use AskHuman?');
    const code = (await decide(flow, true)).searchParams.get('code')!;
    const tokens = await (await redeem(CIMD_CLIENT, code, flow.verifier)).json() as { access_token: string };
    expect(claims(tokens.access_token)).toMatchObject({ azp: CIMD_CLIENT });
    expect((await owner.query<{ clientId: string }>('SELECT "clientId" FROM "oauthClient"')).rows).toEqual([{ clientId: CIMD_CLIENT }]);
  });

  it('refuses a metadata document that names another client_id', async () => {
    cimdBody = cimdDocument({ client_id: 'https://other.example/oauth/metadata.json' });
    const { challenge } = pkce();
    const refused = await navigate(authorizeUrl(CIMD_CLIENT, challenge));
    expect(refused.status).not.toBe(200);
    expect(refused.location ?? '').not.toContain('/sign-in');
    expect(await owner.query('SELECT 1 FROM "oauthClient"')).toHaveProperty('rowCount', 0);
  });

  it('revokes the tokens issued for a code that is redeemed twice and keeps the grants minimal', async () => {
    const clientId = await registered();
    const flow = await reachConsent(clientId);
    const code = (await decide(flow, true)).searchParams.get('code')!;
    const first = await (await redeem(clientId, code, flow.verifier)).json() as { refresh_token: string };
    expect((await redeem(clientId, code, flow.verifier)).status).toBe(400);
    const afterReplay = await tokenRequest({ grant_type: 'refresh_token', refresh_token: first.refresh_token, client_id: clientId, resource: `${running.origin}/mcp` });
    expect(afterReplay.status).toBe(400);
    expect(await owner.query('SELECT 1 FROM "oauthRefreshToken"')).toHaveProperty('rowCount', 0);
    // Consents are deleted only by revoking a connected app (M21.4, covered in accounts-app.integration.test.ts).
    for (const sql of ['DELETE FROM "oauthClient"', 'DELETE FROM "oauthClientResource"', 'DELETE FROM "oauthClientAssertion"', 'DELETE FROM "oauthResource"'])
      await expect(portal.query(sql)).rejects.toMatchObject({ code: '42501' });
    expect(cookieOf(['a=b; Path=/'])).toBe('a=b');
  });
});
