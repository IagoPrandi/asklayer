import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { InputError, NotFoundError } from '../domain/errors.js';

/** The person must type the account e-mail; comparison ignores case and surrounding spaces only. */
export const confirmsEmail = (typed: unknown, email: string): boolean =>
  typeof typed === 'string' && typed.trim().toLowerCase() === email.trim().toLowerCase();

/**
 * The effects of deactivating an account, inside the caller's transaction (the person's own page and the administrator's
 * share them): the owner stops authenticating, every key, consent and OAuth token is revoked and every session ends.
 * Throws when the owner is already deactivated or does not belong to the user.
 */
export async function revokeAccountAccess(client: DatabaseClient, userId: string, ownerId: string): Promise<void> {
  const owner = await client.query('UPDATE public_owners SET disabled_at=clock_timestamp() WHERE id=$1 AND user_id=$2 AND disabled_at IS NULL RETURNING id', [ownerId, userId]);
  if (owner.rowCount !== 1) throw new NotFoundError('ACCOUNT_DEACTIVATED', 'This account is deactivated.');
  await client.query('UPDATE public_credentials SET revoked_at=clock_timestamp() WHERE owner_id=$1 AND revoked_at IS NULL', [ownerId]);
  await client.query('DELETE FROM "oauthRefreshToken" WHERE "userId"=$1', [userId]);
  await client.query('DELETE FROM "oauthAccessToken" WHERE "userId"=$1', [userId]);
  await client.query('DELETE FROM "oauthConsent" WHERE "userId"=$1', [userId]);
  await client.query('DELETE FROM "session" WHERE "userId"=$1', [userId]);
}

/**
 * Deactivates the account: the MCP owner stops authenticating (keys and OAuth tokens alike), every key, consent and
 * OAuth token is revoked and every session ends. Investigations and their history are not touched. One transaction:
 * either all of it happens or none.
 */
export async function deactivateAccount(pool: DatabasePool, userId: string, ownerId: string, email: string, typedEmail: unknown): Promise<void> {
  if (!confirmsEmail(typedEmail, email)) throw new InputError('EMAIL_CONFIRMATION_MISMATCH', 'Type the e-mail of this account to confirm.');
  await withTransaction(pool, client => revokeAccountAccess(client, userId, ownerId));
}
