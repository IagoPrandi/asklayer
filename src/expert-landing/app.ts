import Fastify, { LogController, type FastifyInstance } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import type { LandingConfig } from './config.js';
import { registerLandingRoutes } from './routes.js';

/** Dedicated public ingress: no private APIs, Telegram, MCP or payments. */
export function buildLandingApp(pool: DatabasePool, config: LandingConfig): FastifyInstance {
  const app = Fastify({ bodyLimit: 4096, logger: true, logController: new LogController({ disableRequestLogging: true }) });
  registerLandingRoutes(app, pool, config);
  return app;
}
