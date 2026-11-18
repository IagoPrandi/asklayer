import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { AppError, InputError, NotFoundError } from '../domain/errors.js';
import { revokeConsent } from '../accounts/apps.js';
import { revokeAccountAccess } from '../accounts/deactivation.js';
import { auditOf, justification, recordAudit, type AuditRow } from './audit.js';
import { PAGE_SIZE } from './experts.js';

const QUERY_MAX = 254;
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONSENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export type UserSummary = { id: string; email: string; name: string; role: string; createdAt: Date; deactivatedAt: Date | null; hasOwner: boolean;
  activeKeys: number; apps: number; expertId: string | null };
export type UserPage = { items: UserSummary[]; page: number; hasNext: boolean };

type SummaryRow = { id: string; email: string; name: string; role: string; created_at: Date; disabled_at: Date | null; owner_id: string | null;
  keys: string; apps: string; expert_id: string | null };

const SUMMARY_SQL = `SELECT u.id,u.email,u.name,u.role,u."createdAt" AS created_at,o.disabled_at,o.id AS owner_id,
  (SELECT count(*) FROM public_credentials c WHERE c.owner_id=o.id AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp()) AS keys,
  (SELECT count(*) FROM "oauthConsent" k WHERE k."userId"=u.id) AS apps,
  (SELECT a.expert_id FROM expert_accounts a WHERE a.user_id=u.id) AS expert_id
  FROM "user" u LEFT JOIN public_owners o ON o.user_id=u.id`;

const summaryOf = (row: SummaryRow): UserSummary => ({ id: row.id, email: row.email, name: row.name, role: row.role, createdAt: row.created_at,
  deactivatedAt: row.disabled_at, hasOwner: row.owner_id !== null, activeKeys: Number(row.keys), apps: Number(row.apps), expertId: row.expert_id });

