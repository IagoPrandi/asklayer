import { createHash, randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { createServer } from 'node:net';
import type { FastifyInstance } from 'fastify';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import type { DatabasePool } from '../../src/db/pool.js';
import { buildPortalApp } from '../../src/accounts/app.js';
import { buildAdminApp } from '../../src/admin/app.js';
import type { Mailer, OutgoingEmail } from '../../src/accounts/mailer.js';

export const TEST_SECRET = 'test-only-secret-with-at-least-32-characters-0';
export const TEST_WHATSAPP_NUMBER = '+15550000009';
export const TEST_SUPPORT_EMAIL = 'support@askhuman.test';

export class CapturingMailer implements Mailer {
  readonly sent: OutgoingEmail[] = [];
  send(email: OutgoingEmail): Promise<void> { this.sent.push(email); return Promise.resolve(); }
  /** Path and query of the last sign-in link, as the person would open it. */
  link(origin: string): string {
    const match = this.sent.at(-1)?.text.match(/https?:\/\/\S+/);
    if (!match) throw new Error('No sign-in link was sent');
    return match[0].slice(origin.length);
  }
}

export const freePort = (): Promise<number> => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.on('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const { port } = probe.address() as { port: number };
    probe.close(() => resolve(port));
  });
});

let addressCounter = 0;
/** A distinct client address per call, because Better Auth rate limits per address in the database. */
export const freshAddress = (): string => `10.${200 + Math.floor(addressCounter / 250)}.${addressCounter++ % 250}.2`;

export type RunningPortal = { origin: string; app: FastifyInstance; close(): Promise<void> };

/** The real portal app on a loopback port: the MCP side fetches its JWKS from it and OAuth clients call it. */
export async function startPortal(options: { pool: DatabasePool; mailer: Mailer; fetchClientMetadata?: ClientMetadataResourceFetch; assets?: URL }): Promise<RunningPortal> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const app = await buildPortalApp({ pool: options.pool, mailer: options.mailer, logger: false,
    config: { origin, secret: TEST_SECRET, google: { clientId: 'test-google-client-id', clientSecret: 'test-google-client-secret' },
      whatsappNumber: TEST_WHATSAPP_NUMBER, supportEmail: TEST_SUPPORT_EMAIL },
    ...(options.fetchClientMetadata ? { fetchClientMetadata: options.fetchClientMetadata } : {}), ...(options.assets ? { assets: options.assets } : {}) });
  await app.listen({ port, host: '127.0.0.1' });
  return { origin, app, close: () => app.close() };
}

/** The real /admin app on its own loopback port, reading the session the portal's sign-in created (same secret, same cookie). */
export async function startAdmin(options: { pool: DatabasePool; runbookUrl?: string; assets?: URL }): Promise<RunningPortal> {
  const port = await freePort();
  const origin = `http://127.0.0.1:${port}`;
  const app = await buildAdminApp({ pool: options.pool, logger: false, config: { origin, secret: TEST_SECRET, supportEmail: TEST_SUPPORT_EMAIL },
    ...(options.runbookUrl ? { runbookUrl: options.runbookUrl } : {}), ...(options.assets ? { assets: options.assets } : {}) });
  await app.listen({ port, host: '127.0.0.1' });
  return { origin, app, close: () => app.close() };
}

export type Navigation = { status: number; location: string | null; body: string; cookies: string[] };

/** A browser-like GET: node `fetch` cannot set `Sec-Fetch-Mode`, which decides between a redirect and JSON. */
export const navigate = (url: URL | string, cookie?: string): Promise<Navigation> => new Promise((resolve, reject) => {
  const target = new URL(url);
  const request = httpRequest(target, { method: 'GET', headers: { accept: 'text/html', 'sec-fetch-mode': 'navigate',
    'x-real-ip': freshAddress(), ...(cookie ? { cookie } : {}) } }, response => {
    const chunks: Buffer[] = [];
    response.on('data', (chunk: Buffer) => chunks.push(chunk));
    response.on('end', () => resolve({ status: response.statusCode ?? 0, location: response.headers.location ?? null,
      body: Buffer.concat(chunks).toString('utf8'), cookies: response.headers['set-cookie'] ?? [] }));
  });
  request.on('error', reject);
  request.end();
});

export const cookieOf = (cookies: readonly string[]): string => cookies.map(cookie => cookie.split(';')[0]).join('; ');

/** Reads a double-quoted HTML attribute written by escapeHtml. */
export function attribute(html: string, name: string): string {
  const match = html.match(new RegExp(`${name}="([^"]*)"`));
  if (!match?.[1]) throw new Error(`Attribute ${name} not found`);
  return match[1].replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

export async function postJson(origin: string, path: string, payload: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${origin}${path}`, { method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/json', origin, 'x-real-ip': freshAddress(), ...headers }, body: JSON.stringify(payload) });
}

/** Requests a link, opens it and returns the session cookie plus where the link sent the browser. */
export async function signInWithLink(portal: RunningPortal, mailer: CapturingMailer, email: string, callbackURL = '/app'): Promise<{ cookie: string; location: string }> {
  const request = await postJson(portal.origin, '/api/auth/sign-in/magic-link', { email, callbackURL });
  if (request.status !== 200) throw new Error(`Magic link request answered ${request.status}`);
  const verify = await navigate(`${portal.origin}${mailer.link(portal.origin)}`);
  if (verify.status !== 302 || !verify.location) throw new Error(`Magic link verification answered ${verify.status}`);
  return { cookie: cookieOf(verify.cookies), location: verify.location };
}

export const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

/**
 * What a person does after an MCP client sends them to the authorization URL: sign in with the e-mailed link, read
 * the consent page and press Allow. Returns the redirect the client would receive (with `code` and `state`).
 */
export async function approveInBrowser(portal: RunningPortal, mailer: CapturingMailer, authorizationUrl: URL, email: string): Promise<URL> {
  const authorize = await navigate(authorizationUrl);
  if (authorize.status !== 302 || !authorize.location) throw new Error(`Authorization answered ${authorize.status}`);
  const signIn = await navigate(new URL(authorize.location, portal.origin));
  if (signIn.status !== 200) throw new Error(`Sign-in page answered ${signIn.status}`);
  const { cookie, location } = await signInWithLink(portal, mailer, email, attribute(signIn.body, 'data-next'));
  const resumed = await navigate(new URL(location, portal.origin), cookie);
  if (resumed.status !== 302 || !resumed.location) throw new Error(`Authorization after sign-in answered ${resumed.status}`);
  const consent = new URL(resumed.location, portal.origin);
  const page = await navigate(consent, cookie);
  if (page.status !== 200) throw new Error(`Consent page answered ${page.status}`);
  const decision = await postJson(portal.origin, '/api/auth/oauth2/consent', { accept: true, oauth_query: consent.search.slice(1) }, { cookie });
  if (decision.status !== 200) throw new Error(`Consent answered ${decision.status}`);
  return new URL(((await decision.json()) as { url: string }).url);
}
