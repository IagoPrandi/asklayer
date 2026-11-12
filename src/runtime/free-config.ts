import { readdir } from 'node:fs/promises';
import { loadConfig, type AppConfig } from '../config.js';
import type { DatabasePool } from '../db/pool.js';

/** Dedicated WhatsApp launch process. Never silently override a paid configuration. */
export function loadFreeConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  if (env.PAYMENTS_ENABLED !== 'false' || env.WHATSAPP_PAID_ENABLED !== 'false')
    throw new Error('FREE_RUNTIME_PAYMENTS_MUST_BE_DISABLED');
  if (env.WHATSAPP_ENABLED !== 'true' || env.WHATSAPP_PROVIDER !== 'baileys')
    throw new Error('FREE_RUNTIME_REQUIRES_BAILEYS');
  if (!env.WHATSAPP_BAILEYS_AUTH_DIR?.trim())
    throw new Error('FREE_RUNTIME_AUTH_DIRECTORY_REQUIRED');
  if (env.TELEGRAM_BOT_TOKEN?.trim() || env.TELEGRAM_WEBHOOK_SECRET?.trim())
    throw new Error('FREE_RUNTIME_CHANNEL_MISMATCH');
  const config = loadConfig(env);
  let url: URL;
  try { url = new URL(config.databaseUrl); }
  catch { throw new Error('FREE_RUNTIME_DATABASE_URL_INVALID'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.pathname || url.pathname === '/')
    throw new Error('FREE_RUNTIME_DATABASE_URL_INVALID');
  // Baileys holds a session-level advisory lease on a dedicated pg client.
  if (url.hostname.includes('-pooler.')) throw new Error('FREE_RUNTIME_DIRECT_DATABASE_REQUIRED');
  if (url.hostname.endsWith('.neon.tech') && !['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? ''))
    throw new Error('FREE_RUNTIME_DATABASE_TLS_REQUIRED');
  return config;
}

/** Fail before opening WhatsApp if this exact image's schema has not been applied. */
export async function assertFreeSchema(pool: DatabasePool): Promise<void> {
  const expected = (await readdir(new URL('../db/migrations/', import.meta.url)))
    .filter(name => name.endsWith('.up.sql'));
  const applied = new Set((await pool.query<{name: string}>('SELECT name FROM schema_migrations')).rows.map(row => row.name));
  if (expected.some(name => !applied.has(name))) throw new Error('FREE_RUNTIME_MIGRATIONS_REQUIRED');
  const pending = await pool.query(`SELECT 1 FROM call_escrows
    WHERE status NOT IN ('settled','refunded','unfunded_expired') LIMIT 1`);
  if (pending.rowCount) throw new Error('FREE_RUNTIME_ACTIVE_PAYMENTS_EXIST');
}