const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, character => `\\${character}`)}%`;

/** Accounts, each with its MCP owner: by part of the e-mail or the exact account id; without a search, the newest accounts. */
export async function searchUsers(pool: DatabasePool, query: string | undefined, page: number): Promise<UserPage> {
  const text = query?.trim() ?? '';
  if ([...text].length > QUERY_MAX || /\p{Cc}/u.test(text)) throw new InputError('INVALID_FILTER', 'The search is invalid.');
  const { rows } = await pool.query<SummaryRow>(`${SUMMARY_SQL} WHERE ($1::text IS NULL OR u.email ILIKE $2 ESCAPE '\\' OR u.id=$1)
    ORDER BY u."createdAt" DESC,u.id LIMIT $3 OFFSET $4`, [text === '' ? null : text, likePattern(text), PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
  return { page, hasNext: rows.length > PAGE_SIZE, items: rows.slice(0, PAGE_SIZE).map(summaryOf) };
}

export type UserKey = { id: string; label: string | null; prefix: string | null; createdAt: Date; expiresAt: Date; lastUsedAt: Date | null };
export type UserApp = { consentId: string; name: string; scopes: string[]; connectedAt: Date };
export type UserDetail = UserSummary & { keys: UserKey[]; connectedApps: UserApp[]; audit: AuditRow[] };

const requireUserId = (id: string): void => { if (!USER_ID.test(id)) throw new NotFoundError('USER_NOT_FOUND', 'Account not found.'); };

/** One account: the keys that still work (label, prefix and dates, never the key) and the apps it allowed. No consultation content. */
export async function loadUser(pool: DatabasePool, id: string): Promise<UserDetail> {
  requireUserId(id);
  const row = (await pool.query<SummaryRow>(`${SUMMARY_SQL} WHERE u.id=$1`, [id])).rows[0];
  if (!row) throw new NotFoundError('USER_NOT_FOUND', 'Account not found.');
  const keys = row.owner_id === null ? [] : (await pool.query<{ id: string; label: string | null; token_prefix: string | null; created_at: Date; expires_at: Date; last_used_at: Date | null }>(
    `SELECT id,label,token_prefix,created_at,expires_at,last_used_at FROM public_credentials
     WHERE owner_id=$1 AND revoked_at IS NULL AND expires_at>clock_timestamp() ORDER BY created_at DESC,id`, [row.owner_id])).rows;
  const apps = (await pool.query<{ consent_id: string; name: string | null; redirect_uris: unknown; scopes: unknown; created_at: Date }>(
    `SELECT c."id" AS consent_id,k."name" AS name,k."redirectUris" AS redirect_uris,c."scopes" AS scopes,c."createdAt" AS created_at
     FROM "oauthConsent" c JOIN "oauthClient" k ON k."clientId"=c."clientId" WHERE c."userId"=$1 ORDER BY c."createdAt" DESC,c."id"`, [id])).rows;
  return { ...summaryOf(row),
    keys: keys.map(key => ({ id: key.id, label: key.label, prefix: key.token_prefix, createdAt: key.created_at, expiresAt: key.expires_at, lastUsedAt: key.last_used_at })),
    connectedApps: apps.map(app => ({ consentId: app.consent_id, name: app.name || hostOf(app.redirect_uris), connectedAt: app.created_at,
      scopes: Array.isArray(app.scopes) ? (app.scopes as unknown[]).filter((scope): scope is string => typeof scope === 'string') : [] })),
    audit: await auditOf(pool, 'user', id) };
}

/** An application that registered without a name is identified by the host it returns to, as on the person's own page. */
function hostOf(redirectUris: unknown): string {
  const first: unknown = Array.isArray(redirectUris) ? redirectUris[0] : undefined;
  try { return new URL(String(first)).host; } catch { return ''; }
}

/**
 * Deactivates an account on the administrator's decision: the same effects as the person's own page (keys, consents, tokens and
 * sessions revoked, the MCP owner stops authenticating), asking for a justification instead of the e-mail. Investigations are
 * kept. An administrator's account is protected: its role is removed by the command line first, so no one locks the portal out.
 */
export async function deactivateUserAsAdmin(pool: DatabasePool, actor: string, userId: string, reason: unknown): Promise<void> {
  const why = justification(reason);
  requireUserId(userId);
  await withTransaction(pool, async client => {
    const target = (await client.query<{ role: string; owner_id: string | null }>(`SELECT u.role,o.id AS owner_id FROM "user" u
      LEFT JOIN public_owners o ON o.user_id=u.id WHERE u.id=$1`, [userId])).rows[0];
    if (!target) throw new NotFoundError('USER_NOT_FOUND', 'Account not found.');
    if (target.role === 'admin') throw new AppError('ADMIN_ACCOUNT_PROTECTED', 'An administrator account cannot be deactivated here. Remove the role from the command line first.', 403);
    if (target.owner_id === null) throw new NotFoundError('OWNER_NOT_FOUND', 'This account has no MCP owner to deactivate.');
    await revokeAccountAccess(client, userId, target.owner_id);
    await recordAudit(client, { actor, action: 'user_deactivated', targetType: 'user', targetId: userId, justification: why });
  });
}

/** Revokes one key of the account. A key of another account is indistinguishable from a missing one. */
export async function revokeKeyAsAdmin(pool: DatabasePool, actor: string, userId: string, keyId: string, reason: unknown): Promise<void> {
  const why = justification(reason);
  requireUserId(userId);
  if (!UUID.test(keyId)) throw new NotFoundError('API_KEY_NOT_FOUND', 'Key not found.');
  await withTransaction(pool, async client => {
    const revoked = await client.query(`UPDATE public_credentials c SET revoked_at=clock_timestamp() FROM public_owners o
      WHERE c.id=$1 AND c.owner_id=o.id AND o.user_id=$2 AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp() RETURNING c.id`, [keyId, userId]);
    if (revoked.rowCount !== 1) throw new NotFoundError('API_KEY_NOT_FOUND', 'Key not found.');
    await recordAudit(client, { actor, action: 'credential_revoked', targetType: 'credential', targetId: keyId, justification: why, metadata: { userId } });
  });
}

/** Revokes one connected app of the account (consent and tokens). The access token already issued ends within 15 minutes. */
export async function revokeAppAsAdmin(pool: DatabasePool, actor: string, userId: string, consentId: string, reason: unknown): Promise<void> {
  const why = justification(reason);
  requireUserId(userId);
  if (!CONSENT_ID.test(consentId)) throw new NotFoundError('APP_NOT_FOUND', 'Application not found.');
  await withTransaction(pool, async client => {
    const clientId = await revokeConsent(client, userId, consentId, { lockRow: false });
    await recordAudit(client, { actor, action: 'app_revoked', targetType: 'app', targetId: consentId, justification: why, metadata: { userId, clientId } });
  });
}
