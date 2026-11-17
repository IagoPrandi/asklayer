/**
 * Prints the SQL Better Auth (and its plugins) needs, compared against AUTH_SCHEMA_DATABASE_URL.
 * Use an empty scratch database to regenerate the accounts migration after a Better Auth upgrade;
 * the output is reviewed and copied into src/db/migrations, never applied by this script.
 */
import { getMigrations } from 'better-auth/db/migration';
import { createAuth } from '../src/accounts/auth.js';
import { createPool } from '../src/db/pool.js';

const url = process.env.AUTH_SCHEMA_DATABASE_URL?.trim();
if (!url) throw new Error('AUTH_SCHEMA_DATABASE_URL is required');
const pool = createPool(url, { max: 1 });
try {
  const auth = createAuth({
    pool,
    config: { origin: 'http://localhost:3001', secret: 'schema-generation-only-secret-000000000000', google: { clientId: 'x', clientSecret: 'x' } },
    mailer: { send: () => Promise.reject(new Error('NOT_USED')) },
  });
  const { compileMigrations } = await getMigrations(auth.options);
  process.stdout.write(`${await compileMigrations()}\n`);
} finally {
  await pool.end();
}
