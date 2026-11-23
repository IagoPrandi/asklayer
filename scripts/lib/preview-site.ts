import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { Readable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { buildPortalApp } from '../../src/accounts/app.js';
import { buildAdminApp } from '../../src/admin/app.js';
import { buildLandingApp } from '../../src/expert-landing/app.js';
import { createPool, withTransaction, type DatabasePool } from '../../src/db/pool.js';
import { runMigrations } from '../../src/db/migrate.js';
import { FREE_API_ROLE, installFreeDatabaseRoles } from '../../src/db/free-roles.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, installAccountDatabaseRoles } from '../../src/db/portal-roles.js';
import { createPublicMcpFunction } from '../../src/runtime/public-mcp.js';
import { bindBaileysAccount } from '../../src/whatsapp/baileys/identity.js';
import { FileMailer } from './file-mailer.js';
import { routeDestination, type Rewrite } from './vercel-routes.js';

const LOOPBACK_HOSTS = ['localhost', '127.0.0.1'];
/** A fixed synthetic WhatsApp account so the MCP tools have the account they pin; never a real number. */
const PREVIEW_ACCOUNT = { namespace: 'baileys:00000000-0000-4000-8000-000000000217', accountJid: '15550000001@s.whatsapp.net' };

export type PreviewOptions = {
  /** Owner connection of an isolated local database: loopback host, name ending in `_test`. */
  databaseUrl: string;
  port: number;
  /** Where the sign-in e-mails are written. */
  mailDirectory: string;
  /** File that receives the connection of the account-operator role, for `admin:grant` against this database. */
  operatorFile: string;
  /** Must be `file`: the preview never sends e-mail, and never decides that for the caller. */
  mailer: string | undefined;
  google?: { clientId: string; clientSecret: string } | undefined;
  whatsappNumber?: string | undefined;
};
export type PreviewSite = { origin: string; close(): Promise<void> };

const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };

async function previewAuthSecret(owner: DatabasePool, directory: string): Promise<string> {
  const path = join(directory, 'auth-secret');
  let secret: string;
  try {
    secret = (await readFile(path, 'utf8')).trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    const keys = await owner.query('SELECT 1 FROM jwks LIMIT 1');
    if (keys.rowCount) throw new Error('PORTAL_PREVIEW_SECRET_MISSING_WITH_EXISTING_KEYS', { cause: error });
    secret = randomBytes(32).toString('hex');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(path, `${secret}\n`, { flag: 'wx', mode: 0o600 });
  }
  if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('PORTAL_PREVIEW_SECRET_INVALID');
  return secret;
}

/** A Node request presented to the Fetch handler of the MCP function, which refuses anything that is not HTTPS (TLS is not terminated locally). */
async function viaFetch(handler: (request: Request) => Promise<Response>, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const url = new URL(request.url ?? '/', `https://${request.headers.host ?? 'localhost'}`);
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  const result = await handler(new Request(url, {
    method: request.method ?? 'GET',
    headers: Object.entries(request.headers).flatMap(([name, value]) => value === undefined ? [] : [[name, Array.isArray(value) ? value.join(', ') : value] as [string, string]]),
    ...(hasBody ? { body: Readable.toWeb(request) as ReadableStream<Uint8Array>, duplex: 'half' } : {}),
  }));
  response.writeHead(result.status, Object.fromEntries(result.headers));
  response.end(Buffer.from(await result.arrayBuffer()));
}

/**
 * The landing, the portal, /admin and /mcp on one loopback origin, routed by the very table of `vercel.json`, on an isolated
 * local database. Preview tooling only: the production functions are `api/*.ts`.
 */
