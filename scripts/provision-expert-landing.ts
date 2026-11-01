import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import { createPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { assertLandingDatabaseRole } from '../src/expert-landing/access.js';

const file = process.argv[2];
if (!file || !/^\.env(?:\.[a-z]+)*\.local$/.test(file))
  throw new Error('Supply a private .env.local or .env.preview.local file');
const original = await readFile(file, 'utf8');
const env = parseEnv(original);
const origin = new URL(process.argv[3] ?? env.EXPERT_LANDING_ORIGIN ?? '');
if (origin.protocol !== 'https:' || origin.href !== `${origin.origin}/`)
  throw new Error('Supply the actual HTTPS production origin returned by Vercel as the third argument');
const save = async (values: Record<string, string>): Promise<void> => {
  const lines = original.split(/\r?\n/).filter(line => {
    const key = /^([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];
    return !key || !Object.hasOwn(values, key);
  });
  await writeFile(file, lines.join('\n').trimEnd() + '\n' + Object.entries(values)
    .map(([key, value]) => `${key}=${JSON.stringify(value)}`).join('\n') + '\n');
};
const direct = new URL(env.DATABASE_URL_UNPOOLED ?? '');
if (!direct.hostname.endsWith('.neon.tech') || direct.hostname.includes('-pooler'))
  throw new Error('A direct Neon migration connection is required');
direct.searchParams.set('sslmode', 'verify-full');
const owner = createPool(direct.href);
const credentials: Record<string, string> = {};
try {
  await runMigrations(owner);
  const roles = [
    ['askhuman_landing', 'EXPERT_LANDING_DATABASE_URL'],
    ['askhuman_landing_operator', 'EXPERT_LANDING_OPERATOR_DATABASE_URL'],
    ['askhuman_landing_maintenance', 'EXPERT_LANDING_MAINTENANCE_DATABASE_URL'],
  ] as const;
  for (const [role, variable] of roles) {
    const exists = (await owner.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount;
    if (exists) {
      if (!env[variable] || new URL(env[variable]).username !== role)
        throw new Error(`Existing ${role} requires its saved credential; refusing to reset its password`);
      credentials[variable] = env[variable];
    } else {
      // Both identifiers and generated passwords contain only safe identifier/base64url characters.
      const password = randomBytes(32).toString('base64url');
      await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD '${password}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT`);
      const url = new URL(env.DATABASE_URL ?? '');
      url.username = role;
      url.password = password;
      url.searchParams.set('sslmode', 'verify-full');
      credentials[variable] = url.href;
      // Save each newly created role immediately so a later failure never loses its credential.
      await save(credentials);
    }
  }
  await owner.query(`
    GRANT USAGE ON SCHEMA public TO askhuman_landing, askhuman_landing_operator, askhuman_landing_maintenance;
    GRANT INSERT ON expert_pre_registrations TO askhuman_landing;
    GRANT SELECT (id,email,status) ON expert_pre_registrations TO askhuman_landing;
    GRANT UPDATE (id) ON expert_pre_registrations TO askhuman_landing;
    GRANT SELECT,INSERT ON expert_pre_registration_requests TO askhuman_landing;
    GRANT SELECT,INSERT,UPDATE ON expert_landing_rate_limits,expert_landing_metrics TO askhuman_landing;
    GRANT INSERT ON mcp_waitlist TO askhuman_landing;
    GRANT SELECT,DELETE ON expert_pre_registrations TO askhuman_landing_operator;
    GRANT UPDATE (status,updated_at) ON expert_pre_registrations TO askhuman_landing_operator;
    GRANT SELECT,INSERT ON expert_pre_registration_reviews TO askhuman_landing_operator;
    GRANT SELECT ON expert_pre_registration_requests TO askhuman_landing_operator;
    GRANT SELECT,DELETE ON expert_landing_rate_limits,expert_landing_metrics TO askhuman_landing_operator;
    GRANT SELECT,DELETE ON mcp_waitlist TO askhuman_landing_operator;
    GRANT SELECT (expires_at),DELETE ON expert_pre_registrations TO askhuman_landing_maintenance;
    GRANT SELECT,DELETE ON expert_landing_rate_limits,expert_landing_metrics TO askhuman_landing_maintenance;
    GRANT SELECT (expires_at),DELETE ON mcp_waitlist TO askhuman_landing_maintenance;
  `);
  const runtime = createPool(credentials.EXPERT_LANDING_DATABASE_URL!);
  try { await assertLandingDatabaseRole(runtime); } finally { await runtime.end(); }
  const config = {
    ...credentials,
    EXPERT_LANDING_ENABLED: 'true',
    EXPERT_LANDING_ORIGIN: origin.origin,
    EXPERT_LANDING_PRIVACY_URL: `${origin.origin}/experts/privacy`,
    EXPERT_LANDING_PRIVACY_VERSION: 'experts-2026-10-15-365-days',
    EXPERT_LANDING_SUPPORT_EMAIL: 'support@askhuman.com',
    EXPERT_LANDING_RETENTION_DAYS: '365',
    EXPERT_LANDING_REVIEW_OWNER: 'askhuman',
    EXPERT_LANDING_CLAIMS_REVIEWED: 'true',
    EXPERT_LANDING_RATE_SECRET: env.EXPERT_LANDING_RATE_SECRET || randomBytes(32).toString('base64url'),
    CRON_SECRET: env.CRON_SECRET || randomBytes(32).toString('base64url'),
  };
  await save(config);
  console.log(JSON.stringify({ migrations: 'applied', restrictedRole: 'verified', roles: roles.map(([role]) => role), configurationFile: file, secrets: 'saved privately' }));
} catch (error) {
  // PostgreSQL errors can contain credentials in utility statements. Print stable codes only.
  console.error(JSON.stringify({ code: 'LANDING_PROVISION_FAILED', databaseCode: (error as { code?: string }).code ?? 'CONFIGURATION_ERROR' }));
  process.exitCode = 1;
} finally { await owner.end(); }
