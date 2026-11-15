import { open, unlink } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createPool } from '../src/db/pool.js';
import { FREE_IDENTITY_ROLE } from '../src/db/free-roles.js';
import { issuePublicCredential, revokePublicCredential } from '../src/runtime/public-identity.js';

// Explicit operator-only connection. Never install this credential in the Function.
const [action, id] = process.argv.slice(2);
let file: Awaited<ReturnType<typeof open>> | undefined;
let destination: string | undefined;
let success = false;
try {
  const url = new URL(process.env.FREE_IDENTITY_DATABASE_URL ?? '');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || decodeURIComponent(url.username) !== FREE_IDENTITY_ROLE ||
    url.hostname.includes('-pooler.') || !url.pathname.includes('askhuman_interaction') ||
    (url.hostname.endsWith('.neon.tech') && !['verify-full', 'verify-ca', 'require'].includes(url.searchParams.get('sslmode') ?? '')))
    throw new Error('PUBLIC_OPERATOR_DATABASE_REQUIRED');
  if (!['issue', 'rotate', 'revoke'].includes(action ?? '') ||
    (action !== 'issue' && !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id ?? '')) ||
    (action === 'issue' && id !== undefined)) throw new Error('PUBLIC_ACCESS_ARGUMENTS_INVALID');
  if (action !== 'revoke') {
    const output = process.env.FREE_ACCESS_DELIVERY_FILE;
    if (!output || !isAbsolute(output)) throw new Error('PUBLIC_PRIVATE_DELIVERY_FILE_REQUIRED');
    destination = resolve(output);
    const inside = relative(resolve('.'), destination);
    if (!inside.startsWith('..') && !isAbsolute(inside)) throw new Error('PUBLIC_DELIVERY_MUST_BE_OUTSIDE_CHECKOUT');
    // Existing private directory required. Exclusive creation avoids overwriting a delivered key.
    file = await open(destination, 'wx', 0o600);
    if (process.platform === 'win32') {
      const identity = execFileSync('whoami.exe', ['/user', '/fo', 'csv', '/nh'], { encoding: 'utf8', windowsHide: true });
      const sid = identity.match(/S-1-\d+(?:-\d+)+/)?.[0];
      if (!sid) throw new Error('PUBLIC_DELIVERY_IDENTITY_REQUIRED');
      // A new Windows file must not inherit access for other local users.
      execFileSync('icacls.exe', [destination, '/inheritance:r', '/grant:r', `*${sid}:F`], { stdio: 'ignore', windowsHide: true });
    }
  }
  const pool = createPool(url.toString());
  try {
    if (action === 'revoke') await revokePublicCredential(pool, id!);
    else {
      await issuePublicCredential(pool, action === 'rotate' ? id! : undefined, async result => {
        await file!.writeFile(`${JSON.stringify(result)}\n`, 'utf8'); await file!.sync();
      });
    }
    success = true;
    process.stdout.write('PUBLIC_ACCESS_OPERATION_COMPLETED\n');
  } finally { await pool.end(); }
} catch {
  // No driver message, connection string, secret or owner data in diagnostics.
  process.stderr.write('PUBLIC_ACCESS_OPERATION_FAILED\n'); process.exitCode = 1;
} finally {
  await file?.close();
  if (file && !success && destination) await unlink(destination);
}
