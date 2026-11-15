import { createPool } from '../db/pool.js';
import { createMcpFetchHandler } from '../mcp/fetch.js';
import { PrivacyService } from '../interactions/privacy.js';
import { FREE_CONNECTION_INSTRUCTIONS } from '../mcp/instructions.js';
import { createFreeApiDomain } from './free-api.js';
import { loadFreeApiConfig } from './free-api-config.js';
import { isOperatingHours, OPERATING_HOURS_MESSAGE } from './operating-hours.js';
import { authenticatePublicCredential, publicBearer, takePublicLimit, type PublicIdentity } from './public-identity.js';
import { createPublicOwnerApi } from './public-api.js';

export const PUBLIC_LIMITS = { global: 600, credential: 30, owner: 60, origin: 120 } as const;
const MAX_BODY = 16 * 1024;
const BODY_TIMEOUT_MS = 5000;
const response = (status: number, message: string, extra: Record<string, string> = {}) => Response.json({
  jsonrpc: '2.0', id: null, error: { code: -32000, message },
}, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra } });

export function publicOrigins(env: NodeJS.ProcessEnv): readonly string[] {
  let values: unknown;
  try { values = JSON.parse(env.FREE_PUBLIC_ALLOWED_ORIGINS ?? '[]'); }
  catch { throw new Error('PUBLIC_ORIGINS_INVALID'); }
  if (!Array.isArray(values) || values.length > 10 || values.some(value => {
    if (typeof value !== 'string') return true;
    try { const url = new URL(value); return url.protocol !== 'https:' || url.origin !== value; }
    catch { return true; }
  })) throw new Error('PUBLIC_ORIGINS_INVALID');
  return Object.freeze(values as string[]);
}

/** No owner/authorization callback comes from the deployment environment or caller. */
export function createPublicFunction(options: {
  env?: NodeJS.ProcessEnv;
  /** Composition dependencies for isolated verification/future PRD-19 integration, never HTTP inputs. */
  now?: () => Date;
  privacy?: PrivacyService;
} = {}) {
  const env = options.env ?? process.env;
  const config = loadFreeApiConfig(env), origins = publicOrigins(env);
  const selected = new URL(config.databaseUrl);
  for (const key of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
    if (env[key] === undefined) continue;
    let injected: URL;
    try { injected = new URL(env[key]); } catch { throw new Error('PUBLIC_DATABASE_BINDING_MISMATCH'); }
    if (injected.username !== selected.username || injected.password !== selected.password ||
      injected.hostname.replace('-pooler.', '.') !== selected.hostname.replace('-pooler.', '.') ||
      injected.pathname !== selected.pathname) throw new Error('PUBLIC_DATABASE_BINDING_MISMATCH');
  }
  const pool = createPool(config.databaseUrl, { max: 4, idleTimeoutMillis: 1000 });
  pool.on('error', () => process.stderr.write('PUBLIC_DATABASE_CONNECTION_LOST\n'));
  const now = options.now ?? (() => new Date());
  const identities = new WeakMap<Request, PublicIdentity>();
  let domain: ReturnType<typeof createFreeApiDomain> | undefined;
  const handler = createMcpFetchHandler({ allowedOrigins: origins, instructions: FREE_CONNECTION_INSTRUCTIONS, financialTools: false,
    authorize: request => identities.has(request),
    api: request => {
      const identity = identities.get(request)!;
      return createPublicOwnerApi(pool, identity.domainToken, async () => {
        domain ??= createFreeApiDomain(pool, config.account, options.privacy ?? PrivacyService.forFreeConnection(), now).catch((error: unknown) => {
          domain = undefined; throw error;
        });
        return (await domain).api(identity.domainToken);
      });
    },
  });
  return {
    fetch: async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      if (url.protocol !== 'https:') return response(400, 'HTTPS required');
      if (url.pathname !== '/mcp' || url.search) return response(404, 'Not found');
      const origin = request.headers.get('origin');
      if (origin !== null && !origins.includes(origin)) return response(403, 'Origin forbidden');
      if (request.method !== 'POST') return response(405, 'Method not allowed', { allow: 'POST' });
      if (!isOperatingHours(now())) return response(503, OPERATING_HOURS_MESSAGE, { 'retry-after': '3600' });
      const token = publicBearer(request);
      if (!token) return response(401, 'Authentication required', { 'www-authenticate': 'Bearer' });
      if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json')
        return response(415, 'JSON content required');
      if (request.headers.has('content-encoding')) return response(415, 'Content encoding is not supported');
      if (Number(request.headers.get('content-length')) > MAX_BODY) return response(413, 'Request too large');
      const bodyTimeout = new Error('PUBLIC_BODY_TIMEOUT');
      try {
        // Read a bounded stream, including requests with absent/forged Content-Length.
        const reader = request.body?.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        if (reader) {
          let timer: NodeJS.Timeout | undefined;
          const deadline = new Promise<never>((_, reject) => {
            timer = setTimeout(() => {
              reject(bodyTimeout);
              void reader.cancel().catch(() => undefined);
            }, BODY_TIMEOUT_MS);
            timer.unref();
          });
          try {
            for (;;) {
              const chunk = await Promise.race([reader.read(), deadline]);
              if (chunk.done) break;
              length += chunk.value.byteLength;
              if (length > MAX_BODY) { await reader.cancel(); return response(413, 'Request too large'); }
              chunks.push(chunk.value);
            }
          } finally { clearTimeout(timer); reader.releaseLock(); }
        }
        if (!await takePublicLimit(pool, 'global', PUBLIC_LIMITS.global)) return response(429, 'Request limit exceeded', { 'retry-after': '60' });
        const identity = await authenticatePublicCredential(pool, token);
        if (!identity) return response(401, 'Authentication required', { 'www-authenticate': 'Bearer' });
        for (const [scope, maximum] of [
          [`credential:${identity.credentialId}`, PUBLIC_LIMITS.credential],
          [`owner:${identity.ownerId}`, PUBLIC_LIMITS.owner],
          ...(origin === null ? [] : [[`origin:${origin}`, PUBLIC_LIMITS.origin] as const]),
        ] as const) {
          if (!await takePublicLimit(pool, scope, maximum)) return response(429, 'Request limit exceeded', { 'retry-after': '60' });
        }
        const bounded = new Request(request.url, { method: 'POST', headers: request.headers,
          body: Buffer.concat(chunks), signal: request.signal });
        identities.set(bounded, identity);
        try {
          const result = await handler(bounded);
          result.headers.set('cache-control', 'no-store');
          result.headers.set('x-content-type-options', 'nosniff');
          return result;
        } finally { identities.delete(bounded); }
      } catch (error) { return error === bodyTimeout ? response(408, 'Request body timed out') : response(503, 'Service unavailable'); }
    },
    close: async () => {
      if (domain) await Promise.allSettled([domain]);
      await pool.end();
    },
  };
}
