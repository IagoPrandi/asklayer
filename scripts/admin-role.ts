import { createPool } from '../src/db/pool.js';
import { ACCOUNT_OPERATOR_ROLE, assertAccountDatabaseRole } from '../src/db/portal-roles.js';
import { setAccountRole } from '../src/accounts/admin-role.js';

// Operator-only: `npm run admin:grant -- <email>` / `npm run admin:revoke -- <email>`. The connection uses the
// dedicated account-operator role, never the portal's, and never the owner credential.
const [action, email] = process.argv.slice(2);
try {
  let url: URL;
  try { url = new URL(process.env.ACCOUNT_OPERATOR_DATABASE_URL ?? ''); } catch { throw new Error('ACCOUNT_OPERATOR_DATABASE_REQUIRED'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || decodeURIComponent(url.username) !== ACCOUNT_OPERATOR_ROLE ||
    url.hostname.includes('-pooler.') ||
    (url.hostname.endsWith('.neon.tech') && !['verify-full', 'verify-ca', 'require'].includes(url.searchParams.get('sslmode') ?? '')))
    throw new Error('ACCOUNT_OPERATOR_DATABASE_REQUIRED');
  if (!['grant', 'revoke'].includes(action ?? '') || !email) throw new Error('ADMIN_ROLE_ARGUMENTS_INVALID');
  const pool = createPool(url.toString(), { max: 1 });
  try {
    await assertAccountDatabaseRole(pool, ACCOUNT_OPERATOR_ROLE);
    await setAccountRole(pool, email, action === 'grant' ? 'admin' : 'user');
    process.stdout.write(action === 'grant' ? 'ADMIN_ROLE_GRANTED\n' : 'ADMIN_ROLE_REVOKED\n');
  } finally { await pool.end(); }
} catch (error) {
  // Only this tool's own codes are printed; driver messages could carry hosts or credentials.
  const code = error instanceof Error && /^(ACCOUNT|ADMIN)_[A-Z_]+/.test(error.message) ? error.message : 'ADMIN_ROLE_OPERATION_FAILED';
  process.stderr.write(`${code}\n`); process.exitCode = 1;
}
