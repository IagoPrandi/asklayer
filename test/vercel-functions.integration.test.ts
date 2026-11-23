import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { ADMIN_WEB_ROLE, PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { buildAccountAssets } from '../src/accounts/build.js';

// This fixture migrates the database and rewrites the passwords of the service roles, which are cluster-wide.
// It must never select a hosted or existing product database, and it must not run beside another suite.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback VERCEL FUNCTIONS TEST_DATABASE_URL ending in _test required');

const PORTAL_ORIGIN = 'https://www.askhuman.test';
const PREVIEW_HOST = 'askhuman-fixture-team.vercel.app';
const PREVIEW_ORIGIN = `https://${PREVIEW_HOST}`;
const PREVIEW_ENV = { VERCEL_ENV: 'preview', VERCEL_URL: PREVIEW_HOST };
const SECRET = 'test-only-secret-with-at-least-32-characters-0';
let owner: DatabasePool;
const roleUrls: Record<string, string> = {};
const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };

const portalEnv = (): Record<string, string> => ({
  PORTAL_ORIGIN, BETTER_AUTH_SECRET: SECRET, PORTAL_DATABASE_URL: roleUrls[PORTAL_ROLE]!,
  GOOGLE_CLIENT_ID: 'test-google-client-id', GOOGLE_CLIENT_SECRET: 'test-google-client-secret',
  RESEND_API_KEY: 'test-resend-key', PORTAL_EMAIL_FROM: 'AskHuman <login@notify.askhuman.test>',
  PORTAL_SUPPORT_EMAIL: 'support@askhuman.test', PORTAL_WHATSAPP_NUMBER: '+15550000009',
});
const adminEnv = (): Record<string, string> => ({ PORTAL_ORIGIN, BETTER_AUTH_SECRET: SECRET, ADMIN_DATABASE_URL: roleUrls[ADMIN_WEB_ROLE]!, PORTAL_SUPPORT_EMAIL: 'support@askhuman.test' });
const mcpEnv = (): Record<string, string> => ({
  PORTAL_ORIGIN, FREE_API_DATABASE_URL: roleUrls[FREE_API_ROLE]!, PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
  WHATSAPP_ACCOUNT_NAMESPACE: `baileys:${randomUUID()}`, WHATSAPP_ACCOUNT_JID: '15550000001@s.whatsapp.net',
});
const ALL_KEYS = ['PORTAL_ORIGIN', 'BETTER_AUTH_SECRET', 'PORTAL_DATABASE_URL', 'ADMIN_DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET',
  'RESEND_API_KEY', 'PORTAL_EMAIL_FROM', 'PORTAL_SUPPORT_EMAIL', 'PORTAL_WHATSAPP_NUMBER', 'FREE_API_DATABASE_URL', 'PAYMENTS_ENABLED',
  'WHATSAPP_PAID_ENABLED', 'WHATSAPP_ACCOUNT_NAMESPACE', 'WHATSAPP_ACCOUNT_JID', 'DATABASE_URL', 'DATABASE_URL_UNPOOLED', 'ADMIN_RUNBOOK_URL',
  'FREE_PUBLIC_ALLOWED_ORIGINS', 'VERCEL_ENV', 'VERCEL_URL'];
