import Fastify, { LogController, type FastifyInstance } from 'fastify';
import { PORTAL_ROLE, assertAccountDatabaseRole } from '../db/portal-roles.js';
import { createAuth, type AuthDependencies } from './auth.js';
import { registerAppRoutes } from './app-routes.js';
import { registerPortalRoutes } from './routes.js';

export type PortalAppDependencies = AuthDependencies & { assets?: URL; logger?: boolean; logStream?: NodeJS.WritableStream };

/**
 * Account portal ingress: /api/auth/*, /.well-known/*, /sign-in, /consent and the signed-in /app pages. Refuses to build when the database
 * connection holds more than the portal role may (PRD-21 §4.3); the Vercel entry point is wired in M21.7.
 */
export async function buildPortalApp({ assets, logger = true, logStream, ...dependencies }: PortalAppDependencies): Promise<FastifyInstance> {
  await assertAccountDatabaseRole(dependencies.pool, PORTAL_ROLE);
  const auth = createAuth(dependencies);
  const app = Fastify({ bodyLimit: 4096, logger: logStream ? { stream: logStream } : logger,
    ...(logger || logStream ? { logController: new LogController({ disableRequestLogging: true }) } : {}) });
  registerPortalRoutes(app, { auth, origin: dependencies.config.origin, secret: dependencies.config.secret,
    assets: assets ?? (import.meta.url.includes('/dist/') ? new URL('./assets/', import.meta.url) : new URL('../../dist/accounts/assets/', import.meta.url)) });
  registerAppRoutes(app, { auth, pool: dependencies.pool, origin: dependencies.config.origin });
  return app;
}
