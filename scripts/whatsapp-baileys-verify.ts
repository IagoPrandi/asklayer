import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { createPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { configuredPrivacyService } from '../src/interactions/privacy.js';
import { baileysAuthDirectory, checkAuthDirectory } from '../src/whatsapp/baileys/auth.js';
import { startBaileysRuntime } from '../src/whatsapp/baileys/runtime.js';
import { validateAccount, type BaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { verifyBaileysReconnect } from './whatsapp-baileys-test.js';

export function readBaileysVerificationEnvironment(env: NodeJS.ProcessEnv) {
  if (!env.WHATSAPP_BAILEYS_AUTH_DIR?.trim()) throw new Error('BAILEYS_VERIFY_EXPLICIT_AUTH_DIR_REQUIRED');
  let database: URL;
  try { database = new URL(env.WHATSAPP_BAILEYS_TEST_DATABASE_URL ?? ''); }
  catch { throw new Error('BAILEYS_VERIFY_TEST_DATABASE_REQUIRED'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
    !/^\/[a-z0-9_]+_test$/.test(database.pathname) || database.search || database.hash)
    throw new Error('BAILEYS_VERIFY_ISOLATED_LOOPBACK_DATABASE_REQUIRED');
  return { connectionString: database.href, databaseName: database.pathname.slice(1), authDir: baileysAuthDirectory(env) };
}

/** Real M1 account + M2 durable-runtime lifecycle check. No diagnostic send or workflow authorization. */
export async function runBaileysVerification(args = process.argv.slice(2), env = process.env) {
  if (args.length > 1 || args.some(arg => arg !== '--check')) throw new Error('BAILEYS_VERIFY_USAGE: npm run whatsapp:verify-session [-- --check]');
  const config = readBaileysVerificationEnvironment(env);
  config.authDir = await checkAuthDirectory(config.authDir, process.cwd());
  const pool = createPool(config.connectionString);
  let runtime: Awaited<ReturnType<typeof startBaileysRuntime>> | undefined;
  try {
    const actual = (await pool.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name;
    if (actual !== config.databaseName) throw new Error('BAILEYS_VERIFY_DATABASE_MISMATCH');
    const path = resolve(config.authDir, 'askhuman-account.json');
    const pin = await readFile(path).catch(() => { throw new Error('BAILEYS_VERIFY_ACCOUNT_PIN_UNREADABLE'); });
    let binding: BaileysAccount;
    try { binding = JSON.parse(pin.toString('utf8')) as BaileysAccount; }
    catch { throw new Error('BAILEYS_VERIFY_ACCOUNT_PIN_INVALID'); }
    validateAccount(binding);
    if (args.includes('--check')) {
      process.stdout.write(JSON.stringify({ ready: true, isolatedDatabase: true, accountPinValid: true,
        socketStarted: false, migrationsRun: false, messagesSent: false }) + '\n');
      return;
    }
    await runMigrations(pool);
    const emit = (code: string) => process.stderr.write(JSON.stringify({ code }) + '\n');
    const start = () => startBaileysRuntime(pool, { provider: 'baileys', authDir: config.authDir }, configuredPrivacyService(), emit);
    const waitConnected = async (value: Awaited<ReturnType<typeof start>>) => {
      const deadline = Date.now() + 30000;
      while (value.session.status().connection !== 'connected') {
        const state = value.session.status();
        if (state.error || state.qrAvailable || ['pairing', 'logged_out', 'stopped'].includes(state.connection))
          throw new Error('BAILEYS_VERIFY_SESSION_UNAVAILABLE');
        if (Date.now() >= deadline) throw new Error('BAILEYS_VERIFY_CONNECT_TIMEOUT');
        await delay(100);
      }
    };
    runtime = await start();
    await waitConnected(runtime);
    await verifyBaileysReconnect(runtime.session, runtime.disconnect);
    const reconnects = runtime.session.status().reconnects;
    await runtime.stop(); runtime = undefined;
    if (!pin.equals(await readFile(path))) throw new Error('BAILEYS_VERIFY_PIN_CHANGED');
    // A fresh runtime reloads the on-disk auth and reacquires both file and database ownership.
    runtime = await start();
    await waitConnected(runtime);
    const registered = await pool.query('SELECT 1 FROM baileys_accounts WHERE namespace=$1 AND account_jid=$2',
      [binding.namespace, binding.accountJid]);
    if (!registered.rowCount || runtime.session.status().qrAvailable || runtime.session.status().test !== 'not_sent')
      throw new Error('BAILEYS_VERIFY_RESTART_FAILED');
    const restartedReconnects = runtime.session.status().reconnects;
    await runtime.stop(); runtime = undefined;
    if (!pin.equals(await readFile(path))) throw new Error('BAILEYS_VERIFY_PIN_CHANGED');
    process.stdout.write(JSON.stringify({ code: 'BAILEYS_DURABLE_SESSION_VERIFIED', accountPinUnchanged: true,
      databaseAccountMatched: true, accountJidKind: binding.accountJid.endsWith('@lid') ? 'lid' : 'pn',
      controlledReconnects: reconnects, restartedReconnects, qrRequired: false,
      messagesSent: false, realReplyVerified: false, realReceiptsVerified: false, twoSidedLinkVerified: false }) + '\n');
  } finally { try { await runtime?.stop(); } finally { await pool.end(); } }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { await runBaileysVerification(); }
  catch (error) {
    process.stderr.write((error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message)
      ? error.message : 'BAILEYS_VERIFICATION_FAILED') + '\n');
    process.exitCode = 1;
  }
}
