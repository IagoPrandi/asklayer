import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { NotFoundError } from '../domain/errors.js';

export type ConnectedApp = { consentId: string; clientId: string; name: string; scopes: string[]; connectedAt: Date };

type AppRow = { consent_id: string; client_id: string; name: string | null; redirect_uris: unknown; scopes: unknown; created_at: Date };

/** An application that registered without a name is identified by the host it returns to, as on the consent page. */
function displayName(name: string | null, redirectUris: unknown): string {
  if (name) return name;
  const first: unknown = Array.isArray(redirectUris) ? redirectUris[0] : undefined;
  try { return new URL(String(first)).host; } catch { return ''; }
}

/** The applications this person authorized: one row per consent, newest first. An empty name is shown as unnamed by the page. */
export async function listConnectedApps(pool: DatabasePool, userId: string): Promise<ConnectedApp[]> {
  const { rows } = await pool.query<AppRow>(`SELECT c."id" AS consent_id,c."clientId" AS client_id,k."name" AS name,
    k."redirectUris" AS redirect_uris,c."scopes" AS scopes,c."createdAt" AS created_at
    FROM "oauthConsent" c JOIN "oauthClient" k ON k."clientId"=c."clientId"
    WHERE c."userId"=$1 ORDER BY c."createdAt" DESC,c."id"`, [userId]);
  return rows.map(row => ({ consentId: row.consent_id, clientId: row.client_id, name: displayName(row.name, row.redirect_uris),
    scopes: Array.isArray(row.scopes) ? (row.scopes as unknown[]).filter((scope): scope is string => typeof scope === 'string') : [],
    connectedAt: row.created_at }));
}

/**
 * Removes the person's consent to an application and every refresh and access token that application holds for
 * this person, inside the caller's transaction (the person's page and the administrator share it): the next refresh fails
 * and the application must ask for consent again. A JWT access token already issued is stateless and stays valid until
 * its own expiry (at most 15 minutes, see PRD-21 D-E21-13). Returns the application's client id.
 */
export async function revokeConsent(client: DatabaseClient, userId: string, consentId: string, { lockRow = true }: { lockRow?: boolean } = {}): Promise<string> {
  // A row lock needs the UPDATE privilege, which the administrator's role deliberately does not hold; the deletes below are idempotent.
  const consent = (await client.query<{ client_id: string }>(`SELECT "clientId" AS client_id FROM "oauthConsent" WHERE "id"=$1 AND "userId"=$2${lockRow ? ' FOR UPDATE' : ''}`,
    [consentId, userId])).rows[0];
  // A consent of another person is indistinguishable from a missing one.
  if (!consent) throw new NotFoundError('APP_NOT_FOUND', 'Application not found.');
  await client.query('DELETE FROM "oauthRefreshToken" WHERE "userId"=$1 AND "clientId"=$2', [userId, consent.client_id]);
  await client.query('DELETE FROM "oauthAccessToken" WHERE "userId"=$1 AND "clientId"=$2', [userId, consent.client_id]);
  await client.query('DELETE FROM "oauthConsent" WHERE "userId"=$1 AND "clientId"=$2', [userId, consent.client_id]);
  return consent.client_id;
}

export async function revokeConnectedApp(pool: DatabasePool, userId: string, consentId: string): Promise<void> {
  await withTransaction(pool, async client => { await revokeConsent(client, userId, consentId); });
}
