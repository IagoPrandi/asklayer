import type { InteractionLanguage } from '../channels/interaction-language.js';
import { ExpertSessionService, startResponseWindow } from '../consultations/expert-session.js';
import { withTransaction, type DatabaseClient, type DatabasePool } from '../db/pool.js';
import { channelTextEnvelope, type ChannelOutboxQueue, type OutboxTerms } from '../channels/outbox.js';
import { AppError, ConflictError, ServiceUnavailableError } from '../domain/errors.js';
import { digest, freeQuestionEnvelope, paidQuestionEnvelope, type PrivacyService } from '../interactions/privacy.js';
import type { PaymentService, RoundRow } from '../payments/service.js';
import type { BaileysAccount } from './baileys/identity.js';
import type { WhatsAppInvitationService } from './invitations.js';
import type { InboxRow } from './inbox.js';
import { queueControlNotice } from './control-notices.js';
import { saveInspection } from '../interactions/service.js';
import { WHATSAPP_CONSENT_VERSION } from './participation.js';
import { authorizeOfferFeedback, isOfferFeedback, queueAcceptedFeedback } from './feedback-offers.js';

export async function isWhatsAppCall(client: Pick<DatabaseClient,'query'>,callId: string) {
  return !!(await client.query(`SELECT 1 FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id
    WHERE c.id=$1 AND i.channel='whatsapp'`,[callId])).rowCount;
}
/** Persist intent independently of session availability so finance never needs Telegram fallback. */
export async function queueConsultationNotice(client: DatabaseClient,callId: string,key: string,content: string,feedbackId?: string,sharedText=content) {
  const source=`whatsapp-notice:${key}`;
  const row=(await client.query<{identity:string}>('SELECT channel_identity_id identity FROM calls WHERE id=$1',[callId])).rows[0];
  if (!row) throw new Error('BAILEYS_CALL_UNAVAILABLE');
  await client.query(`INSERT INTO whatsapp_consultation_outputs(source_key,call_id,content_digest,feedback_id,content,shared_text,blocked_reason)
    VALUES($1,$2,$3,$4,$5,$6,'AWAITING_DISPATCH') ON CONFLICT DO NOTHING`,[source,callId,digest(content),feedbackId ?? null,content,sharedText]);
  const saved=(await client.query<{content_digest:string}>('SELECT content_digest FROM whatsapp_consultation_outputs WHERE source_key=$1',[source])).rows[0]!;
  if (saved.content_digest !== digest(content)) throw new ConflictError('WHATSAPP_OUTPUT_INVALID','Notice intent already has different terms');
  return {...row,source};
}

/** Shared domain boundary for API requests and the authenticated session worker. */
export class WhatsAppConsultationService {
  constructor(private readonly pool: DatabasePool, readonly account: BaileysAccount, readonly invitations: WhatsAppInvitationService,
    private readonly outbox: () => ChannelOutboxQueue, private readonly privacy: PrivacyService, private readonly payments?: PaymentService) {}

  private get sessions() { return new ExpertSessionService(this.pool,undefined,this.payments); }
  async tick() { await this.sessions.tick(this.account.namespace); }

