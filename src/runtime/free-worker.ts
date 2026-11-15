import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { DatabasePool } from '../db/pool.js';
import { FREE_WORKER_ROLE } from '../db/free-roles.js';
import { configuredPrivacyService, type PrivacyService } from '../interactions/privacy.js';
import { validateAccount, type BaileysAccount } from '../whatsapp/baileys/identity.js';
import { startBaileysRuntime } from '../whatsapp/baileys/runtime.js';
import { assertFreeSchema, loadFreeConfig } from './free-config.js';
import { assertOperatingHours, assertWorkFitsWindow, assertDispatchFitsWindow, isOperatingHours } from './operating-hours.js';

/** Worker-only configuration: never install an owner/API credential on this host. */
export function loadFreeWorkerConfig(env: NodeJS.ProcessEnv = process.env) {
  const databaseUrl = env.FREE_WORKER_DATABASE_URL?.trim();
  if (!databaseUrl) throw new Error('FREE_WORKER_DATABASE_REQUIRED');
  if (env.DATABASE_URL?.trim() && env.DATABASE_URL.trim() !== databaseUrl)
    throw new Error('FREE_WORKER_DATABASE_MISMATCH');
  const config = loadFreeConfig({ ...env, DATABASE_URL: databaseUrl });
  const account = { namespace: env.WHATSAPP_ACCOUNT_NAMESPACE ?? '', accountJid: env.WHATSAPP_ACCOUNT_JID ?? '' };
  validateAccount(account);
  if (!config.whatsapp || !('provider' in config.whatsapp)) throw new Error('FREE_RUNTIME_REQUIRES_BAILEYS');
  return { databaseUrl, whatsapp: config.whatsapp, account: Object.freeze(account) };
}

/** No Fastify, public routes, Telegram maintenance, migrations, seed or model. */
export async function startFreeWorker(pool: DatabasePool, config: ReturnType<typeof loadFreeWorkerConfig>,
  emit: (code: string) => void, privacy: PrivacyService = configuredPrivacyService(), now: () => Date = () => new Date()) {
  assertOperatingHours(now());
  await assertFreeSchema(pool);
  const role = (await pool.query<{ name: string }>('SELECT current_user AS name')).rows[0]?.name;
  if (role !== FREE_WORKER_ROLE) throw new Error('FREE_WORKER_ROLE_REQUIRED');
  const pinned = await pool.query('SELECT 1 FROM baileys_accounts WHERE namespace=$1 AND account_jid=$2',
    [config.account.namespace, config.account.accountJid]);
  if (pinned.rowCount !== 1) throw new Error('FREE_WORKER_ACCOUNT_BINDING_REQUIRED');
  // The locked runtime repeats this comparison before acquiring its lease/opening a socket.
  const binding = JSON.parse(await readFile(resolve(config.whatsapp.authDir, 'askhuman-account.json'), 'utf8')) as BaileysAccount;
  validateAccount(binding);
  if (binding.namespace !== config.account.namespace || binding.accountJid !== config.account.accountJid)
    throw new Error('FREE_WORKER_ACCOUNT_MISMATCH');
  return startBaileysRuntime(pool, config.whatsapp, privacy, emit, undefined, true, undefined, config.account, {
    open: () => isOperatingHours(now()),
    authorize: (key, terms) => {
      assertOperatingHours(now());
      const kind = key.startsWith('whatsapp-invitation:') ? 'invitation' : terms?.purpose === 'question' ? 'question' : undefined;
      if (kind && terms?.phase === 'dispatch') assertDispatchFitsWindow(kind, terms.createdAt, now());
      else if (kind) assertWorkFitsWindow(kind, now());
    },
  });
}