export async function startPreviewSite(options: PreviewOptions): Promise<PreviewSite> {
  if (options.mailer !== 'file') throw new Error('PORTAL_PREVIEW_MAILER_REQUIRED: set PORTAL_PREVIEW_MAILER=file; the preview never sends e-mail');
  let database: URL;
  try { database = new URL(options.databaseUrl); } catch { throw new Error('PORTAL_PREVIEW_DATABASE_URL_INVALID'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) || !LOOPBACK_HOSTS.includes(database.hostname) ||
    !database.pathname.endsWith('_test') || ['host', 'port', 'user', 'password'].some(key => database.searchParams.has(key)))
    throw new Error('PORTAL_PREVIEW_DATABASE_URL must select a loopback database whose name ends in _test');
  if (!Number.isInteger(options.port) || options.port < 1 || options.port > 65535) throw new Error('PORTAL_PREVIEW_PORT_INVALID');
  const origin = `http://localhost:${options.port}`;
  const mailer = new FileMailer(origin, options.mailDirectory);
  const rewrites = (JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: Rewrite[] }).rewrites;

  const owner = track(createPool(options.databaseUrl, { max: 3 }));
  const pools: DatabasePool[] = [owner];
  const apps: FastifyInstance[] = [];
  let mcp: ReturnType<typeof createPublicMcpFunction> | undefined;
  let server: Server | undefined;
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => closing ??= (async () => {
    if (server?.listening) await new Promise(resolve => server!.close(resolve));
    await Promise.allSettled(apps.map(app => app.close()));
    await mcp?.close();
    await Promise.allSettled(pools.map(pool => pool.end()));
  })();
  try {
    await runMigrations(owner);
    const secret = await previewAuthSecret(owner, dirname(options.operatorFile));
    await installAccountDatabaseRoles(owner);
    await installFreeDatabaseRoles(owner);
    const connections = new Map<string, string>();
    for (const role of [PORTAL_ROLE, ADMIN_WEB_ROLE, FREE_API_ROLE, ACCOUNT_OPERATOR_ROLE]) {
      const password = randomBytes(32).toString('hex');
      await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
      const connection = new URL(options.databaseUrl); connection.username = role; connection.password = password;
      connections.set(role, connection.toString());
    }
    await withTransaction(owner, client => bindBaileysAccount(client, PREVIEW_ACCOUNT, PREVIEW_ACCOUNT.accountJid));
    const poolFor = (role: string): DatabasePool => { const pool = track(createPool(connections.get(role)!, { max: 4 })); pools.push(pool); return pool; };

    const portal = await buildPortalApp({ pool: poolFor(PORTAL_ROLE), mailer, logger: false, clientIpHeader: 'x-real-ip',
      localMailDirectory: relative('.', options.mailDirectory).split(sep).join('/') || '.',
      config: { origin, secret, ...(options.google ? { google: options.google } : {}),
        whatsappNumber: options.whatsappNumber ?? '+15550000009', supportEmail: 'support@askhuman.test' } });
    apps.push(portal);
    const admin = await buildAdminApp({ pool: poolFor(ADMIN_WEB_ROLE), logger: false, config: { origin, secret, supportEmail: 'support@askhuman.test' } });
    apps.push(admin);
    // The landing preview already runs on the owner connection of an isolated database (scripts/preview-expert-landing.ts).
    const landing = buildLandingApp(owner, { origin, privacyUrl: `${origin}/experts/privacy`, privacyVersion: 'preview-only',
      supportEmail: 'support@askhuman.test', retentionDays: 1, reviewOwner: 'preview-only', rateSecret: randomBytes(32).toString('hex') });
    apps.push(landing);
    mcp = createPublicMcpFunction({ env: { PORTAL_ORIGIN: origin, FREE_API_DATABASE_URL: connections.get(FREE_API_ROLE)!,
      PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
      WHATSAPP_ACCOUNT_NAMESPACE: PREVIEW_ACCOUNT.namespace, WHATSAPP_ACCOUNT_JID: PREVIEW_ACCOUNT.accountJid } });
    await Promise.all(apps.map(app => app.ready()));

    await writeFile(options.operatorFile, `ACCOUNT_OPERATOR_DATABASE_URL=${connections.get(ACCOUNT_OPERATOR_ROLE)!}\n`, { encoding: 'utf8', mode: 0o600 });

    const fastify = { '/api/portal': portal, '/api/admin': admin, '/api/index': landing } as const;
    const mcpHandler = mcp;
    server = createServer((request, response) => {
      const destination = routeDestination(rewrites, request.url ?? '/');
      const run = async (): Promise<void> => {
        if (destination === '/api/mcp') return viaFetch(mcpHandler.fetch, request, response);
        const app = destination ? fastify[destination as keyof typeof fastify] : undefined;
        if (!app) { response.statusCode = 502; response.end(); return; }
        if (destination === '/api/portal') request.headers['x-real-ip'] = request.socket.remoteAddress;
        app.server.emit('request', request, response);
      };
      run().catch(() => { if (!response.headersSent) response.statusCode = 500; response.end(); });
    });
    await new Promise<void>((resolve, reject) => { server!.once('error', reject); server!.listen(options.port, '127.0.0.1', resolve); });
    return { origin, close };
  } catch (error) {
    await close();
    throw error;
  }
}
