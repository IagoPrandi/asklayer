import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { FileMailer } from '../scripts/lib/file-mailer.js';
import { startPreviewSite, type PreviewSite } from '../scripts/lib/preview-site.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { cookieOf, freePort, navigate, postJson } from './helpers/portal-server.js';

// This fixture migrates the database and rewrites the passwords of the service roles, which are cluster-wide.
// It must never select a hosted or existing product database, and it must not run beside another suite.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback PREVIEW TEST_DATABASE_URL ending in _test required');

let directory: string;
let site: PreviewSite;
let port: number;
const options = () => ({ databaseUrl: url, port, mailDirectory: join(directory, 'mail'), operatorFile: join(directory, 'operator.env'), mailer: 'file' });

beforeAll(async () => {
  directory = await mkdtemp(join(tmpdir(), 'askhuman-preview-'));
  await buildAccountAssets();
  port = await freePort();
  site = await startPreviewSite(options());
}, 120_000);
afterAll(async () => {
  await site?.close();
  if (directory) await rm(directory, { recursive: true, force: true });
});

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
    for (const databaseUrl of ['postgres://owner:x@ep-hosted.neon.tech/askhuman_interaction_dev_test', 'postgres://owner:x@127.0.0.1:5432/askhuman_interaction_dev'])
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
});
