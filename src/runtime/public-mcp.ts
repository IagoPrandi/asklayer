import { createHash } from 'node:crypto';
import { createMcpProtectedRequestHandler } from '@better-auth/mcp';
import { authIssuer, authJwksUrl, mcpResource, protectedResourceMetadataUrl } from '../accounts/oauth-urls.js';
import { portalOrigin } from '../accounts/config.js';
import { createPool, type DatabasePool } from '../db/pool.js';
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

/**
 * How a caller proves who they are. The ingress (route, origin, body and limit rules) is the same for every
 * strategy; only the credential syntax, its resolution to an owner and the 401 challenge differ.
 */
export type CredentialStrategy = {
  /** Syntax only, so a malformed credential never wakes the database or the network. */
  wellFormed(request: Request): boolean;
  /** Resolves the owner. Undefined means 401; a thrown error is an outage and answers 503. */
  authenticate(pool: DatabasePool, request: Request): Promise<PublicIdentity | undefined>;
  /** `WWW-Authenticate` value; `presented` is true when a credential was sent and refused. */
  challenge(presented: boolean): string;
  /** Neon Function only: refuse every request outside 09:00 to 21:00 before authentication (PRD-20). */
  closedOutsideHours: boolean;
};

/** The `ah_` key only, closed overnight: the contract of the Neon Function that serves `interaction-dev` today. */
export const keyOnlyCredentials: CredentialStrategy = {
  wellFormed: request => publicBearer(request) !== undefined,
  authenticate: (pool, request) => authenticatePublicCredential(pool, publicBearer(request)!),
  challenge: () => 'Bearer',
  closedOutsideHours: true,
};

const jwtBearer = /^Bearer [A-Za-z0-9_-]{1,4096}\.[A-Za-z0-9_-]{1,4096}\.[A-Za-z0-9_-]{1,4096}$/i;

/**
 * `ah_` keys and OAuth access tokens of the portal (PRD-21 §5.4). A token is accepted only when it is a JWT access
 * token signed by the portal's JWKS, issued by `${origin}/api/auth` for exactly `${origin}/mcp` (the audience), carrying
 * `azp`, and whose subject has an active MCP owner. Opaque tokens, tokens without or for another audience, and tokens of
 * other kinds (ID, session) are refused: there is no remote introspection and no lenient audience.
 */
export function oauthCredentials(origin: string): CredentialStrategy {
  const metadata = protectedResourceMetadataUrl(origin);
  const claimsByRequest = new WeakMap<Request, Record<string, unknown>>();
  const verify = createMcpProtectedRequestHandler({
    issuer: authIssuer(origin),
    audience: mcpResource(origin),
    jwksUrl: authJwksUrl(origin),
    // RFC 9068 access tokens only; `azp` names the OAuth client the token was issued to.
    jwtVerifyOptions: { requiredClaims: ['azp'], typ: 'at+jwt' },
  }, (request, claims) => {
    claimsByRequest.set(request, claims);
    return new Response(null, { status: 204 });
  });
  return {
    wellFormed: request => publicBearer(request) !== undefined || jwtBearer.test(request.headers.get('authorization') ?? ''),
    authenticate: async (pool, request) => {
      const key = publicBearer(request);
      if (key) return authenticatePublicCredential(pool, key);
      const verdict = await verify(request);
      const claims = claimsByRequest.get(request);
      claimsByRequest.delete(request);
      if (verdict.status !== 204 || !claims) return undefined;
      const { sub, azp } = claims;
      if (typeof sub !== 'string' || sub.length === 0 || typeof azp !== 'string' || azp.length === 0) return undefined;
      const owner = (await pool.query<{ id: string; domain_token: string }>(
        'SELECT id,domain_token FROM public_owners WHERE user_id=$1 AND disabled_at IS NULL', [sub])).rows[0];
      if (!owner) return undefined;
      // One limit bucket per person and connected application (`sub` + `azp`), so two apps of one person do not
      // share it, while the owner limit still caps them together.
      const connection = createHash('sha256').update(`${sub}\u0000${azp}`).digest('hex');
      return { ownerId: owner.id, credentialId: `oauth:${connection}`, domainToken: owner.domain_token };
    },
    challenge: presented => `Bearer ${presented ? 'error="invalid_token", ' : ''}resource_metadata="${metadata}"`,
    closedOutsideHours: false,
  };
}

export type PublicMcpOptions = {
  env?: NodeJS.ProcessEnv;
  /** Composition dependencies for isolated verification, never HTTP inputs. */
  now?: () => Date;
  privacy?: PrivacyService;
};

/** No owner/authorization callback comes from the deployment environment or caller. */
export function createPublicMcp(options: PublicMcpOptions & { credentials: (env: NodeJS.ProcessEnv) => CredentialStrategy }) {
  const env = options.env ?? process.env;
  const config = loadFreeApiConfig(env), origins = publicOrigins(env);
  const credentials = options.credentials(env);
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
        domain ??= createFreeApiDomain(pool, config.account, options.privacy ?? PrivacyService.forFreeConnection(), now,
          { publicInvestigationFeedback: true }).catch((error: unknown) => {
          domain = undefined; throw error;
        });
        return (await domain).api(identity.domainToken);
      }, now);
    },
  });
  const unauthorized = (request: Request) => response(401, 'Authentication required',
    { 'www-authenticate': credentials.challenge(request.headers.has('authorization')) });
  return {
    fetch: async (request: Request): Promise<Response> => {
      const url = new URL(request.url);
      if (url.protocol !== 'https:') return response(400, 'HTTPS required');
      if (url.pathname !== '/mcp' || url.search) return response(404, 'Not found');
      const origin = request.headers.get('origin');
      if (origin !== null && !origins.includes(origin)) return response(403, 'Origin forbidden');
      if (request.method !== 'POST') return response(405, 'Method not allowed', { allow: 'POST' });
      // The operating window applies to consultations inside the domain, not to connecting (PRD-21 D-E21-5).
      if (credentials.closedOutsideHours && !isOperatingHours(now())) return response(503, OPERATING_HOURS_MESSAGE, { 'retry-after': '3600' });
      if (!credentials.wellFormed(request)) return unauthorized(request);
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
        const identity = await credentials.authenticate(pool, request);
        if (!identity) return unauthorized(request);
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

/**
 * The public MCP endpoint of the E21 (served by the Vercel function of M21.7): `ah_` keys and portal OAuth tokens,
 * available around the clock. `PORTAL_ORIGIN` names the issuer and the protected resource; a missing or invalid
 * value stops startup.
 */
export function createPublicMcpFunction(options: PublicMcpOptions = {}) {
  return createPublicMcp({ ...options, credentials: env => {
    const configured = env.PORTAL_ORIGIN?.trim();
    if (!configured) throw new Error('PORTAL_ORIGIN is required');
    return oauthCredentials(portalOrigin(configured));
  } });
}
