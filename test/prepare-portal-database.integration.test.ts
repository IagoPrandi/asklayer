import { execFile, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, assertAccountDatabaseRole } from '../src/db/portal-roles.js';
import { portalTarget } from '../scripts/prepare-portal-database.js';

// This fixture migrates the database and rewrites the passwords of the service roles, which are cluster-wide.
// It must never select a hosted or existing product database, and it must not run beside another suite.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback PREPARE PORTAL TEST_DATABASE_URL ending in _test required');
const database = new URL(url).pathname.slice(1);
const cli = ['node_modules/tsx/dist/cli.mjs', 'scripts/prepare-portal-database.ts'];

let owner: DatabasePool;
const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };
const run = (args: string[], env: Record<string, string> = {}) => {
  try {
    return { code: 0, out: execFileSync(process.execPath, [...cli, ...args],
      { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, PORTAL_MIGRATION_DATABASE_URL: url, ...env } }) };
  } catch (error) {
    const failure = error as { status: number; stdout: string; stderr: string };
    return { code: failure.status, out: `${failure.stdout}${failure.stderr}` };
  }
};
const connections = async (file: string) => Object.fromEntries((await readFile(file, 'utf8')).trim().split('\n').map(line => {
  const [name, ...rest] = line.split('='); return [name!, rest.join('=')];
}));

beforeAll(async () => {
  owner = track(createPool(url));
  // A new schema, and the three roles back to their state before any release: they exist (cluster-wide) but cannot log in.
  await owner.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
  for (const role of [PORTAL_ROLE, ADMIN_WEB_ROLE, ACCOUNT_OPERATOR_ROLE])
    await owner.query(`DO $$ BEGIN IF EXISTS(SELECT FROM pg_roles WHERE rolname='${role}') THEN ALTER ROLE ${role} NOLOGIN; END IF; END $$`);
}, 120_000);
afterAll(async () => { await owner?.end(); });

describe('portalTarget', () => {
  const hosted = 'postgres://owner:secret@ep-quiet-sun-123456.us-east-2.aws.neon.tech/askhuman_interaction_dev?sslmode=require';
  it.each([['loopback', url, database], ['direct Neon', hosted, 'askhuman_interaction_dev']])('accepts %s when the operator names the same database', (_, target, name) => {
    expect(portalTarget(target, name).pathname).toBe(`/${name}`);
  });
  it.each([
    ['postgres://owner:secret@ep-quiet-sun-123456-pooler.us-east-2.aws.neon.tech/askhuman_interaction_dev?sslmode=require', 'a pooled host'],
    ['postgres://owner:secret@ep-quiet-sun-123456.us-east-2.aws.neon.tech/askhuman_interaction_dev', 'a hosted URL without TLS'],
    ['postgres://owner:secret@ep-quiet-sun-123456.us-east-2.aws.neon.tech/neondb?sslmode=require', 'another hosted database'],
    ['postgres://owner:secret@ep-quiet-sun-123456.us-east-2.aws.neon.tech/askhuman_interaction_dev_test?sslmode=require', 'a hosted database named like a test'],
    ['postgres://owner:secret@127.0.0.1:5432/askhuman_interaction_dev', 'a local database that is not a test one'],
    ['postgres://owner:secret@db.example.org:5432/askhuman_x_test', 'a remote host'],
    ['mysql://owner:secret@127.0.0.1/askhuman_x_test', 'another protocol'],
  ])('refuses %s (%s)', target => {
    expect(() => portalTarget(target, new URL(target).pathname.slice(1))).toThrow('PORTAL_PREPARATION_TARGET_REFUSED');
  });
  it.each(['host=other.example.org', 'port=5433', 'user=other', 'password=other', 'sslmode=disable'])(
    'refuses query overrides of a checked connection (%s)', override => {
      expect(() => portalTarget(`${hosted}&${override}`, 'askhuman_interaction_dev')).toThrow('PORTAL_PREPARATION_TARGET_REFUSED');
    });
  it('refuses a missing target and a database the operator did not name', () => {
    expect(() => portalTarget(undefined, database)).toThrow('PORTAL_PREPARATION_TARGET_REQUIRED');
    expect(() => portalTarget(url, undefined)).toThrow('PORTAL_PREPARATION_DATABASE_NOT_CONFIRMED');
    expect(() => portalTarget(url, 'askhuman_other_test')).toThrow('PORTAL_PREPARATION_DATABASE_NOT_CONFIRMED');
  });
});

