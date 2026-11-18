import { timingSafeEqual } from 'node:crypto';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { FastifyInstance } from 'fastify';
import { attachDatabasePool } from '@vercel/functions';
import { createPool } from '../db/pool.js';
import { assertLandingDatabaseRole } from './access.js';
import { loadLandingConfig } from './config.js';
import { prunePreRegistrations } from './operations.js';
import { createReportStore, saveDailyReport } from './reports.js';
import { registerLandingRoutes } from './routes.js';
import { vercelPreviewOrigin } from '../runtime/vercel-preview.js';

export function hostedEnvironment(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const origin = vercelPreviewOrigin(env);
  return origin ? { ...env, EXPERT_LANDING_ORIGIN: origin, EXPERT_LANDING_PRIVACY_URL: `${origin}/experts/privacy` } : env;
}

export function configureHostedLanding(app: FastifyInstance, environment: NodeJS.ProcessEnv = process.env): void {
  const env = hostedEnvironment(environment);
  const required = (key: string): string => {
    const value = env[key]?.trim();
    if (!value) throw new Error(`${key} is required for hosting`);
    return value;
  };
  const config = loadLandingConfig(env);
  if (!config) throw new Error('EXPERT_LANDING_DISABLED');
  const pool = createPool(required('EXPERT_LANDING_DATABASE_URL'), { max: 5, idleTimeoutMillis: 5000 });
  attachDatabasePool(pool);
  const maintenanceUrl = required('EXPERT_LANDING_MAINTENANCE_DATABASE_URL');
  const cronSecret = required('CRON_SECRET');
  if (cronSecret.length < 32) throw new Error('CRON_SECRET must have at least 32 characters');
  const files = createReportStore(env);
  app.addHook('onReady', async () => {
    try { await assertLandingDatabaseRole(pool); }
    catch (error) {
      app.log.error({ code: 'EXPERT_LANDING_DATABASE_PREFLIGHT_FAILED', databaseCode: (error as { code?: string }).code }, 'Landing database preflight failed');
      // eslint-disable-next-line preserve-caught-error -- Raw database error causes can expose connection credentials.
      throw new Error('EXPERT_LANDING_DATABASE_PREFLIGHT_FAILED');
    }
  });
  app.addHook('onClose', () => pool.end());
  registerLandingRoutes(app, pool, { ...config, webAnalytics: env.VERCEL_ENV === 'production' },
    pathToFileURL(resolve('dist/expert-landing/assets') + sep));
  app.get('/internal/maintenance', async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    const supplied = Buffer.from(request.headers.authorization ?? '');
    const expected = Buffer.from(`Bearer ${cronSecret}`);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected))
      return reply.code(401).send({ error: { code: 'UNAUTHORIZED' } });
    const maintenance = createPool(maintenanceUrl, { max: 1, idleTimeoutMillis: 5000 });
    try {
      const removed = await prunePreRegistrations(maintenance);
      const report = await saveDailyReport(maintenance, files);
      return { ok: true, removed, report };
    } catch {
      request.log.error({ code: 'EXPERT_LANDING_MAINTENANCE_FAILED' }, 'Scheduled maintenance failed');
      return reply.code(503).send({ error: { code: 'MAINTENANCE_FAILED' } });
    } finally { await maintenance.end(); }
  });
}
