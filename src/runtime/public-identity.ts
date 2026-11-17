import { createHash, randomBytes } from 'node:crypto';
import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';

const tokenPattern = /^ah_([A-Za-z0-9_-]{43})$/;
export const digest = (value: string) => createHash('sha256').update(value).digest('hex');
export const CREDENTIAL_LIFETIME_DAYS = 30;
/** `last_used_at` is refreshed at most this often per key, so authentication does not turn into a write per request. */
export const LAST_USED_REFRESH = '1 hour';

/** Operator only. Never return/store the clear credential except for its private delivery. */
type IssuedCredential = { ownerId: string; credentialId: string; token: string; expiresAt: string };
export async function issuePublicCredential(pool: DatabasePool, ownerId?: string,
  deliver?: (credential: IssuedCredential) => Promise<void>) {
  return withTransaction(pool, async client => {
    const owner = ownerId
      ? (await client.query<{ id: string }>('SELECT id FROM public_owners WHERE id=$1 AND disabled_at IS NULL FOR UPDATE', [ownerId])).rows[0]
      : (await client.query<{ id: string }>('INSERT INTO public_owners(domain_token) VALUES($1) RETURNING id',
        [randomBytes(32).toString('base64url')])).rows[0];
    if (!owner) throw new Error('PUBLIC_OWNER_UNAVAILABLE');
    // Atomic replacement: no overlap; rotation/per-identity loss recovery keeps ownership.
    await client.query('UPDATE public_credentials SET revoked_at=clock_timestamp() WHERE owner_id=$1 AND revoked_at IS NULL', [owner.id]);
    const token = `ah_${randomBytes(32).toString('base64url')}`;
    const credential = (await client.query<{ id: string; expires_at: Date }>(`INSERT INTO public_credentials(owner_id,token_digest,expires_at)
      VALUES($1,$2,clock_timestamp()+$3*interval '1 day') RETURNING id,expires_at`, [owner.id, digest(token), CREDENTIAL_LIFETIME_DAYS])).rows[0]!;
    const issued = { ownerId: owner.id, credentialId: credential.id, token, expiresAt: credential.expires_at.toISOString() };
    // Delivery failure rolls back both the new key and the old key's revocation.
    await deliver?.(issued);
    return issued;
  });
}

export async function revokePublicCredential(pool: DatabasePool, credentialId: string) {
  const result = await pool.query('UPDATE public_credentials SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE id=$1 RETURNING id', [credentialId]);
  if (result.rowCount !== 1) throw new Error('PUBLIC_CREDENTIAL_NOT_FOUND');
}

export type PublicIdentity = { ownerId: string; credentialId: string; domainToken: string };
export function publicBearer(request: Request): string | undefined {
  const header = request.headers.get('authorization');
  const match = header?.match(/^Bearer (ah_[A-Za-z0-9_-]{43})$/i);
  return match?.[1] && tokenPattern.test(match[1]) ? match[1] : undefined;
}

export async function authenticatePublicCredential(pool: DatabasePool, token: string): Promise<PublicIdentity | undefined> {
  if (!tokenPattern.test(token)) return undefined;
  // One round trip: the lookup and the throttled `last_used_at` refresh (at most once per LAST_USED_REFRESH per key).
  const row = (await pool.query<{ owner_id: string; id: string; domain_token: string }>(`WITH found AS (
      SELECT c.owner_id,c.id,o.domain_token,c.last_used_at
      FROM public_credentials c JOIN public_owners o ON o.id=c.owner_id
      WHERE c.token_digest=$1 AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp() AND o.disabled_at IS NULL),
    touched AS (
      UPDATE public_credentials SET last_used_at=clock_timestamp()
      WHERE id IN (SELECT id FROM found WHERE last_used_at IS NULL OR last_used_at<clock_timestamp()-interval '${LAST_USED_REFRESH}')
      RETURNING id)
    SELECT owner_id,id,domain_token FROM found`, [digest(token)])).rows[0];
  return row ? { ownerId: row.owner_id, credentialId: row.id, domainToken: row.domain_token } : undefined;
}

/** Database-clock fixed minute windows; atomic across processes/isolate restarts. */
export async function takePublicLimit(pool: DatabasePool, scope: string, maximum: number): Promise<boolean> {
  // No timers or unbounded invalid-token/IP keys; stale buckets expire on traffic.
  await pool.query("DELETE FROM public_request_limits WHERE bucket < date_trunc('minute',clock_timestamp())");
  const result = await pool.query(`INSERT INTO public_request_limits(scope,bucket,requests)
    VALUES($1,date_trunc('minute',clock_timestamp()),1)
    ON CONFLICT(scope,bucket) DO UPDATE SET requests=public_request_limits.requests+1
      WHERE public_request_limits.requests<$2 RETURNING requests`, [scope, maximum]);
  return result.rowCount === 1;
}