describe('npm run db:prepare:portal', () => {
  it('refuses wrong arguments and unconfirmed or missing targets before touching anything', () => {
    for (const args of [[], ['--install'], ['--install', '--database'], ['--database', database, '--install'], ['--other', '--database', database], ['--install', '--database', database, 'x']])
      expect(run(args).out, args.join(' ')).toContain('PORTAL_PREPARATION_ARGUMENTS_INVALID');
    expect(run(['--install', '--database', 'askhuman_other_test']).out).toContain('PORTAL_PREPARATION_DATABASE_NOT_CONFIRMED');
    expect(run(['--install', '--database', database], { PORTAL_MIGRATION_DATABASE_URL: '' }).out).toContain('PORTAL_PREPARATION_TARGET_REQUIRED');
  });

  it('installs the schema and the grants, then issues, refuses to reissue and rotates the logins', async () => {
    const install = run(['--install', '--database', database]);
    expect(install.code).toBe(0);
    expect(install.out.trim()).toBe(`PORTAL_DATABASE_PREPARED ${database}`);
    const migrated = (await owner.query<{ name: string }>("SELECT name FROM schema_migrations WHERE name LIKE '03%'")).rows.map(row => row.name);
    expect(migrated).toEqual(expect.arrayContaining(['031_accounts.up.sql', '032_expert_portal.up.sql', '033_admin_audit.up.sql']));
    expect(install.out).not.toContain(new URL(url).password);
    expect(run(['--rotate-logins', '--database', database]).out).toContain('PORTAL_LOGINS_NOT_ISSUED');

    const files = Array.from({ length: 2 }, () => resolve('output', `portal-logins-test-${randomUUID()}.env`));
    try {
      const lock = await owner.connect();
      let deliveries: Promise<{ out: string; file: string }>[] = [];
      try {
        await lock.query('BEGIN');
        await lock.query('SELECT pg_advisory_xact_lock(1984021131)');
        deliveries = files.map(file => new Promise(resolveDelivery => {
          execFile(process.execPath, [...cli, '--issue-logins', '--database', database], {
            windowsHide: true, encoding: 'utf8', env: { ...process.env, PORTAL_MIGRATION_DATABASE_URL: url, PORTAL_LOGINS_ENV_FILE: file },
          }, (_error, stdout, stderr) => resolveDelivery({ out: `${stdout}${stderr}`.trim(), file }));
        }));
        // Both issuers reach the lock before either one may change the roles.
        await expect.poll(async () => Number((await owner.query<{ count: string }>(
          `SELECT count(*) FROM pg_stat_activity WHERE datname=current_database() AND wait_event='advisory'
          AND query='SELECT pg_advisory_xact_lock(1984021131)'`)).rows[0]?.count), { timeout: 10_000 }).toBe(2);
      } finally {
        await lock.query('ROLLBACK');
        lock.release();
      }
      const results = await Promise.all(deliveries);
      expect(results.map(result => result.out).sort()).toEqual([`PORTAL_DATABASE_PREPARED ${database}`, 'PORTAL_LOGINS_ALREADY_ISSUED']);
      const file = results.find(result => result.out.startsWith('PORTAL_DATABASE_PREPARED'))!.file;
      await expect(readFile(results.find(result => result.file !== file)!.file)).rejects.toThrow();
      const first = await connections(file);
      expect(Object.keys(first)).toEqual(['PORTAL_DATABASE_URL', 'ADMIN_DATABASE_URL', 'ACCOUNT_OPERATOR_DATABASE_URL']);
      for (const [variable, role] of [['PORTAL_DATABASE_URL', PORTAL_ROLE], ['ADMIN_DATABASE_URL', ADMIN_WEB_ROLE], ['ACCOUNT_OPERATOR_DATABASE_URL', ACCOUNT_OPERATOR_ROLE]] as const) {
        const pool = track(createPool(first[variable]!, { max: 1 }));
        try { await assertAccountDatabaseRole(pool, role); } finally { await pool.end(); }
      }
      // A file that exists is never overwritten, and an issued login is never silently replaced.
      expect(run(['--issue-logins', '--database', database], { PORTAL_LOGINS_ENV_FILE: file }).out).toContain('PORTAL_LOGINS_ALREADY_ISSUED');

      const rotated = resolve('output', `portal-logins-test-${randomUUID()}.env`);
      try {
        expect(run(['--rotate-logins', '--database', database], { PORTAL_LOGINS_ENV_FILE: file }).code).not.toBe(0); // exclusive creation: the file exists
        expect(run(['--rotate-logins', '--database', database], { PORTAL_LOGINS_ENV_FILE: rotated }).out.trim()).toBe(`PORTAL_DATABASE_PREPARED ${database}`);
        const second = await connections(rotated);
        const old = track(createPool(first.PORTAL_DATABASE_URL!, { max: 1 }));
        await expect(old.query('SELECT 1')).rejects.toThrow(); // the previous password stops working
        await old.end();
        const fresh = track(createPool(second.PORTAL_DATABASE_URL!, { max: 1 }));
        await assertAccountDatabaseRole(fresh, PORTAL_ROLE);
        await fresh.end();
      } finally { await unlink(rotated).catch(() => undefined); }
    } finally { await Promise.allSettled(files.map(file => unlink(file))); }
  }, 120_000);

  it('creates no private file when issuing is refused', async () => {
    const file = resolve('output', `portal-logins-test-${randomUUID()}.env`);
    // Every login exists from the previous test, so issuing is refused before any file is created.
    expect(run(['--issue-logins', '--database', database], { PORTAL_LOGINS_ENV_FILE: file }).out).toContain('PORTAL_LOGINS_ALREADY_ISSUED');
    await expect(readFile(file)).rejects.toThrow();
  });
});
