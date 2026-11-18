import { randomBytes } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { open, unlink } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { createPool, withTransaction } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';

// Owner-only release step of the account portals (PRD-21 M21.7), never run by a function. It changes the database named by
// PORTAL_MIGRATION_DATABASE_URL, so the operator must also name that database after `--database`.
//   --install        apply the migrations (031-033 and any pending one), then the grants of the three account roles and of the
//                    API/worker roles (`installAccountDatabaseRoles` + `installFreeDatabaseRoles`). Creates no password.
//   --issue-logins   first login passwords of the portal, admin and operator roles, written to a private file under output/.
//   --rotate-logins  new login passwords for the same three roles (the previous ones stop working), written the same way.
const MODES = ['--install', '--issue-logins', '--rotate-logins'] as const;
const HOSTED_DATABASE = 'askhuman_interaction_dev';
const LOGIN_ROLES = [[PORTAL_ROLE, 'PORTAL_DATABASE_URL'], [ADMIN_WEB_ROLE, 'ADMIN_DATABASE_URL'], [ACCOUNT_OPERATOR_ROLE, 'ACCOUNT_OPERATOR_DATABASE_URL']] as const;

/**
 * The target is either an isolated local database (loopback host, name ending in `_test`) or the one hosted interaction
 * database (direct Neon host, TLS required, exactly `askhuman_interaction_dev`). Anything else is refused before connecting.
 */
export function portalTarget(rawUrl: string | undefined, confirmed: string | undefined): URL {
  let url: URL;
  try { url = new URL(rawUrl ?? ''); } catch { throw new Error('PORTAL_PREPARATION_TARGET_REQUIRED'); }
  const database = url.pathname.slice(1);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname) && database.endsWith('_test');
  const hosted = url.hostname.endsWith('.neon.tech') && !url.hostname.includes('-pooler.') && database === HOSTED_DATABASE &&
    ['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !(local || hosted)) throw new Error('PORTAL_PREPARATION_TARGET_REFUSED');
  if (confirmed !== database) throw new Error('PORTAL_PREPARATION_DATABASE_NOT_CONFIRMED');
  return url;
}

/** Only the database name is ever printed after the target is checked: no host, user or password. */
async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const mode = args.find(argument => (MODES as readonly string[]).includes(argument));
  const confirmed = args[args.indexOf('--database') + 1];
  if (!mode || args.length !== 3 || args[0] !== mode || args[1] !== '--database') throw new Error('PORTAL_PREPARATION_ARGUMENTS_INVALID');
  const url = portalTarget(process.env.PORTAL_MIGRATION_DATABASE_URL, confirmed);
  const output = resolve(process.env.PORTAL_LOGINS_ENV_FILE ?? 'output/portal-logins.env');
  let file: Awaited<ReturnType<typeof open>> | undefined;
  let success = false;
  const pool = createPool(url.toString(), { max: 2 });
  pool.on('error', () => undefined);
  try {
    if (mode === '--install') {
      await runMigrations(pool);
      // One transaction: the API and worker roles that serve traffic never see their grants revoked and not yet restored.
      await withTransaction(pool, async client => {
        await installAccountDatabaseRoles(client);
        await installFreeDatabaseRoles(client);
      });
    } else {
      const state = (await pool.query<{ rolname: string; rolcanlogin: boolean }>('SELECT rolname, rolcanlogin FROM pg_roles WHERE rolname=ANY($1)',
        [LOGIN_ROLES.map(([role]) => role)])).rows;
      if (state.length !== LOGIN_ROLES.length) throw new Error('PORTAL_ROLES_REQUIRED');
      const logins = state.filter(role => role.rolcanlogin).length;
      if (mode === '--issue-logins' && logins > 0) throw new Error('PORTAL_LOGINS_ALREADY_ISSUED');
      if (mode === '--rotate-logins' && logins !== LOGIN_ROLES.length) throw new Error('PORTAL_LOGINS_NOT_ISSUED');
      const destination = relative(resolve('output'), output);
      if (isAbsolute(destination) || destination.startsWith('..') || !destination) throw new Error('PORTAL_PRIVATE_OUTPUT_REQUIRED');
      file = await open(output, 'wx', 0o600);
      if (process.platform === 'win32') {
        // The Windows tools are called by absolute path: a `whoami` of another toolchain earlier in PATH (Git Bash) answers differently.
        const root = process.env.SystemRoot;
        if (!root) throw new Error('PORTAL_DELIVERY_IDENTITY_REQUIRED');
        const sid = execFileSync(join(root, 'System32', 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true })
          .match(/S-1-\d+(?:-\d+)+/)?.[0];
        if (!sid) throw new Error('PORTAL_DELIVERY_IDENTITY_REQUIRED');
        execFileSync(join(root, 'System32', 'icacls.exe'), [output, '/inheritance:r', '/grant:r', `*${sid}:F`], { stdio: 'ignore', windowsHide: true });
      }
      const issued = file;
      await withTransaction(pool, async client => {
        await client.query('SELECT pg_advisory_xact_lock(1984021131)');
        const lines: string[] = [];
        for (const [role, variable] of LOGIN_ROLES) {
          const password = randomBytes(32).toString('hex');
          // Role names are constants and the password is generated: no caller-controlled SQL is interpolated.
          await client.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
          const connection = new URL(url); connection.username = role; connection.password = password;
          // The functions connect through the pooler; the operator CLI needs a direct connection.
          if (role !== ACCOUNT_OPERATOR_ROLE && connection.hostname.endsWith('.neon.tech')) connection.hostname = connection.hostname.replace('.', '-pooler.');
          lines.push(`${variable}=${connection}`);
        }
        await issued.writeFile(`${lines.join('\n')}\n`, 'utf8');
        await issued.sync();
      });
    }
    success = true;
    process.stdout.write(`PORTAL_DATABASE_PREPARED ${url.pathname.slice(1)}\n`);
  } finally {
    await pool.end();
    await file?.close();
    if (file && !success) await unlink(output);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  try { await main(); }
  catch (error) {
    // Only this tool's own codes are printed; a driver message could carry the host or the credential.
    const code = error instanceof Error && /^PORTAL_[A-Z_]+$/.test(error.message) ? error.message : 'PORTAL_DATABASE_PREPARATION_FAILED';
    process.stderr.write(`${code}\n`); process.exitCode = 1;
  }
}
