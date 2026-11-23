import Fastify, { LogController, type FastifyInstance } from 'fastify';
import { PORTAL_ROLE, assertAccountDatabaseRole } from '../db/portal-roles.js';
import { createAuth, type AuthDependencies } from './auth.js';
import { registerAppRoutes } from './app-routes.js';
import type { PortalConfig } from './config.js';
import { registerExpertRoutes } from '../expert-portal/routes.js';
import { registerPortalRoutes } from './routes.js';

export type PortalAppDependencies = Omit<AuthDependencies, 'config'> & {
  /** The /expert pages show the support address and the number of the WhatsApp account, both required configuration. */
  config: AuthDependencies['config'] & Pick<PortalConfig, 'whatsappNumber' | 'supportEmail'>;
  assets?: URL; logger?: boolean; logStream?: NodeJS.WritableStream;
  localMailDirectory?: string | undefined;
};

/**
 * Account portal ingress: /api/auth/*, /.well-known/*, /sign-in, /consent, the signed-in /app pages and the /expert specialist portal. Refuses to build when the database
 * connection holds more than the portal role may (PRD-21 §4.3); the Vercel entry point is wired in M21.7.
 */
export async function buildPortalApp({ assets, logger = true, logStream, localMailDirectory, ...dependencies }: PortalAppDependencies): Promise<FastifyInstance> {
  await assertAccountDatabaseRole(dependencies.pool, PORTAL_ROLE);
  const auth = createAuth(dependencies);
  const app = Fastify({ bodyLimit: 4096, logger: logStream ? { stream: logStream } : logger,
    ...(logger || logStream ? { logController: new LogController({ disableRequestLogging: true }) } : {}) });
  registerPortalRoutes(app, { auth, origin: dependencies.config.origin, secret: dependencies.config.secret, supportEmail: dependencies.config.supportEmail,
    googleEnabled: dependencies.config.google !== undefined, localMailDirectory,
    assets: assets ?? (import.meta.url.includes('/dist/') ? new URL('./assets/', import.meta.url) : new URL('../../dist/accounts/assets/', import.meta.url)) });
  registerAppRoutes(app, { auth, pool: dependencies.pool, origin: dependencies.config.origin, supportEmail: dependencies.config.supportEmail });
  registerExpertRoutes(app, { auth, pool: dependencies.pool, origin: dependencies.config.origin,
    whatsappNumber: dependencies.config.whatsappNumber, supportEmail: dependencies.config.supportEmail });
  return app;
}
