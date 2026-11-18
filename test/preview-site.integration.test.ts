import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FileMailer } from '../scripts/lib/file-mailer.js';
import { startPreviewSite, type PreviewSite } from '../scripts/lib/preview-site.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { cookieOf, freePort, navigate, pkce, postJson } from './helpers/portal-server.js';

// This fixture migrates the database and rewrites the passwords of the service roles, which are cluster-wide.
// It must never select a hosted or existing product database, and it must not run beside another suite.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback PREVIEW TEST_DATABASE_URL ending in _test required');

let directory: string;
let site: PreviewSite;
let port: number;
let owner: DatabasePool;
let databaseCreated = false;
const database = `askhuman_site_${randomUUID().replaceAll('-', '')}_test`;
const target = new URL(url);
target.pathname = `/${database}`;
const options = () => ({ databaseUrl: target.toString(), port, mailDirectory: join(directory, 'mail'), operatorFile: join(directory, 'operator.env'), mailer: 'file' });

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'askhuman-preview-'));
  owner = createPool(url);
  await owner.query(`CREATE DATABASE ${database}`);
  databaseCreated = true;
  await buildAccountAssets();
  port = await freePort();
  site = await startPreviewSite(options());
}, 120_000);
afterAll(async () => {
  await site?.close();
  if (databaseCreated) await owner.query(`DROP DATABASE ${database} WITH (FORCE)`);
  await owner?.end();
  if (directory) await rm(directory, { recursive: true, force: true });
}, 60_000);

describe('file mailer', () => {
  const email = (origin: string) => ({ to: 'person@example.org', subject: 'Your sign-in link', text: `Open ${origin}/api/auth/magic-link/verify?token=x`, html: '' });
  it.each(['https://www.useaskhuman.com', 'http://example.org', 'http://192.168.0.5:3100'])('refuses the origin %s', origin => {
    expect(() => new FileMailer(origin, directory)).toThrow('PORTAL_PREVIEW_MAILER_REQUIRES_LOOPBACK_ORIGIN');
  });
  it('refuses to write a link that does not point at the loopback origin', async () => {
    const mailer = new FileMailer('http://localhost:3100', join(directory, 'refused'));
    await expect(mailer.send(email('https://www.useaskhuman.com'))).rejects.toThrow('PORTAL_PREVIEW_MAILER_REQUIRES_LOOPBACK_ORIGIN');
    await expect(readdir(join(directory, 'refused'))).rejects.toThrow();
  });
  it('writes the e-mail with its link to a file of the mail directory', async () => {
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await new FileMailer('http://127.0.0.1:3100', join(directory, 'written')).send(email('http://127.0.0.1:3100'));
    vi.restoreAllMocks();
    const [file] = await readdir(join(directory, 'written'));
    expect(await readFile(join(directory, 'written', file!), 'utf8')).toContain('To: person@example.org\nSubject: Your sign-in link\n\nOpen http://127.0.0.1:3100/api/auth/magic-link/verify?token=x');
  });
});

