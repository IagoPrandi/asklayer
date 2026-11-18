import { withTransaction, type DatabaseClient, type DatabasePool } from '../db/pool.js';
import { validateAccount, type BaileysAccount } from './baileys/identity.js';

/** Private operator surface. Returns counts/codes, never destinations, content or keys. */
export class WhatsAppOperations {
  constructor(private readonly pool: DatabasePool, private readonly account: BaileysAccount) { validateAccount(account); }
  async status() {
    const row = (await this.pool.query<{ accepting_work:boolean; open_calls:number; active_invitations:number; pending_input:number;
      pending_output:number; uncertain_output:number; financial_rounds:number; blocked_notices:number }>(`SELECT
      COALESCE((SELECT accepting_work FROM whatsapp_operations WHERE business_account_id=$1),true) accepting_work,
      (SELECT count(*)::int FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id WHERE i.business_account_id=$1 AND c.status IN ('open','awaiting_deposit')) open_calls,
      (SELECT count(*)::int FROM whatsapp_invitations v JOIN expert_channel_identities i ON i.id=v.identity_id WHERE i.business_account_id=$1 AND v.state IN ('pending','accepted')) active_invitations,
      (SELECT count(*)::int FROM channel_inbox_events WHERE business_account_id=$1 AND state IN ('pending','needs_reconciliation')) pending_input,
      (SELECT count(*)::int FROM channel_outbox o JOIN expert_channel_identities i ON i.id=o.identity_id WHERE i.business_account_id=$1 AND o.state='pending') +
        (SELECT count(*)::int FROM whatsapp_control_notices WHERE business_account_id=$1 AND state='pending') pending_output,
      (SELECT count(*)::int FROM channel_outbox o JOIN expert_channel_identities i ON i.id=o.identity_id WHERE i.business_account_id=$1 AND o.state IN ('sending','delivery_unknown')) +
        (SELECT count(*)::int FROM whatsapp_control_notices WHERE business_account_id=$1 AND state IN ('sending','delivery_unknown')) uncertain_output,
      (SELECT count(*)::int FROM call_escrows e JOIN calls c ON c.id=e.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id
        WHERE i.business_account_id=$1 AND (e.status NOT IN ('settled','refunded','unfunded_expired') OR EXISTS(SELECT 1 FROM budget_rounds b WHERE b.escrow_id=e.id AND b.state IN ('reserved','needs_review')))) financial_rounds,
      (SELECT count(*)::int FROM whatsapp_consultation_outputs w JOIN calls c ON c.id=w.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id
        WHERE i.business_account_id=$1 AND w.blocked_reason IS NOT NULL) blocked_notices`,[this.account.namespace])).rows[0]!;
    const noticeBlocks=(await this.pool.query<{reason:string;count:number}>(`SELECT w.blocked_reason reason,count(*)::int count FROM whatsapp_consultation_outputs w
      JOIN calls c ON c.id=w.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      WHERE i.business_account_id=$1 AND w.blocked_reason IS NOT NULL GROUP BY w.blocked_reason ORDER BY w.blocked_reason`,[this.account.namespace])).rows;
    return {...row,noticeBlocks,safeToStop:!row.accepting_work && [row.open_calls,row.active_invitations,row.pending_input,row.pending_output,row.uncertain_output,row.financial_rounds,row.blocked_notices].every(n=>n===0)};
  }
  /** `within` runs in the same transaction as the change (the admin portal records its audit event there, so either both happen or neither). */
  async admission(accepting: boolean, within?: (client: DatabaseClient) => Promise<void>) {
    await withTransaction(this.pool,async client=>{
      // Same expert locks as invitation creation; a pause serializes with admitted work.
      await client.query(`SELECT e.id FROM experts e JOIN expert_channel_identities i ON i.expert_id=e.id
        WHERE i.business_account_id=$1 ORDER BY e.id FOR UPDATE OF e`,[this.account.namespace]);
      await client.query(`INSERT INTO whatsapp_operations(business_account_id,accepting_work) VALUES($1,$2)
        ON CONFLICT(business_account_id) DO UPDATE SET accepting_work=$2,changed_at=clock_timestamp()`,[this.account.namespace,accepting]);
      await within?.(client);
    });
    return this.status();
  }
  /** Explicit retention of processed, unreferenced ingress only; preserve uncertain provenance and financial evidence. */
  async prune(before: Date) {
    if (!Number.isFinite(before.getTime()) || before.getTime()>Date.now()-24*60*60*1000) throw new Error('BAILEYS_RETENTION_CUTOFF_INVALID');
    const result = await this.pool.query(`UPDATE channel_inbox_events e SET content=NULL,link_code_hash=NULL
      WHERE business_account_id=$1 AND processed_at<$2 AND state IN ('processed','unsupported')
      AND answer_message_id IS NULL AND reply_outbox_id IS NULL AND (content IS NOT NULL OR link_code_hash IS NOT NULL)
      AND NOT EXISTS(SELECT 1 FROM whatsapp_workflow_sessions s WHERE s.business_account_id=e.business_account_id AND s.external_user_id=e.external_user_id)
      AND NOT EXISTS(SELECT 1 FROM whatsapp_control_notices n WHERE n.input_event_id=e.id AND n.state IN ('pending','sending','delivery_unknown'))`,[this.account.namespace,before]);
    return {pruned:result.rowCount ?? 0};
  }
}
