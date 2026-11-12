import { runMigrations } from '../db/migrate.js';
import { createPool } from '../db/pool.js';
import { loadFreeConfig } from './free-config.js';

try {
  const config = loadFreeConfig();
  const pool = createPool(config.databaseUrl);
  pool.on('error', () => process.stderr.write('FREE_MIGRATION_DATABASE_CONNECTION_LOST\n'));
  try { await runMigrations(pool); }
  finally { await pool.end(); }
  process.stdout.write('FREE_MIGRATIONS_APPLIED\n');
} catch {
  process.stderr.write('FREE_MIGRATION_FAILED\n');
  process.exitCode = 1;
}