describe('preview site', () => {
  it('refuses to start without the explicit file mailer, or on a database that is not an isolated local one', async () => {
    await expect(startPreviewSite({ ...options(), port: await freePort(), mailer: undefined })).rejects.toThrow('PORTAL_PREVIEW_MAILER_REQUIRED');
    await expect(startPreviewSite({ ...options(), port: await freePort(), mailer: 'resend' })).rejects.toThrow('PORTAL_PREVIEW_MAILER_REQUIRED');
    for (const databaseUrl of ['postgres://owner:x@ep-hosted.neon.tech/askhuman_interaction_dev_test', 'postgres://owner:x@127.0.0.1:5432/askhuman_interaction_dev',
      'postgres://owner:x@127.0.0.1:5432/askhuman_dev_test?host=ep-hosted.neon.tech'])
      await expect(startPreviewSite({ ...options(), port: await freePort(), databaseUrl })).rejects.toThrow('PORTAL_PREVIEW_DATABASE_URL must select a loopback database whose name ends in _test');
  });

  it('routes the landing, the portal, /admin and /mcp on one origin by the table of vercel.json', async () => {
    expect(site.origin).toBe(`http://localhost:${port}`);
    const landing = await fetch(`${site.origin}/experts?lang=en`);
    expect(landing.status).toBe(200);
    expect(await landing.text()).toContain('href="/sign-in?next=/expert&amp;lang=en"');
    expect((await fetch(`${site.origin}/?lang=en`)).status).toBe(200);
    const signIn = await fetch(`${site.origin}/sign-in?next=/expert`);
    expect(signIn.status).toBe(200);
    expect(await signIn.text()).toContain('/portal-assets/sign-in.js');
    expect((await fetch(`${site.origin}/portal-assets/sign-in.js`)).status).toBe(200);
    expect((await fetch(`${site.origin}/admin`, { redirect: 'manual', headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate' } })).headers.get('location')).toBe('/sign-in?next=%2Fadmin');
    const metadata = await fetch(`${site.origin}/.well-known/oauth-authorization-server/api/auth`);
    expect(((await metadata.json()) as { issuer: string }).issuer).toBe(`${site.origin}/api/auth`);
    const mcp = await fetch(`${site.origin}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    expect(mcp.status).toBe(401);
    expect(mcp.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${site.origin}/.well-known/oauth-protected-resource/mcp"`);
    expect((await fetch(`${site.origin}/mcp`)).status).toBe(405);
  });

  it('signs a person in with the link written to the mail directory and opens /app', async () => {
    const signIn = await (await fetch(`${site.origin}/sign-in?lang=pt-BR&next=/app`)).text();
    expect(signIn).toContain('Gerar link de acesso');
    expect(signIn).toContain('Abra seu link de acesso local');
    expect(signIn).not.toContain('id="google"');
    const google = await postJson(site.origin, '/api/auth/sign-in/social', { provider: 'google', callbackURL: '/app' });
    expect(google.status).toBe(404);
    expect(await google.json()).toMatchObject({ code: 'PROVIDER_NOT_FOUND' });

    const request = await postJson(site.origin, '/api/auth/sign-in/magic-link', { email: 'preview-person@example.org', callbackURL: '/app' });
    expect(request.status).toBe(200);
    const files = await readdir(join(directory, 'mail'));
    expect(files).toHaveLength(1);
    const written = await readFile(join(directory, 'mail', files[0]!), 'utf8');
    expect(written).toContain('To: preview-person@example.org');
    const link = written.match(/http:\/\/localhost:\d+\S+/)![0];
    const verified = await navigate(link);
    expect(verified.status).toBe(302);
    const app = await navigate(`${site.origin}/app`, cookieOf(verified.cookies));
    expect(app.status).toBe(200);
    expect(app.body).toContain('Connect your agent');
  });

  it('writes the connection of the operator role for admin:grant', async () => {
    const written = await readFile(join(directory, 'operator.env'), 'utf8');
    expect(written).toMatch(/^ACCOUNT_OPERATOR_DATABASE_URL=postgres(ql)?:\/\/askhuman_account_operator:[0-9a-f]{64}@(localhost|127\.0\.0\.1):\d+\/\w+_test\n$/);
  });

  it('keeps the browser session and signs a real OAuth access token with the same key after restart', async () => {
    const email = 'preview-restart@example.org';
    const origin = site.origin;
    expect((await postJson(origin, '/api/auth/sign-in/magic-link', { email, callbackURL: '/app' })).status).toBe(200);
    const messages = await readdir(options().mailDirectory);
    const written = (await Promise.all(messages.map(file => readFile(join(options().mailDirectory, file), 'utf8'))))
      .find(message => message.startsWith(`To: ${email}\n`));
    const cookie = cookieOf((await navigate(written!.match(/http:\/\/localhost:\d+\S+/)![0])).cookies);
    expect(cookie.length).toBeGreaterThan(0);

    const redirect = 'https://client.example.org/callback';
    const registered = await fetch(`${origin}/api/auth/oauth2/register`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [redirect], client_name: 'Restart regression', token_endpoint_auth_method: 'none' }) });
    expect(registered.status).toBe(201);
    const { client_id: clientId } = await registered.json() as { client_id: string };
    const { verifier, challenge } = pkce();
    const authorize = new URL(`${origin}/api/auth/oauth2/authorize?${new URLSearchParams({ response_type: 'code', client_id: clientId,
      redirect_uri: redirect, code_challenge: challenge, code_challenge_method: 'S256', state: 'restart', scope: 'openid', resource: `${origin}/mcp` })}`);
    const requested = await navigate(authorize, cookie);
    expect(requested.status).toBe(302);
    const consent = new URL(requested.location!, origin);
    expect(consent.pathname).toBe('/consent');
    const approved = await postJson(origin, '/api/auth/oauth2/consent', { accept: true, oauth_query: consent.search.slice(1) }, { cookie });
    expect(approved.status).toBe(200);
    const callback = new URL(((await approved.json()) as { url: string }).url);
    const code = callback.searchParams.get('code')!;
    expect(Boolean(code)).toBe(true);

    const jwks = async () => {
      const response = await fetch(`${origin}/api/auth/jwks`);
      expect(response.status).toBe(200);
      return (await response.json()) as { keys: Array<{ kid: string }> };
    };
    const originalKeys = await jwks();
    expect(originalKeys.keys).toHaveLength(1);
    await site.close();
    await expect(startPreviewSite({ ...options(), operatorFile: join(directory, 'missing', 'operator.env') }))
      .rejects.toThrow('PORTAL_PREVIEW_SECRET_MISSING_WITH_EXISTING_KEYS');
    site = await startPreviewSite(options());
    expect(site.origin).toBe(origin);
    expect((await navigate(`${origin}/app`, cookie)).status).toBe(200);
    expect(await jwks()).toEqual(originalKeys);

    const exchanged = await fetch(`${origin}/api/auth/oauth2/token`, { method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect, client_id: clientId,
        code_verifier: verifier, resource: `${origin}/mcp` }) });
    expect(exchanged.status).toBe(200);
    const { access_token: accessToken } = await exchanged.json() as { access_token: string };
    const [header, payload, signature] = accessToken.split('.');
    expect(Boolean(signature)).toBe(true);
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString())).toMatchObject({ kid: originalKeys.keys[0]!.kid, typ: 'at+jwt' });
    const claims = JSON.parse(Buffer.from(payload!, 'base64url').toString()) as { iss: string; aud: string | string[] };
    expect(claims.iss).toBe(`${origin}/api/auth`);
    expect([claims.aud].flat()).toContain(`${origin}/mcp`);
  }, 120_000);
});
