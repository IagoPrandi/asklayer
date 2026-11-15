import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { open, unlink } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { createPool, withTransaction } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_IDENTITY_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';

// Offline upgrade of an existing isolated M2 environment, never a request-time migration.
const [mode] = process.argv.slice(2);
const output = resolve(process.env.FREE_PUBLIC_OPERATOR_ENV_FILE ?? 'output/interaction-m4-operator.env');
let file: Awaited<ReturnType<typeof open>> | undefined;
let success = false;
try {
  const url = new URL(process.env.FREE_MIGRATION_DATABASE_URL ?? '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !/^\/askhuman_interaction_(dev|test)$/.test(url.pathname) ||
    url.hostname.includes('-pooler.') ||
    (url.hostname.endsWith('.neon.tech') && !['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? '')) ||
    !['--issue-operator', '--reconcile'].includes(mode ?? '')) throw new Error('PUBLIC_PREPARATION_ARGUMENTS_INVALID');
  const pool = createPool(url.toString());
  try {
    const prior = await pool.query("SELECT FROM schema_migrations WHERE name='029_api_control_cancellation.up.sql'");
    if (prior.rowCount !== 1) throw new Error('PUBLIC_M2_SCHEMA_REQUIRED');
    const role = (await pool.query<{ rolcanlogin: boolean }>('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1', [FREE_IDENTITY_ROLE])).rows[0];
    if (mode === '--issue-operator') {
      if (role?.rolcanlogin) throw new Error('PUBLIC_OPERATOR_ALREADY_ISSUED');
      const destination = relative(resolve('output'), output);
      if (isAbsolute(destination) || destination.startsWith('..') || !destination) throw new Error('PUBLIC_PRIVATE_OUTPUT_REQUIRED');
      file = await open(output, 'wx', 0o600);
      if (process.platform === 'win32') {
        const sid = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
          .match(/S-1-\d+(?:-\d+)+/)?.[0];
        if (!sid) throw new Error('PUBLIC_DELIVERY_IDENTITY_REQUIRED');
        execFileSync('icacls.exe', [output, '/inheritance:r', '/grant:r', `*${sid}:F`], { stdio: 'ignore', windowsHide: true });
      }
    }
    await runMigrations(pool);
    await withTransaction(pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(1984021130)');
      if (file && (await client.query<{ rolcanlogin: boolean }>('SELECT rolcanlogin FROM pg_roles WHERE rolname=$1', [FREE_IDENTITY_ROLE])).rows[0]?.rolcanlogin)
        throw new Error('PUBLIC_OPERATOR_ALREADY_ISSUED');
      await installFreeDatabaseRoles(client);
      if (file) {
        const password = randomBytes(32).toString('hex');
        await client.query(`ALTER ROLE ${FREE_IDENTITY_ROLE} LOGIN PASSWORD '${password}'`);
        const connection = new URL(url); connection.username = FREE_IDENTITY_ROLE; connection.password = password;
        await file.writeFile(`FREE_IDENTITY_DATABASE_URL=${connection}\n`, 'utf8'); await file.sync();
      }
    });
    success = true; process.stdout.write('PUBLIC_DATABASE_PREPARED\n');
  } finally { await pool.end(); }
} catch { process.stderr.write('PUBLIC_DATABASE_PREPARATION_FAILED\n'); process.exitCode = 1; }
finally { await file?.close(); if (file && !success) await unlink(output); }
