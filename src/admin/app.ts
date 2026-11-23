import Fastify, { LogController, type FastifyInstance } from 'fastify';
import { ADMIN_WEB_ROLE, assertAccountDatabaseRole } from '../db/portal-roles.js';
import type { DatabasePool } from '../db/pool.js';
import { createSessionAuth } from '../accounts/auth.js';
import type { PortalConfig } from '../accounts/config.js';
import { registerAssetRoutes, setSecurityHeaders } from '../accounts/routes.js';
import { registerAdminRoutes } from './routes.js';

export type AdminAppDependencies = {
  pool: DatabasePool;
  config: Pick<PortalConfig, 'origin' | 'secret' | 'supportEmail'>;
  /** Where the runbook of the pre-registrations is published; without it the page names the file in the repository. */
  runbookUrl?: string;
  assets?: URL; logger?: boolean; logStream?: NodeJS.WritableStream;
};

/**
 * Admin ingress (PRD-21 M21.6): the /admin pages and actions on the `askhuman_admin_web` role. Refuses to build when the
 * database connection holds more than that role may; the Vercel entry point is wired in M21.7. It reads the session of the
 * portal's sign-in (same secret and cookie) but offers no sign-in of its own.
 */
export async function buildAdminApp({ pool, config, runbookUrl, assets, logger = true, logStream }: AdminAppDependencies): Promise<FastifyInstance> {
  await assertAccountDatabaseRole(pool, ADMIN_WEB_ROLE);
  const secure = config.origin.startsWith('https:');
  const app = Fastify({ bodyLimit: 4096, routerOptions: { ignoreTrailingSlash: true }, logger: logStream ? { stream: logStream } : logger,
    ...(logger || logStream ? { logController: new LogController({ disableRequestLogging: true }) } : {}) });
  app.addHook('onRequest', async (request, reply) => {
    setSecurityHeaders(reply, secure);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const fetchSite = request.headers['sec-fetch-site'];
      // A browser always sends Origin or Sec-Fetch-Site on a POST; the admin has no server-to-server endpoint, so both must match.
      if (request.headers.origin !== config.origin || (fetchSite && fetchSite !== 'same-origin'))
        return reply.code(403).send({ error: { code: 'ORIGIN_FORBIDDEN', message: 'Submit from the AskHuman portal.' } });
    }
  });
  app.setErrorHandler((error: { statusCode?: number }, request, reply) => {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500)
      return reply.code(error.statusCode).send({ error: { code: 'INVALID_REQUEST', message: 'The request is invalid.' } });
    // Only a fixed code is logged: never the URL, body, e-mail or driver message.
    request.log.error({ code: 'ADMIN_REQUEST_FAILED' }, 'Admin request failed');
    return reply.code(503).send({ error: { code: 'ADMIN_UNAVAILABLE', message: 'The admin portal is unavailable. Please try again.' } });
  });
  registerAssetRoutes(app, assets ?? (import.meta.url.includes('/dist/') ? new URL('../accounts/assets/', import.meta.url) : new URL('../../dist/accounts/assets/', import.meta.url)));
  registerAdminRoutes(app, { auth: createSessionAuth({ pool, config }), pool, origin: config.origin, supportEmail: config.supportEmail,
    ...(runbookUrl ? { runbookUrl } : {}) });
  return app;
}
