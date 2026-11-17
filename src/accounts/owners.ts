import { randomBytes } from 'node:crypto';
import type { DatabasePool } from '../db/pool.js';

export type AccountOwner = { id: string; domainToken: string; disabled: boolean };

/** One stable MCP owner per account; repeated calls are idempotent. */
export async function ensureOwner(pool: DatabasePool, userId: string): Promise<AccountOwner> {
  await pool.query(`INSERT INTO public_owners(domain_token,user_id) VALUES($1,$2) ON CONFLICT (user_id) DO NOTHING`,
    [randomBytes(32).toString('base64url'), userId]);
  const row = (await pool.query<{ id: string; domain_token: string; disabled_at: Date | null }>(
    'SELECT id,domain_token,disabled_at FROM public_owners WHERE user_id=$1', [userId])).rows[0];
  if (!row) throw new Error('PUBLIC_OWNER_UNAVAILABLE');
  return { id: row.id, domainToken: row.domain_token, disabled: row.disabled_at !== null };
}
