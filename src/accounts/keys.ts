import { randomBytes } from 'node:crypto';
import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ConflictError, InputError, NotFoundError } from '../domain/errors.js';
import { CREDENTIAL_LIFETIME_DAYS, digest } from '../runtime/public-identity.js';

/** Active keys per owner (PRD-21 M21.4.2). Operator-issued keys count: they are keys of the same owner. */
export const MAX_ACTIVE_KEYS = 5;
export const KEY_LABEL_MAX = 60;

export type ApiKey = { id: string; label: string | null; prefix: string | null; createdAt: Date; expiresAt: Date; lastUsedAt: Date | null };
export type IssuedApiKey = ApiKey & { token: string };

/** 1 to 60 characters after trimming, no control characters; anything else is refused, never altered. */
export function keyLabel(value: unknown): string {
  const label = typeof value === 'string' ? value.trim() : '';
  if (label.length < 1 || label.length > KEY_LABEL_MAX || /\p{Cc}/u.test(label))
    throw new InputError('API_KEY_LABEL_INVALID', `A key label has 1 to ${KEY_LABEL_MAX} characters.`);
  return label;
}

type KeyRow = { id: string; label: string | null; token_prefix: string | null; created_at: Date; expires_at: Date; last_used_at: Date | null };
const toKey = (row: KeyRow): ApiKey => ({ id: row.id, label: row.label, prefix: row.token_prefix,
  createdAt: row.created_at, expiresAt: row.expires_at, lastUsedAt: row.last_used_at });

/** Keys that still authenticate: not revoked and not expired, newest first. */
export async function listActiveKeys(pool: DatabasePool, ownerId: string): Promise<ApiKey[]> {
  const { rows } = await pool.query<KeyRow>(`SELECT id,label,token_prefix,created_at,expires_at,last_used_at FROM public_credentials
    WHERE owner_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY created_at DESC,id`, [ownerId]);
  return rows.map(toKey);
}

/**
 * Issues one more key without touching the others (the operator path replaces the single key; this one does not).
 * The owner row is locked, so concurrent requests count and insert one at a time and the limit cannot be exceeded.
 * The clear key is returned once and only its digest is stored.
 */
export async function issueAccountKey(pool: DatabasePool, ownerId: string, label: string): Promise<IssuedApiKey> {
  return withTransaction(pool, async client => {
    const owner = (await client.query('SELECT 1 FROM public_owners WHERE id=$1 AND disabled_at IS NULL FOR UPDATE', [ownerId])).rowCount;
    if (owner !== 1) throw new NotFoundError('ACCOUNT_DEACTIVATED', 'This account is deactivated.');
    const active = Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM public_credentials
      WHERE owner_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp()`, [ownerId])).rows[0]!.n);
    if (active >= MAX_ACTIVE_KEYS) throw new ConflictError('API_KEY_LIMIT_REACHED', `An account can have ${MAX_ACTIVE_KEYS} active keys. Revoke one to create another.`);
    const token = `ah_${randomBytes(32).toString('base64url')}`;
    const row = (await client.query<KeyRow>(`INSERT INTO public_credentials(owner_id,token_digest,expires_at,label,token_prefix)
      VALUES($1,$2,clock_timestamp()+$3*interval '1 day',$4,$5) RETURNING id,label,token_prefix,created_at,expires_at,last_used_at`,
    [ownerId, digest(token), CREDENTIAL_LIFETIME_DAYS, label, token.slice(0, 9)])).rows[0]!;
    return { ...toKey(row), token };
  });
}

/** Revokes a key of this owner. A key of another owner is indistinguishable from a missing one. */
export async function revokeAccountKey(pool: DatabasePool, ownerId: string, keyId: string): Promise<void> {
  if (!/^[a-f0-9-]{36}$/i.test(keyId)) throw new NotFoundError('API_KEY_NOT_FOUND', 'Key not found.');
  const result = await pool.query(`UPDATE public_credentials SET revoked_at=clock_timestamp()
    WHERE id=$1 AND owner_id=$2 AND revoked_at IS NULL AND expires_at>clock_timestamp() RETURNING id`, [keyId, ownerId]);
  if (result.rowCount !== 1) throw new NotFoundError('API_KEY_NOT_FOUND', 'Key not found.');
}
