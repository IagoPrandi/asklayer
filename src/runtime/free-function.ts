import { createPool } from '../db/pool.js';
import type { PrivacyService } from '../interactions/privacy.js';
import { createMcpFetchHandler } from '../mcp/fetch.js';
import { createFreeApiDomain } from './free-api.js';
import { loadFreeApiConfig } from './free-api-config.js';

/** Private composition for a Neon Functions module. M4 must supply real public identity/ingress. */
export async function createFreeFunction(options: {
  authorize: (request: Request) => boolean | Promise<boolean>;
  ownerToken: (request: Request) => string | undefined;
  allowedOrigins: readonly string[];
  env?: NodeJS.ProcessEnv;
  privacy?: PrivacyService;
}) {
  const config = loadFreeApiConfig(options.env);
  const pool = createPool(config.databaseUrl, { max: 4 });
  pool.on('error', () => process.stderr.write('FREE_API_DATABASE_CONNECTION_LOST\n'));
  try {
    const domain = await createFreeApiDomain(pool, config.account, options.privacy);
    return {
      fetch: createMcpFetchHandler({ api: request => domain.api(options.ownerToken(request)),
        authorize: options.authorize, allowedOrigins: options.allowedOrigins }),
      close: () => pool.end(),
    };
  } catch (error) {
    await pool.end();
    throw error;
  }
}