/** Imports the real function entry with exactly this environment: every other variable is removed first. */
async function load<T>(file: string, env: Record<string, string>): Promise<T> {
  vi.resetModules();
  for (const key of ALL_KEYS) vi.stubEnv(key, undefined);
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return ((await import(file)) as { default: T }).default;
}
type NodeHandler = (request: IncomingMessage, response: ServerResponse) => Promise<void>;
const servers: Server[] = [];
async function serve(handler: NodeHandler): Promise<string> {
  const server = createServer((request, response) => { handler(request, response).catch(() => { response.statusCode = 500; response.end(); }); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  servers.push(server);
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
const navigation = { accept: 'text/html', 'sec-fetch-mode': 'navigate' };

describe('Vercel deployment origin', () => {
  const entries = [['../api/portal.ts', portalEnv], ['../api/admin.ts', adminEnv], ['../api/mcp.ts', mcpEnv]] as const;

  it.each(entries)('requires a generated Preview hostname for %s', async (entry, env) => {
    for (const host of [undefined, 'https://askhuman.vercel.app', 'askhuman.vercel.app:443', 'askhuman.example.test']) {
      await expect(load(entry, { ...env(), VERCEL_ENV: 'preview', ...(host !== undefined ? { VERCEL_URL: host } : {}) }))
        .rejects.toThrow('A Vercel-provided preview hostname is required');
    }
  });

  it.each(entries)('keeps Production explicit for %s even with a generated deployment URL', async (entry, env) => {
    const settings: Record<string, string> = { ...env(), ...PREVIEW_ENV, VERCEL_ENV: 'production' };
    delete settings.PORTAL_ORIGIN;
    await expect(load(entry, settings)).rejects.toThrow('PORTAL_ORIGIN is required');
  });

  it('publishes Preview issuer and resources without PORTAL_ORIGIN', async () => {
    const settings: Record<string, string> = { ...portalEnv(), ...PREVIEW_ENV };
    delete settings.PORTAL_ORIGIN;
    const origin = await serve(await load<NodeHandler>('../api/portal.ts', settings));
    const issuer = await fetch(`${origin}/.well-known/oauth-authorization-server/api/auth`);
    expect(issuer.status).toBe(200);
    expect(await issuer.json()).toMatchObject({ issuer: `${PREVIEW_ORIGIN}/api/auth`, jwks_uri: `${PREVIEW_ORIGIN}/api/auth/jwks` });
    const resource = await fetch(`${origin}/.well-known/oauth-protected-resource/mcp`);
    expect(resource.status).toBe(200);
    expect(await resource.json()).toMatchObject({ resource: `${PREVIEW_ORIGIN}/mcp`, authorization_servers: [`${PREVIEW_ORIGIN}/api/auth`] });
  });

  it('uses the generated origin for Preview admin POST checks and the MCP challenge even when PORTAL_ORIGIN is set', async () => {
    const origin = await serve(await load<NodeHandler>('../api/admin.ts', { ...adminEnv(), ...PREVIEW_ENV }));
    const signOut = (browserOrigin: string) => fetch(`${origin}/admin/sign-out`, { method: 'POST', redirect: 'manual',
      headers: { origin: browserOrigin, 'content-type': 'application/json' }, body: '{}' });
    expect((await signOut(PORTAL_ORIGIN)).status).toBe(403);
    expect((await signOut(PREVIEW_ORIGIN)).status).toBe(200);
    const handler = await load<{ fetch(request: Request): Promise<Response> }>('../api/mcp.ts', { ...mcpEnv(), ...PREVIEW_ENV });
    const result = await handler.fetch(new Request(`${PREVIEW_ORIGIN}/mcp`, { method: 'POST' }));
    expect(result.status).toBe(401);
    expect(result.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${PREVIEW_ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
  });
});

beforeAll(async () => {
  owner = track(createPool(url));
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  await installFreeDatabaseRoles(owner);
  for (const role of [PORTAL_ROLE, ADMIN_WEB_ROLE, FREE_API_ROLE]) {
    const password = randomBytes(32).toString('hex');
    await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
    const connection = new URL(url); connection.username = role; connection.password = password;
    roleUrls[role] = connection.toString();
  }
  await buildAccountAssets();
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
}, 120_000);
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });
afterAll(async () => {
  for (const server of servers) await new Promise(resolve => server.close(resolve));
  await owner?.end();
});

describe('api/portal.ts', () => {
  it.each(['PORTAL_ORIGIN', 'BETTER_AUTH_SECRET', 'PORTAL_DATABASE_URL', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'RESEND_API_KEY',
    'PORTAL_EMAIL_FROM', 'PORTAL_SUPPORT_EMAIL', 'PORTAL_WHATSAPP_NUMBER'])('stops at startup without %s', async key => {
    const env = portalEnv(); delete env[key];
    await expect(load('../api/portal.ts', env)).rejects.toThrow(`${key} is required`);
  });

  it('serves the sign-in page, the bundled script and the OAuth metadata on the portal role', async () => {
    const origin = await serve(await load<NodeHandler>('../api/portal.ts', portalEnv()));
    const page = await fetch(`${origin}/sign-in?next=/expert&lang=pt-BR`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("script-src 'self'");
    expect(await page.text()).toContain('/portal-assets/sign-in.js');
    expect((await fetch(`${origin}/portal-assets/sign-in.js`)).status).toBe(200);
    expect((await fetch(`${origin}/portal-assets/accounts.css`)).headers.get('content-type')).toContain('text/css');
    const metadata = await fetch(`${origin}/.well-known/oauth-authorization-server/api/auth`);
    expect(metadata.status).toBe(200);
    expect(((await metadata.json()) as { issuer: string }).issuer).toBe(`${PORTAL_ORIGIN}/api/auth`);
    expect((await fetch(`${origin}/app`, { redirect: 'manual', headers: navigation })).status).toBe(302);
  });

  it('refuses to serve with a database role that holds more than the portal may, logging only the code', async () => {
    const written: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { written.push(String(chunk)); return true; });
    const origin = await serve(await load<NodeHandler>('../api/portal.ts', { ...portalEnv(), PORTAL_DATABASE_URL: roleUrls[ADMIN_WEB_ROLE]! }));
    expect((await fetch(`${origin}/sign-in`)).status).toBe(500);
    expect(written).toContain('PORTAL_START_FAILED ACCOUNT_DATABASE_ROLE_MISMATCH\n');
    expect(written.join('')).not.toContain('postgres://');
  });

  it('uses the Vercel client address and prunes expired authentication rate buckets with the portal role', async () => {
    const origin = await serve(await load<NodeHandler>('../api/portal.ts', portalEnv()));
    const edge = '203.0.113.17';
    const spoofed = '198.51.100.7';
    const edgeBucket = `${edge}|/get-session`;
    const session = () => fetch(`${origin}/api/auth/get-session`, {
      headers: { 'x-vercel-forwarded-for': edge, 'x-real-ip': spoofed, 'x-forwarded-for': spoofed },
    });
    expect((await session()).status).toBe(200);
    const buckets = await owner.query<{ key: string }>('SELECT key FROM "rateLimit" WHERE key LIKE $1 OR key LIKE $2',
      [`${edge}%`, `${spoofed}%`]);
    expect(buckets.rows.map(row => row.key)).toEqual([edgeBucket]);

    const current = Date.now();
    await owner.query('UPDATE "rateLimit" SET "lastRequest"=$1 WHERE key=$2', [current - 3_600_000, edgeBucket]);
    await owner.query(`INSERT INTO "rateLimit" (id,key,count,"lastRequest") VALUES
      ('old-probe','old-probe',1,$1), ('current-probe','current-probe',1,$2)`, [current - 3_600_000, current]);

    expect((await session()).status).toBe(200);
    const remaining = await owner.query<{ key: string }>(`SELECT key FROM "rateLimit" WHERE key IN ('old-probe','current-probe',$1) ORDER BY key`,
      [edgeBucket]);
    expect(remaining.rows.map(row => row.key)).toEqual([edgeBucket, 'current-probe']);
  });
});

describe('api/admin.ts', () => {
  it.each(['PORTAL_ORIGIN', 'BETTER_AUTH_SECRET', 'ADMIN_DATABASE_URL'])('stops at startup without %s', async key => {
    const env = adminEnv(); delete env[key];
    await expect(load('../api/admin.ts', env)).rejects.toThrow(`${key} is required`);
  });

  it('needs neither Google, Resend nor the WhatsApp number, and sends a visitor without a session to the sign-in', async () => {
    const origin = await serve(await load<NodeHandler>('../api/admin.ts', adminEnv()));
    const page = await fetch(`${origin}/admin`, { redirect: 'manual', headers: navigation });
    expect(page.status).toBe(302);
    expect(page.headers.get('location')).toBe('/sign-in?next=%2Fadmin');
    expect((await fetch(`${origin}/portal-assets/admin.js`)).status).toBe(200);
    expect((await fetch(`${origin}/sign-in`)).status).toBe(404);
  });

  it('accepts the optional runbook address only as an HTTPS URL', async () => {
    await expect(load('../api/admin.ts', { ...adminEnv(), ADMIN_RUNBOOK_URL: 'http://docs.example.test/runbook' })).rejects.toThrow('ADMIN_RUNBOOK_URL must be an absolute HTTPS URL');
    expect(await load('../api/admin.ts', { ...adminEnv(), ADMIN_RUNBOOK_URL: 'https://docs.example.test/runbook' })).toBeTypeOf('function');
  });

  it('refuses to serve with the portal role', async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const origin = await serve(await load<NodeHandler>('../api/admin.ts', { ...adminEnv(), ADMIN_DATABASE_URL: roleUrls[PORTAL_ROLE]! }));
    expect((await fetch(`${origin}/admin`)).status).toBe(500);
  });
});

describe('api/mcp.ts', () => {
  it.each(['PORTAL_ORIGIN', 'FREE_API_DATABASE_URL'])('stops at startup without %s', async key => {
    const env = mcpEnv(); delete env[key];
    await expect(load('../api/mcp.ts', env)).rejects.toThrow();
  });

  it('is a Fetch handler that challenges an unauthenticated POST with the portal metadata and answers 404 elsewhere', async () => {
    const handler = await load<{ fetch(request: Request): Promise<Response> }>('../api/mcp.ts', mcpEnv());
    const post = (path: string) => handler.fetch(new Request(`https://www.askhuman.test${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }));
    const challenge = await post('/mcp');
    expect(challenge.status).toBe(401);
    expect(challenge.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${PORTAL_ORIGIN}/.well-known/oauth-protected-resource/mcp"`);
    expect((await post('/api/mcp')).status).toBe(404);
    expect((await handler.fetch(new Request('https://www.askhuman.test/mcp'))).status).toBe(405);
  });
});
