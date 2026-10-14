import { createPool } from '../db/pool.js';
import { buildLandingApp } from './app.js';
import { loadLandingConfig } from './config.js';
import { assertLandingDatabaseRole } from './access.js';

const config = loadLandingConfig();
if (!config) throw new Error('EXPERT_LANDING_DISABLED: configure publication requirements before starting');
const databaseUrl = process.env.EXPERT_LANDING_DATABASE_URL?.trim();
if (!databaseUrl) throw new Error('EXPERT_LANDING_DATABASE_URL is required (use a restricted database role)');
const pool = createPool(databaseUrl);
const port = Number(process.env.EXPERT_LANDING_PORT ?? '3001');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('EXPERT_LANDING_PORT is invalid');
const app = buildLandingApp(pool, config);
const shutdown = async (): Promise<void> => { await app.close(); await pool.end(); };
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
try {
  await assertLandingDatabaseRole(pool);
  await pool.query('SELECT id, status FROM expert_pre_registrations LIMIT 0');
  await app.listen({ host: process.env.EXPERT_LANDING_HOST ?? '127.0.0.1', port });
} catch {
  await pool.end();
  // Do not expose database connection secrets in startup errors.
  throw new Error('EXPERT_LANDING_STARTUP_FAILED');
}
