import { createPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { buildLandingApp } from '../src/expert-landing/app.js';

// Local QA only: never reads DATABASE_URL or the production publication flags.
const databaseUrl = process.env.LANDING_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
  throw new Error('LANDING_TEST_DATABASE_URL must select an isolated database ending in _test');
const pool = createPool(databaseUrl);
const app = buildLandingApp(pool, {
  origin: 'http://localhost:3001', privacyUrl: 'http://localhost:3001/experts/privacy', privacyVersion: 'qa-only',
  supportEmail: 'use.askhuman@gmail.com', retentionDays: 1, reviewOwner: 'qa-only',
  rateSecret: 'local-qa-only-not-a-production-secret',
});
const shutdown = async (): Promise<void> => { await app.close(); await pool.end(); };
process.once('SIGINT', () => void shutdown()); process.once('SIGTERM', () => void shutdown());
try {
  await runMigrations(pool);
  await app.listen({ host: '127.0.0.1', port: 3001 });
  console.log('Local QA preview: http://localhost:3001/experts (local privacy notice; QA retention; test database only)');
} catch {
  await shutdown();
  throw new Error('EXPERT_LANDING_QA_PREVIEW_FAILED');
}
