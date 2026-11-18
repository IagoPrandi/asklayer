import type { DatabasePool } from '../db/pool.js';
import { InputError, ServiceUnavailableError } from '../domain/errors.js';
import type { BaileysAccount } from '../whatsapp/baileys/identity.js';
import { WhatsAppOperations } from '../whatsapp/operations.js';
import { justification, recordAudit } from './audit.js';

export type OperationsView = Awaited<ReturnType<WhatsAppOperations['status']>> & {
  namespace: string;
  /** When the last inbound WhatsApp event reached the database. Only a fact about the database, never a statement about the worker's health. */
  lastInboundAt: Date | null;
  changedAt: Date | null;
  specialists: Record<'pending_review' | 'approved' | 'needs_information' | 'suspended', number>;
};

/** The one WhatsApp account the database pins (the same binding the worker and the API use); anything else is an explicit error. */
async function pinnedAccount(pool: DatabasePool): Promise<BaileysAccount> {
  const { rows } = await pool.query<{ namespace: string; account_jid: string }>('SELECT namespace,account_jid FROM baileys_accounts ORDER BY namespace LIMIT 2');
  if (rows.length === 0) throw new ServiceUnavailableError('WHATSAPP_ACCOUNT_UNBOUND', 'No WhatsApp account is bound in the database.');
  if (rows.length > 1) throw new ServiceUnavailableError('WHATSAPP_ACCOUNT_AMBIGUOUS', 'More than one WhatsApp account is bound in the database.');
  return { namespace: rows[0]!.namespace, accountJid: rows[0]!.account_jid };
}

/** The counts of `WhatsAppOperations.status()` plus the last inbound activity and the specialists by review status. No destination, no text. */
export async function loadOperations(pool: DatabasePool): Promise<OperationsView> {
  const account = await pinnedAccount(pool);
  const status = await new WhatsAppOperations(pool, account).status();
  const facts = (await pool.query<{ last_inbound: Date | null; changed_at: Date | null }>(`SELECT
    (SELECT max(received_at) FROM channel_inbox_events WHERE business_account_id=$1) AS last_inbound,
    (SELECT changed_at FROM whatsapp_operations WHERE business_account_id=$1) AS changed_at`, [account.namespace])).rows[0]!;
  const counts = (await pool.query<{ review_status: keyof OperationsView['specialists']; n: string }>(
    'SELECT review_status,count(*) AS n FROM experts GROUP BY review_status')).rows;
  const specialists = { pending_review: 0, approved: 0, needs_information: 0, suspended: 0 };
  for (const row of counts) specialists[row.review_status] = Number(row.n);
  return { ...status, namespace: account.namespace, lastInboundAt: facts.last_inbound, changedAt: facts.changed_at, specialists };
}

/**
 * Pauses or resumes the intake of new work for the WhatsApp account, with the audit event in the same transaction. The
 * justification is validated before anything is read or written.
 */
export async function setAcceptingWork(pool: DatabasePool, actor: string, accepting: unknown, reason: unknown): Promise<OperationsView> {
  if (typeof accepting !== 'boolean') throw new InputError('ACCEPTING_REQUIRED', 'Say whether the intake is open.');
  const why = justification(reason);
  const account = await pinnedAccount(pool);
  await new WhatsAppOperations(pool, account).admission(accepting, client => recordAudit(client, { actor,
    action: accepting ? 'accepting_work_resumed' : 'accepting_work_paused', targetType: 'whatsapp_account', targetId: account.namespace,
    justification: why, metadata: { accepting } }));
  return loadOperations(pool);
}
