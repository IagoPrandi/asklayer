import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { InputError } from '../domain/errors.js';

export const JUSTIFICATION_MIN = 10;
export const JUSTIFICATION_MAX = 1000;

export type AuditAction = 'expert_approved' | 'expert_information_requested' | 'expert_suspended' | 'expert_reactivated'
  | 'user_deactivated' | 'credential_revoked' | 'app_revoked' | 'accepting_work_paused' | 'accepting_work_resumed';
export type AuditTarget = 'expert' | 'user' | 'credential' | 'app' | 'whatsapp_account';

/** 10 to 1,000 characters after trimming, no control characters except line breaks; anything else is refused, never altered. */
export function justification(value: unknown): string {
  const text = typeof value === 'string' ? value.replace(/\r\n/g, '\n').trim() : '';
  if ([...text].length < JUSTIFICATION_MIN || [...text].length > JUSTIFICATION_MAX || /(?!\n)\p{Cc}/u.test(text))
    throw new InputError('JUSTIFICATION_REQUIRED', `Write a justification of ${JUSTIFICATION_MIN} to ${JUSTIFICATION_MAX} characters.`);
  return text;
}

export type AuditEntry = {
  actor: string; action: AuditAction; targetType: AuditTarget; targetId: string; justification: string;
  /** Small facts only (a status change, a client id). Never an e-mail, a destination, a key or a message text. */
  metadata?: Record<string, string | number | boolean | null>;
};

/** The single writer of the audit. Runs in the transaction of the action it records, so the action and its trace commit together. */
export async function recordAudit(client: DatabaseClient, entry: AuditEntry): Promise<void> {
  await client.query(`INSERT INTO admin_audit_events(actor_user_id,action,target_type,target_id,justification,metadata)
    VALUES($1,$2,$3,$4,$5,$6::jsonb)`, [entry.actor, entry.action, entry.targetType, entry.targetId, entry.justification, JSON.stringify(entry.metadata ?? {})]);
}

export type AuditRow = { id: string; actor: string; action: AuditAction; targetType: AuditTarget; targetId: string; justification: string;
  metadata: Record<string, unknown>; createdAt: Date };
export const AUDIT_PAGE_SIZE = 25;

/** Newest first, one page at a time. The actor is shown by the account e-mail. */
export async function listAudit(pool: DatabasePool, page: number): Promise<{ items: AuditRow[]; page: number; hasNext: boolean }> {
  const { rows } = await pool.query<{ id: string; actor: string; action: AuditAction; target_type: AuditTarget; target_id: string;
    justification: string; metadata: Record<string, unknown>; created_at: Date }>(`SELECT a.id,u.email AS actor,a.action,a.target_type,a.target_id,
    a.justification,a.metadata,a.created_at FROM admin_audit_events a JOIN "user" u ON u.id=a.actor_user_id
    ORDER BY a.created_at DESC,a.id LIMIT $1 OFFSET $2`, [AUDIT_PAGE_SIZE + 1, (page - 1) * AUDIT_PAGE_SIZE]);
  return { page, hasNext: rows.length > AUDIT_PAGE_SIZE, items: rows.slice(0, AUDIT_PAGE_SIZE).map(row => ({ id: row.id, actor: row.actor, action: row.action,
    targetType: row.target_type, targetId: row.target_id, justification: row.justification, metadata: row.metadata, createdAt: row.created_at })) };
}

/** The audit of one target (an expert, an account), newest first. */
export async function auditOf(pool: DatabasePool, targetType: AuditTarget, targetId: string): Promise<AuditRow[]> {
  const { rows } = await pool.query<{ id: string; actor: string; action: AuditAction; target_type: AuditTarget; target_id: string;
    justification: string; metadata: Record<string, unknown>; created_at: Date }>(`SELECT a.id,u.email AS actor,a.action,a.target_type,a.target_id,
    a.justification,a.metadata,a.created_at FROM admin_audit_events a JOIN "user" u ON u.id=a.actor_user_id
    WHERE a.target_type=$1 AND a.target_id=$2 ORDER BY a.created_at DESC,a.id LIMIT 20`, [targetType, targetId]);
  return rows.map(row => ({ id: row.id, actor: row.actor, action: row.action, targetType: row.target_type, targetId: row.target_id,
    justification: row.justification, metadata: row.metadata, createdAt: row.created_at }));
}