  get paidEnabled() { return !!this.payments; }
  async isCall(client: Pick<DatabaseClient, 'query'>, callId: string) {
    return !!(await client.query(`SELECT 1 FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      WHERE c.id=$1 AND i.channel='whatsapp' AND i.business_account_id=$2`, [callId,this.account.namespace])).rowCount;
  }
  async ready(client: DatabaseClient, identityId: string, admission = true) {
    const row = await client.query(`SELECT 1 FROM expert_channel_identities i WHERE i.id=$1 AND i.active
      AND i.channel='whatsapp' AND i.business_account_id=$2 AND i.consent_version=$3 AND i.invitation_consent_at IS NOT NULL
      AND (NOT $4::boolean OR NOT EXISTS(SELECT 1 FROM whatsapp_operations p WHERE p.business_account_id=i.business_account_id AND NOT p.accepting_work))`,
    [identityId,this.account.namespace,WHATSAPP_CONSENT_VERSION,admission]);
    if (!row.rowCount) throw new ConflictError('WHATSAPP_PARTICIPATION_REQUIRED','WhatsApp participation is paused or requires renewed consent');
  }
  async inspectPaidQuote(client: DatabaseClient,round: RoundRow, admission = true) {
    if (!this.payments) throw new ServiceUnavailableError('WHATSAPP_PAID_NOT_ENABLED','Paid WhatsApp capability is disabled');
    const row=(await client.query<{identity:string;business_account_id:string;external_user_id:string;content:string;approved:string|null;interaction_language:InteractionLanguage}>(`SELECT c.channel_identity_id identity,i.business_account_id,i.external_user_id,m.content,p.content_digest approved,c.interaction_language
      FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id JOIN messages m ON m.call_id=c.id
      JOIN privacy_inspections p ON p.id=$3 AND p.message_id=m.id
      WHERE c.id=$1 AND m.id=$2`,[round.call_id,round.question_message_id,round.privacy_inspection_id])).rows[0];
    if (!row || row.approved !== digest(row.content)) throw new ConflictError('PRIVACY_CONTENT_CHANGED','The paid question changed after quotation');
    await this.ready(client,row.identity,admission);
    for (const attempt of new Set([1,round.max_dispatch_attempts])) {
      const content=paidQuestionEnvelope(row.content,{...this.payments.config,fundAmount:BigInt(round.fund_amount),maxDispatchAttempts:round.max_dispatch_attempts},attempt,row.interaction_language);
      const envelope=channelTextEnvelope({identityId:row.identity,sourceKey:`whatsapp-paid:${round.id}:${attempt}`,purpose:'question',content},
        {channel:'whatsapp',businessAccountId:row.business_account_id,externalUserId:row.external_user_id});
      const approval=await this.privacy.approveEnvelope(envelope,row.content);
      await saveInspection(client,approval,'whatsapp_paid_quote',undefined,round.question_message_id,row.content);
    }
  }
  async enqueueQuestion(client: DatabaseClient, callId: string, messageId: string, round?: RoundRow) {
    const row = (await client.query<{ identity: string; content: string; approved: string | null; interaction_language:InteractionLanguage }>(`SELECT c.channel_identity_id identity,m.content,c.interaction_language,
      (SELECT p.content_digest FROM privacy_inspections p WHERE p.message_id=m.id AND p.purpose IN ('question','followup') ORDER BY p.created_at LIMIT 1) approved
      FROM calls c JOIN messages m ON m.call_id=c.id WHERE c.id=$1 AND m.id=$2 AND m.author='user'`,[callId,messageId])).rows[0];
    if (!row || row.approved !== digest(row.content)) throw new ConflictError('PRIVACY_CONTENT_CHANGED','The question changed after inspection');
    await this.ready(client,row.identity,!round);
    const attempt = round ? round.dispatch_attempt+1 : undefined;
    const key = round ? `whatsapp-paid:${round.id}:${attempt}` : `whatsapp-question:${messageId}`;
    const content = round ? paidQuestionEnvelope(row.content,{...this.payments!.config,fundAmount:BigInt(round.fund_amount),maxDispatchAttempts:round.max_dispatch_attempts},attempt!,row.interaction_language) : freeQuestionEnvelope(row.content,row.interaction_language);
    await client.query(`INSERT INTO whatsapp_consultation_outputs(source_key,call_id,message_id,escrow_id,attempt,content_digest)
      VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`,[key,callId,messageId,round?.id ?? null,attempt ?? null,digest(content)]);
    await this.outbox().enqueueText({ identityId:row.identity,sourceKey:key,operationKey:key,purpose:'question',content },client);
  }
  async enqueueNotice(client: DatabaseClient, callId: string, key: string, content: string, feedbackId?: string, sharedText = content) {
    const row=await queueConsultationNotice(client,callId,key,content,feedbackId,sharedText);
    const source=row.source;
    try { await this.ready(client,row.identity,false); }
    catch (error) {
      if (!(error instanceof AppError)) throw error;
      await client.query('UPDATE whatsapp_consultation_outputs SET blocked_reason=$2 WHERE source_key=$1',[source,error.code]);
      return {outboxId:undefined};
    }
    try {
      const result = await this.outbox().enqueueText({identityId:row.identity,sourceKey:source,operationKey:source,purpose:'notice',content},client);
      await client.query('UPDATE whatsapp_consultation_outputs SET blocked_reason=NULL WHERE source_key=$1',[source]);
      return result;
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await client.query('UPDATE whatsapp_consultation_outputs SET blocked_reason=$2 WHERE source_key=$1',[source,error.code]);
      return {outboxId:undefined};
    }
  }
  async flushNotices() {
    await queueAcceptedFeedback(this.pool, this.account.namespace, this.privacy, async (client, candidate, content, deliveryId) => {
      const key = candidate.source_key.slice('whatsapp-notice:'.length);
      await queueConsultationNotice(client, candidate.call_id, key, content, deliveryId, content);
      await this.outbox().enqueueText({ identityId: candidate.identity_id, sourceKey: candidate.source_key,
        operationKey: candidate.source_key, purpose: 'notice', content }, client);
      await client.query('UPDATE whatsapp_consultation_outputs SET blocked_reason=NULL WHERE source_key=$1', [candidate.source_key]);
    });
    const rows = (await this.pool.query<{call_id:string;source_key:string;content:string;feedback_id:string|null;shared_text:string}>(`SELECT w.* FROM whatsapp_consultation_outputs w
      JOIN calls c ON c.id=w.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      WHERE i.business_account_id=$1 AND w.message_id IS NULL AND w.content IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM channel_outbox o WHERE o.source_key=w.source_key)
      AND (w.source_key NOT LIKE 'whatsapp-notice:session-reminder:%' OR c.status='open'
        AND w.source_key LIKE 'whatsapp-notice:session-reminder:'||c.pending_message_id::text||':%'
        AND EXISTS(SELECT 1 FROM consultation_response_windows rw WHERE rw.question_id=c.pending_message_id AND rw.deadline_at>clock_timestamp())
        AND NOT EXISTS(SELECT 1 FROM messages a WHERE a.reply_to_message_id=c.pending_message_id AND a.author='expert'))
      ORDER BY w.source_key LIMIT 20`,[this.account.namespace])).rows;
    for (const row of rows) {
      await withTransaction(this.pool,client=>this.enqueueNotice(client,row.call_id,row.source_key.slice('whatsapp-notice:'.length),row.content,row.feedback_id ?? undefined,row.shared_text));
    }
  }
  async processStatus(client: DatabaseClient,event: InboxRow) {
    // Delivery/read receipts prove transport delivery only, not human acknowledgement.
    if (!['delivered','read'].includes(event.provider_status ?? '')) return;
    await client.query(`UPDATE feedback_deliveries d SET state='delivered',delivered_at=COALESCE(delivered_at,$4)
      FROM whatsapp_consultation_outputs w JOIN channel_outbox o ON o.source_key=w.source_key
      JOIN expert_channel_identities i ON i.id=o.identity_id
      WHERE d.id=w.feedback_id AND i.business_account_id=$1 AND i.external_user_id=$2 AND o.external_message_id=$3`,
    [event.business_account_id,event.external_user_id,event.external_message_id,event.received_at]);
  }
  async authorize(client: DatabaseClient, source: string, terms?: OutboxTerms) {
    const row = (await client.query<{ call_id: string; identity: string; message_id: string | null; escrow_id: string | null;
      attempt: number | null; content_digest: string; shared_text:string; feedback_id: string | null; status: string; pending_message_id: string | null; interaction_language:InteractionLanguage }>(
      `SELECT o.*,c.channel_identity_id identity,c.status,c.pending_message_id,c.interaction_language FROM whatsapp_consultation_outputs o JOIN calls c ON c.id=o.call_id WHERE o.source_key=$1`,[source])).rows[0];
    if (!row || !terms || row.identity !== terms.identityId || row.content_digest !== digest(terms.content)
      || terms.purpose !== (row.message_id ? 'question':'notice') || !await this.isCall(client,row.call_id))
      throw new ConflictError('WHATSAPP_OUTPUT_INVALID','The output does not match its fixed consultation');
    await this.ready(client,row.identity,false);
    if (row.message_id) {
      const question = (await client.query<{ content: string; approved: string | null }>(`SELECT m.content,
        (SELECT p.content_digest FROM privacy_inspections p WHERE p.message_id=m.id AND p.purpose IN ('question','followup') ORDER BY p.created_at LIMIT 1) approved
        FROM messages m WHERE m.id=$1 AND m.call_id=$2 AND m.author='user'`,[row.message_id,row.call_id])).rows[0];
      if (!question || question.approved !== digest(question.content) || row.pending_message_id !== row.message_id || !['open','awaiting_deposit'].includes(row.status))
        throw new ConflictError('WHATSAPP_QUESTION_CLOSED','The question is no longer pending or its inspected content changed');
      if (row.escrow_id) {
        if (!this.payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED','Paid WhatsApp dispatch requires the configured payment service');
        const round = (await client.query<RoundRow>('SELECT * FROM call_escrows WHERE id=$1',[row.escrow_id])).rows[0];
        // Enqueue runs inside verified deposit processing; claim runs after its commit.
        if (!round || (terms.phase === 'dispatch' ? round.status !== 'funded' || row.attempt !== round.dispatch_attempt : !['awaiting_deposit','funded'].includes(round.status)) || row.attempt! < round.dispatch_attempt
          || row.attempt! > round.dispatch_attempt+1 || round.deadline_at.getTime() < Date.now()+this.payments.config.responseTimeoutMs
          || terms.content !== paidQuestionEnvelope(question.content,{...this.payments.config,fundAmount:BigInt(round.fund_amount),maxDispatchAttempts:round.max_dispatch_attempts},row.attempt!,row.interaction_language))
          throw new ConflictError('WHATSAPP_PAID_DISPATCH_INVALID','The paid dispatch is unavailable or outside its original deadline');
      } else if (terms.content !== freeQuestionEnvelope(question.content,row.interaction_language)) throw new ConflictError('WHATSAPP_OUTPUT_INVALID','Question envelope changed');
      return {sharedText:question.content};
    }
    if (source.startsWith('whatsapp-notice:session-reminder:')) {
      const pending=await client.query(`SELECT 1 FROM calls c JOIN consultation_response_windows w ON w.question_id=c.pending_message_id
        WHERE c.id=$1 AND c.status='open' AND w.deadline_at>clock_timestamp()
        AND NOT EXISTS(SELECT 1 FROM messages a WHERE a.reply_to_message_id=w.question_id AND a.author='expert')`,[row.call_id]);
      if (!pending.rowCount) throw new ConflictError('SESSION_REMINDER_CLOSED','This question no longer needs a reminder');
    }
    if (row.feedback_id) {
      if (isOfferFeedback(source)) return authorizeOfferFeedback(client, source, terms.content);
      const feedback = (await client.query<{ content: string }>('SELECT content FROM feedback_deliveries WHERE id=$1 AND state=\'pending\'',[row.feedback_id])).rows[0];
      if (!feedback || feedback.content !== terms.content) throw new ConflictError('WHATSAPP_FEEDBACK_CHANGED','Shared feedback terms changed');
    }
    return {sharedText:row.shared_text};
  }
  async lockOutput(client: DatabaseClient,source: string) {
    const row = (await client.query<{call_id:string;escrow_id:string|null}>('SELECT call_id,escrow_id FROM whatsapp_consultation_outputs WHERE source_key=$1',[source])).rows[0];
    if (!row) return;
    await this.payments?.lockBudgetForCall(client,row.call_id);
    await client.query('SELECT id FROM calls WHERE id=$1 FOR UPDATE',[row.call_id]);
    if (row.escrow_id) await client.query('SELECT id FROM call_escrows WHERE id=$1 FOR UPDATE',[row.escrow_id]);
  }
  /** Clock starts at the durable send claim, before network I/O. Never reset on receipt/recovery. */
  async claimed(client: DatabaseClient, source: string) {
    await client.query(`UPDATE feedback_deliveries d SET claimed_at=COALESCE(d.claimed_at,o.claimed_at),attempt_count=attempt_count+1
      FROM whatsapp_consultation_outputs w JOIN channel_outbox o ON o.source_key=w.source_key
      WHERE w.source_key=$1 AND d.id=w.feedback_id`,[source]);
    const paid = (await client.query('SELECT 1 FROM whatsapp_consultation_outputs WHERE source_key=$1 AND escrow_id IS NOT NULL',[source])).rowCount;
    if (paid) {
      if (!this.payments) throw new ConflictError('WHATSAPP_PAID_DISPATCH_INVALID','Paid dispatch requires the configured payment capability');
      const updated = await client.query(`UPDATE call_escrows e SET dispatched_at=COALESCE(e.dispatched_at,o.claimed_at),
        response_deadline_at=o.claimed_at+($2::double precision*interval '1 millisecond'),updated_at=clock_timestamp()
        FROM whatsapp_consultation_outputs w JOIN channel_outbox o ON o.source_key=w.source_key
        WHERE w.source_key=$1 AND e.id=w.escrow_id AND e.status='funded' AND e.dispatch_attempt=w.attempt AND e.response_deadline_at IS NULL
        AND o.claimed_at+($2::double precision*interval '1 millisecond')<=e.deadline_at`,
      [source,this.payments.config.responseTimeoutMs]);
      if (!updated.rowCount) throw new ConflictError('WHATSAPP_PAID_DISPATCH_INVALID','The original response window is no longer available');
    }
    const question=(await client.query<{message_id:string}>('SELECT message_id FROM whatsapp_consultation_outputs WHERE source_key=$1 AND message_id IS NOT NULL',[source])).rows[0];
    if (question) await startResponseWindow(client,question.message_id,this.payments?.config.responseTimeoutMs);
  }
  async delivery(callId: string, messageId?: string): Promise<'pending'|'delivered'|'delivery_unknown'> {
    const row = (await this.pool.query<{ state: string; provider_status: string | null }>(`SELECT o.state,o.provider_status FROM channel_outbox o
      JOIN whatsapp_consultation_outputs w ON w.source_key=o.source_key JOIN calls c ON c.id=w.call_id
      WHERE w.call_id=$1 AND w.message_id=COALESCE($2::uuid,c.original_message_id) ORDER BY o.created_at DESC LIMIT 1`,[callId,messageId ?? null])).rows[0];
    // Transport acceptance alone does not prove delivery.
    return row?.provider_status === 'delivered' || row?.provider_status === 'read' ? 'delivered'
      : row?.state === 'delivery_unknown' || row?.state === 'failed' || row?.state === 'cancelled' ? 'delivery_unknown':'pending';
  }
  async processReply(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    if (event.reply_to_external_id && (event.reply_author_jid !== this.account.accountJid || event.reply_chat_jid !== event.external_user_id)) return false;
    const row = (await client.query<{ outbox_id: string; call_id: string; message_id: string; status: string; pending_message_id: string | null; escrow_id: string | null }>(
      `SELECT o.id outbox_id,w.call_id,w.message_id,w.escrow_id,c.status,c.pending_message_id FROM channel_outbox o
      JOIN whatsapp_consultation_outputs w ON w.source_key=o.source_key JOIN calls c ON c.id=w.call_id
      JOIN expert_channel_identities i ON i.id=c.channel_identity_id AND i.id=o.identity_id AND i.expert_id=c.expert_id
      WHERE i.active AND i.business_account_id=$1 AND i.external_user_id=$2 AND o.external_message_id=$3
      AND o.purpose='question' AND date_trunc('milliseconds',o.claimed_at)<=$4 AND o.state IN ('sending','accepted','delivery_unknown') FOR UPDATE OF c`,
    [event.business_account_id,event.external_user_id,event.reply_to_external_id,event.received_at])).rows[0];
    if (!row && event.reply_to_external_id) {
      const feedback = (await client.query<{id:string;outbox_id:string}>(`SELECT d.id,o.id outbox_id FROM feedback_deliveries d
        JOIN whatsapp_consultation_outputs w ON w.feedback_id=d.id JOIN channel_outbox o ON o.source_key=w.source_key
        JOIN calls c ON c.id=w.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id AND i.id=o.identity_id
        WHERE i.active AND i.business_account_id=$1 AND i.external_user_id=$2 AND o.external_message_id=$3
        AND o.state IN ('sending','accepted','delivery_unknown')`,[event.business_account_id,event.external_user_id,event.reply_to_external_id])).rows[0];
      if (!feedback) return false;
      if (event.content?.trim().toUpperCase() === 'RECEIVED' || event.content?.trim() === `/feedback_received ${feedback.id}`) {
        await client.query('INSERT INTO whatsapp_feedback_receipts(event_id,delivery_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[event.id,feedback.id]);
        await client.query("UPDATE feedback_deliveries SET state='delivered',delivered_at=COALESCE(delivered_at,$2) WHERE id=$1",[feedback.id,event.received_at]);
      }
      // Accept historical acknowledgements silently; feedback never asks for a reply.
      return true;
    }
    const identity=(await client.query<{id:string}>(`SELECT id FROM expert_channel_identities WHERE active AND channel='whatsapp'
      AND business_account_id=$1 AND external_user_id=$2`,[event.business_account_id,event.external_user_id])).rows[0];
    if (!identity) return false;
    if (row) await client.query('UPDATE channel_inbox_events SET reply_outbox_id=$2 WHERE id=$1',[event.id,row.outbox_id]);
    const result=await this.sessions.handle(client,{identityId:identity.id,content:event.content ?? '',receivedAt:event.received_at,
      ...(row ? {questionId:row.message_id}:{}),notice:content=>queueControlNotice(client,event,content),
      reviewClaimed:async key=>!!(await client.query(`SELECT 1 FROM whatsapp_control_notices WHERE id=$1 AND business_account_id=$2
        AND external_user_id=$3 AND state IN ('sending','accepted','delivery_unknown') AND date_trunc('milliseconds',claimed_at)<=$4`,
      [key,event.business_account_id,event.external_user_id,event.received_at])).rowCount,
    });
    if (result.accepted) await client.query('UPDATE channel_inbox_events SET answer_message_id=$2 WHERE id=$1',[event.id,result.accepted]);
    return result.handled;
  }
}
