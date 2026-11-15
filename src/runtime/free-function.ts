import { createPool } from '../db/pool.js';
import type { PrivacyService } from '../interactions/privacy.js';
import { createMcpFetchHandler } from '../mcp/fetch.js';
import { createFreeApiDomain } from './free-api.js';
import { loadFreeApiConfig } from './free-api-config.js';
import { isOperatingHours, OPERATING_HOURS_MESSAGE } from './operating-hours.js';

/** Private composition for a Neon Functions module. M4 must supply real public identity/ingress. */
export function createFreeFunction(options: {
  authorize: (request: Request) => boolean | Promise<boolean>;
  ownerToken: (request: Request) => string | undefined;
  allowedOrigins: readonly string[];
  env?: NodeJS.ProcessEnv;
  privacy?: PrivacyService;
  /** Internal test clock; never read from request/environment. */
  now?: () => Date;
}) {
  return Promise.resolve().then(() => {
    const config = loadFreeApiConfig(options.env);
    const pool = createPool(config.databaseUrl, { max: 4 });
    pool.on('error', () => process.stderr.write('FREE_API_DATABASE_CONNECTION_LOST\n'));
    const now = options.now ?? (() => new Date());
    let domain: ReturnType<typeof createFreeApiDomain> | undefined;
    const handler = createMcpFetchHandler({ api: async request => {
      // Lazy initialization prevents module startup and unauthenticated requests waking Neon.
      domain ??= createFreeApiDomain(pool, config.account, options.privacy, now).catch((error: unknown) => {
        domain = undefined; // A surfaced initialization failure must not poison tomorrow's warm isolate.
        throw error;
      });
      return (await domain).api(options.ownerToken(request));
    }, authorize: options.authorize, allowedOrigins: options.allowedOrigins });
    return {
      fetch: (request: Request) => {
        if (!isOperatingHours(now())) return Promise.resolve(Response.json({ jsonrpc: '2.0', id: null,
          error: { code: -32000, message: OPERATING_HOURS_MESSAGE } },
        { status: 503, headers: { 'retry-after': '3600', 'cache-control': 'no-store' } }));
        return handler(request);
      },
      close: async () => {
        // Initialization failure was reported by Fetch; still release the pool on module teardown.
        if (domain) await Promise.allSettled([domain]);
        await pool.end();
      },
    };
  });
}
