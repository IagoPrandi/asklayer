import { randomBytes } from 'node:crypto';
import { open, unlink } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { createPool, withTransaction } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_WORKER_ROLE, FREE_IDENTITY_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';

// Explicit owner operation against a new isolated M2 database. Never invoked from Functions.
const target = process.env.FREE_MIGRATION_DATABASE_URL;
const output = resolve(process.env.FREE_DATABASE_ENV_FILE ?? 'output/interaction-m2.env');
let file: Awaited<ReturnType<typeof open>> | undefined;
let success = false;
try {
  const url = new URL(target ?? '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !/_(dev|test)$/.test(url.pathname) || url.hostname.includes('-pooler.') ||
    (url.hostname.endsWith('.neon.tech') && !['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? '')))
    throw new Error('FREE_DATABASE_ISOLATED_DIRECT_URL_REQUIRED');
  const destination = relative(resolve('output'), output);
  if (isAbsolute(destination) || destination.startsWith('..') || !destination) throw new Error('FREE_DATABASE_PRIVATE_OUTPUT_REQUIRED');
  const outputFile = await open(output, 'wx', 0o600);
  file = outputFile;
  const pool = createPool(url.toString());
  try {
    const roles = await pool.query('SELECT 1 FROM pg_roles WHERE rolname=ANY($1)', [[FREE_API_ROLE, FREE_WORKER_ROLE, FREE_IDENTITY_ROLE]]);
    if (roles.rowCount) throw new Error('FREE_DATABASE_ROLES_ALREADY_EXIST');
    await runMigrations(pool);
    await withTransaction(pool, async client => {
      await installFreeDatabaseRoles(client);
      const secrets: string[] = [];
      for (const [name, role] of [['FREE_API_DATABASE_URL', FREE_API_ROLE], ['FREE_WORKER_DATABASE_URL', FREE_WORKER_ROLE],
        ['FREE_IDENTITY_DATABASE_URL', FREE_IDENTITY_ROLE]] as const) {
        const password = randomBytes(32).toString('hex');
        // Both values are generated/constant; no user-controlled SQL is interpolated.
        await client.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
        const connection = new URL(url);
        connection.username = role; connection.password = password;
        if (role === FREE_API_ROLE && connection.hostname.endsWith('.neon.tech'))
          connection.hostname = connection.hostname.replace('.', '-pooler.');
        secrets.push(`${name}=${connection}`);
      }
      await outputFile.writeFile(`${secrets.join('\n')}\nPAYMENTS_ENABLED=false\nWHATSAPP_PAID_ENABLED=false\n`, 'utf8');
      await outputFile.sync();
    });
    success = true;
    process.stdout.write('FREE_DATABASE_PREPARED\n');
  } finally { await pool.end(); }
} catch (error) {
  const code = error instanceof Error && /^FREE_DATABASE_[A-Z_]+$/.test(error.message) ? error.message : 'FREE_DATABASE_PREPARATION_FAILED';
  process.stderr.write(`${code}\n`); process.exitCode = 1;
} finally {
  await file?.close();
  if (file && !success) await unlink(output);
}
