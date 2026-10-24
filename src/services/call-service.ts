import { isWhatsAppCall, queueConsultationNotice, type WhatsAppConsultationService } from '../whatsapp/consultations.js';
import { readPaymentSummary } from '../payments/service.js';
import { telegramCallDestination } from '../channels/legacy-telegram.js';
import { isAddress } from '@solana/kit';
import { TelegramNoticeService } from '../telegram/notices.js';
import type { PaymentService, PaymentSummary, RoundRow } from '../payments/service.js';
import { randomUUID, createHash } from 'node:crypto';
import type { ConsultationOptions } from '../consultations/schema.js';
import { consultationContext } from '../consultations/service.js';
import type { QueryResultRow } from 'pg';
import { ConflictError, InputError, NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import type { CallAnswer, CallStatus, CallSummary } from '../domain/types.js';
import { readPublicExpert, type IdentityClock } from '../preferences/public-expert.js';
import { resolveBilling, type EffectiveBilling } from '../preferences/domain.js';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ExpertMessenger } from '../telegram/client.js';
import { PrivacyService, questionEnvelope, renderQuestion, digest,freeQuestionEnvelope,paidQuestionEnvelope,PRIVACY_POLICY_VERSION,PRIVACY_WARNING } from '../interactions/privacy.js';
import type { QuestionInput } from '../interactions/schema.js';
import { authorizeCall, authorizeInvestigation } from '../interactions/access.js';
import { saveInspection } from '../interactions/service.js';
import { matchesProfessionalFilters, type ExpertFilters } from '../interactions/schema.js';

interface ExpertRow extends QueryResultRow {
  id: string;
  wallet_address: string | null;
  charges: boolean;
  preferred_channel: string;
  channel_ready: boolean;
}

interface CallRow extends QueryResultRow {
  id: string;
  status: CallStatus;
  original_question: string;
  topic: string;
  created_at: Date;
  expert_id: string;
  original_message_id: string;
  pending_message_id: string | null;
}

interface MessageRow extends QueryResultRow {
  version: number;
  payment_round: number | null;
  id: string;
  author: 'expert';
  content: string;
  created_at: Date;
  reply_to_message_id: string | null;
  reply_to_content: string | null;
  replies_to_original_question: boolean | null;
}

interface CreateCallInput {
  investigationId?: string;
  accessToken?: string;
  sessionId?: string;
  requestId?: string;
  buyerWallet?: string;
  expertId?: string;
  question: QuestionInput;
  topic: string;
}

interface TelegramReplyInput {
  receivedAt?: Date;
  updateId: number;
  telegramUserId: string;
  replyToMessageId: number;
  content: string;
}

interface StandaloneTelegramTextInput {
  updateId: number;
  telegramUserId: string;
}

const STANDALONE_MESSAGE_GUIDANCE =
  'To submit your answer, use Reply on the specific question from this bot. Standalone messages are not recorded. Use /settings to view your preferences.';

export type TelegramReplyOutcome =
  | 'accepted'
  | 'guidance_sent'
  | 'wallet_updated'
  | 'wallet_invalid'
  | 'ignored_duplicate'
  | 'ignored_unknown_sender'
  | 'ignored_unknown_reply'
  | 'ignored_closed_call'
  | 'ignored_payment_round'
  | 'ignored_unsupported_update';

export class CallService {
  async getConsultationContext(wallet?: string,filters:ExpertFilters={}) {
    const context = await consultationContext(this.pool, this.payments?.consultations, wallet, this.clock,this.whatsapp?.()?.account.namespace);
    context.privacy={policyVersion:PRIVACY_POLICY_VERSION,contextualInspectionConfigured:this.privacyService.configured,warning:PRIVACY_WARNING,documentsEnabled:false};
    context.experts = context.experts.filter(expert=>matchesProfessionalFilters(expert.professional,filters));
    const rent = await this.payments?.depositRent();
    if (rent) Object.assign(context.solCosts, rent);
    return context;
  }
  private readonly notices: TelegramNoticeService;
  constructor(
    private readonly pool: DatabasePool,
    private readonly messenger: ExpertMessenger,
    private readonly payments?: PaymentService,
    /** Test clock for identity reads; production uses the database clock. */
    private readonly clock?: IdentityClock,
    private readonly privacy?: PrivacyService,
    private readonly whatsapp?: () => WhatsAppConsultationService | undefined,
  ) {
    this.notices = new TelegramNoticeService(pool, messenger);
  }
  private get privacyService() { return this.privacy ?? this.payments?.privacyService ?? new PrivacyService(); }

  async createCall(input: CreateCallInput, allowPaid = true): Promise<CallSummary> {
    const question = renderQuestion(input.question);
    const topic = requireText(input.topic, 'topic');
    const approval = await this.privacyService.approve(`${questionEnvelope(question)}\nRouting topic\n${topic}`);
    const callId = randomUUID();
    const originalMessageId = randomUUID();

    const result: CallSummary = await withTransaction(this.pool, async (client) => {
      await this.lockExistingBudget(client, input.buyerWallet);
      const operation = await this.prepareInvestigationRound(client,input.investigationId,input.accessToken,input.requestId,['initial',question,topic,input.expertId ?? null]);
      if (operation) {
        const call = (await client.query<CallRow>('SELECT * FROM calls WHERE id=$1',[operation.call_id])).rows[0]!;
        const payment = await this.paymentForMessage(client,call.id,operation.message_id);
        return { callId:call.id,status:call.status,billing:payment ? 'paid' as const : 'free' as const,expert:await readPublicExpert(client,call.expert_id,call.id,this.clock),...(payment ? {payment} : {}) };
      }
      const replay = await this.findPaidReplay(client, input.buyerWallet, input, ['initial', question, topic, input.expertId ?? null]);
      if (replay) return { callId: replay.call_id, status: replay.call_status, billing: 'paid', expert: await readPublicExpert(client, replay.expert_id, replay.call_id, this.clock),
        payment: (await readPaymentSummary(client, replay.call_id, this.payments!.consultations, replay.escrow_id))! };
      const expert = input.expertId
        ? await this.lockExpertById(client, input.expertId)
        : await this.lockAvailableExpertByTopic(client, topic);
      const matches = await client.query('SELECT 1 FROM experts WHERE id=$1 AND lower(specialty)=lower($2)',[expert.id,topic]);
      if (!matches.rowCount) throw new InputError('EXPERT_TOPIC_MISMATCH','The selected expert does not match the requested specialty');
      const billing = this.billingFor(expert);
      if (expert.preferred_channel === 'whatsapp' && billing.mode === 'paid' && !this.whatsapp?.()?.paidEnabled)
        throw new ServiceUnavailableError('WHATSAPP_PAID_NOT_ENABLED','Paid WhatsApp capability must be explicitly enabled');
      await this.inspectQuotedTransport(question,billing.mode);
      this.requirePaidAccess(billing, allowPaid);
      if (billing.mode === 'paid')
        await this.preparePaidRequest(client, input.buyerWallet, input, ['initial', question, topic, input.expertId ?? null]);

      const whatsapp = expert.preferred_channel === 'whatsapp' ? this.whatsapp?.() : undefined;
      const accepted = whatsapp ? await whatsapp.invitations.consume(client,input.investigationId,expert.id,question,billing.mode) : undefined;
      let result;
      try {
        result = await client.query<{ id: string; status: CallStatus }>(
          `
            INSERT INTO calls (
              id, expert_id, original_question, topic, original_message_id, pending_message_id, status, investigation_id, channel_identity_id, whatsapp_invitation_id
            )
            VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9)
            RETURNING id, status
          `,
          [callId, expert.id, question, topic, originalMessageId, billing.mode === 'paid' ? 'awaiting_deposit' : 'open',input.investigationId ?? null,accepted?.identityId ?? null,accepted?.invitationId ?? null],
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(
            'EXPERT_HAS_OPEN_CALL',
            'The selected expert already has an open call',
          );
        }
        throw error;
      }

      const call = result.rows[0];
      if (!call) throw new Error('The database did not return the created call');
      if (input.investigationId) await client.query('UPDATE calls SET investigation_id=$2 WHERE id=$1',[call.id,input.investigationId]);

      await client.query(
        `
          INSERT INTO messages (id, call_id, author, content)
          VALUES ($1, $2, 'user', $3)
        `,
        [originalMessageId, call.id, question],
      );
      await saveInspection(client,approval,'question',input.investigationId,originalMessageId,question);
      await this.recordInvestigationOperation(client,input.investigationId,input.requestId,['initial',question,topic,input.expertId ?? null],call.id,originalMessageId);

      if (billing.mode === 'paid') {
        const payment = await this.payments!.reserve(client, {
          privacyInspectionId:approval.id,
          callId: call.id, questionMessageId: originalMessageId, expertWallet: expert.wallet_address,
          ...(input.buyerWallet ? { buyerWallet: input.buyerWallet } : {}),
          ...this.paidTerms(input, ['initial', question, topic, input.expertId ?? null]),
        });
        return { callId: call.id, status: call.status, billing: 'paid', expert: await readPublicExpert(client, expert.id, call.id, this.clock), payment };
      }

      if (whatsapp) await whatsapp.enqueueQuestion(client,call.id,originalMessageId);
      else await client.query('INSERT INTO free_question_deliveries(message_id) VALUES($1)',[originalMessageId]);

      return { callId: call.id, status: call.status, billing: 'free', expert: await readPublicExpert(client, expert.id, call.id, this.clock) };
    });
    if (result.billing === 'free') result.deliveryStatus = await this.dispatchFreeQuestion(result.callId);
    return result;
  }

  async getCall(callId: string, accessToken?: string): Promise<CallAnswer> {
    return withTransaction(this.pool, async (client) => {
      await authorizeCall(client,callId,accessToken);
      await this.payments?.lockBudgetForCall(client, callId);
      const callResult = await client.query<CallRow>(
        `
          SELECT c.id, c.status, c.original_question, c.topic, c.created_at,
                 c.original_message_id, c.expert_id
          FROM calls c
          WHERE c.id = $1
          FOR SHARE
        `,
        [callId],
      );
      const call = callResult.rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');

      const messagesResult = await client.query<MessageRow>(
        `
          SELECT answer.id, answer.author, answer.content, answer.created_at,answer.version,
                 paid.round AS payment_round,
                 answer.reply_to_message_id,
                 prompt.content AS reply_to_content,
                 (prompt.id = $2) AS replies_to_original_question
          FROM messages answer
          LEFT JOIN messages prompt
            ON prompt.id = answer.reply_to_message_id
           AND prompt.call_id = answer.call_id
          LEFT JOIN call_escrows paid
            ON paid.question_message_id = answer.reply_to_message_id
           AND paid.call_id = answer.call_id
          WHERE answer.call_id = $1
            AND answer.author = 'expert'
            AND answer.delivered_to_agent = false
            AND answer.release_status IN ('not_required', 'released')
          ORDER BY answer.created_at, answer.id
          FOR UPDATE OF answer
        `,
        [callId, call.original_message_id],
      );

      const messageIds = messagesResult.rows.map(({ id }) => id);
      if (messageIds.length > 0) {
        await client.query(
          'UPDATE messages SET delivered_to_agent = true WHERE id = ANY($1::uuid[])',
          [messageIds],
        );
      }

      const payment = await this.currentPayment(client, callId);
      return {
        billing: payment ? 'paid' : 'free',
        ...(payment ? { payment } : {}),
        callId: call.id,
        status: call.status,
        originalQuestion: call.original_question,
        topic: call.topic,
        createdAt: call.created_at.toISOString(),
        expert: await readPublicExpert(client, call.expert_id, call.id, this.clock),
        messages: messagesResult.rows.map((message) => ({
          billing: message.payment_round === null ? 'free' as const : 'paid' as const,
          ...(message.payment_round === null ? {} : { round: message.payment_round }),
          id: message.id,
          version:message.version,
          author: message.author,
          content: message.content,
          createdAt: message.created_at.toISOString(),
          replyTo:
            message.reply_to_message_id && message.reply_to_content !== null
              ? {
                  messageId: message.reply_to_message_id,
                  content: message.reply_to_content,
                  kind: message.replies_to_original_question
                    ? ('initial_question' as const)
                    : ('follow_up' as const),
                }
              : null,
        })),
      };
    });
  }

  async stopResponses(callId: string, accessToken?: string): Promise<CallSummary> {
    const result = await withTransaction(this.pool, async client => {
      await authorizeCall(client,callId,accessToken);
      if (this.payments) await this.payments.lockBudgetForCall(client, callId);
      const call = (await client.query<CallRow>('SELECT * FROM calls WHERE id=$1 FOR UPDATE', [callId])).rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
      const round = (await client.query<RoundRow>(`SELECT * FROM call_escrows WHERE call_id=$1
        AND question_message_id = COALESCE($2::uuid, (SELECT id FROM messages WHERE call_id=$1 AND author='user' ORDER BY created_at DESC,id DESC LIMIT 1))
        FOR UPDATE`, [callId, call.pending_message_id])).rows[0];
      if (round) {
        if (!this.payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Stopping paid responses requires payments to be enabled');
        await this.payments.stopResponses(client, round);
      } else if (call.status !== 'closed') {
        await client.query("UPDATE calls SET status='closed', pending_message_id=NULL WHERE id=$1", [callId]);
        const content = `Call ${callId}\nThe buyer ended the response period. Answers are no longer accepted for this call.`;
        await client.query(`UPDATE channel_outbox o SET state='cancelled',failure_code='CALL_STOPPED' FROM whatsapp_consultation_outputs w
          WHERE o.source_key=w.source_key AND w.call_id=$1 AND o.state='pending' AND o.purpose='question'`,[callId]);
        if (await isWhatsAppCall(client,callId)) await queueConsultationNotice(client,callId,`call:${callId}:stopped`,content,undefined,'');
        else await this.notices.enqueue(client,{key:`call:${callId}:stopped`,callId,userId:await telegramCallDestination(client,callId),content});
      }
      const status = (await client.query<{ status: CallStatus }>('SELECT status FROM calls WHERE id=$1', [callId])).rows[0]!.status;
      const payment = await this.currentPayment(client, callId);
      return { callId, status, billing: payment ? 'paid' as const : 'free' as const, expert: await readPublicExpert(client, call.expert_id, callId, this.clock), ...(payment ? { payment } : {}) };
    });
    await this.notices.flush();
    return result;
  }

  async addUserMessage(
    callId: string,
    rawContent: QuestionInput,
    buyerWallet?: string,
    options: ConsultationOptions = {},
    allowPaid = true,
  ): Promise<{ messageId: string; status: CallStatus; billing: 'free' | 'paid'; payment?: PaymentSummary; deliveryStatus?: 'pending' | 'delivered' | 'delivery_unknown' }> {
    const content = renderQuestion(rawContent);
    const approval = await this.privacyService.approve(questionEnvelope(content));

    const result: { messageId: string; status: CallStatus; billing: 'free' | 'paid'; payment?: PaymentSummary; deliveryStatus?: 'pending' | 'delivered' | 'delivery_unknown' } = await withTransaction(this.pool, async (client) => {
      const investigationId = await authorizeCall(client,callId,options.accessToken);
      if(investigationId) options={...options,investigationId};
      // Account locks precede call, expert and round locks, including mixed calls.
      const owner = (await client.query<{ buyer_wallet: string }>('SELECT buyer_wallet FROM call_escrows WHERE call_id=$1 ORDER BY round LIMIT 1', [callId])).rows[0];
      await this.lockExistingBudget(client, owner?.buyer_wallet ?? buyerWallet);
      if (options.investigationId && options.investigationId !== investigationId) throw new InputError('INVESTIGATION_MISMATCH','Follow-up must use its original investigation');
      const operation = await this.prepareInvestigationRound(client,investigationId ?? undefined,options.accessToken,options.requestId,['followup',callId,content]);
      if (operation) {
        const call = (await client.query<CallRow>('SELECT * FROM calls WHERE id=$1',[operation.call_id])).rows[0]!;
        const payment = await this.paymentForMessage(client,call.id,operation.message_id);
        return { messageId:operation.message_id,status:call.status,billing:payment ? 'paid' as const : 'free' as const,...(payment ? {payment} : {}) };
      }
      const replay = await this.findPaidReplay(client, buyerWallet, options, ['followup', callId, content]);
      if (replay) return { messageId: replay.question_message_id, status: replay.call_status, billing: 'paid',
        payment: (await readPaymentSummary(client, replay.call_id, this.payments!.consultations, replay.escrow_id))! };
      const callResult = await client.query<{
        status: CallStatus;
        expert_id: string;
        charges_override: boolean | null;
      }>(
        `
          SELECT c.status, c.expert_id, c.charges_override
          FROM calls c
          WHERE c.id = $1
          FOR UPDATE OF c
        `,
        [callId],
      );
      const call = callResult.rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
      if (!this.payments && (await client.query(
        "SELECT id FROM call_escrows WHERE call_id=$1 AND status NOT IN ('settled','refunded','unfunded_expired')", [callId],
      )).rowCount)
        throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Existing paid work must be reconciled before a follow-up');
      if (call.status === 'closed') {
        throw new ConflictError('CALL_CLOSED', 'Messages cannot be added to a closed call');
      }
      if (call.status === 'open' || call.status === 'awaiting_deposit') {
        throw new ConflictError(
          'CALL_AWAITING_ANSWER',
          'A follow-up cannot be sent while the expert still has a pending question',
        );
      }
      // Preferences and quote commit under the same expert lock.
      const expert = await this.lockExpertById(client, call.expert_id, callId);
      const billing = this.billingFor(expert, call);
      if (billing.mode === 'paid' && this.whatsapp?.() && await this.whatsapp()!.isCall(client,callId) && !this.whatsapp()!.paidEnabled)
        throw new ServiceUnavailableError('WHATSAPP_PAID_NOT_ENABLED','Paid WhatsApp capability must be explicitly enabled');
      await this.inspectQuotedTransport(content,billing.mode);
      this.requirePaidAccess(billing, allowPaid);
      const paidRound = (await client.query<RoundRow>(
        'SELECT * FROM call_escrows WHERE call_id=$1 ORDER BY round DESC LIMIT 1 FOR UPDATE', [callId],
      )).rows[0];
      if (paidRound && !['settled', 'refunded', 'unfunded_expired'].includes(paidRound.status))
        throw new ConflictError('CALL_AWAITING_ANSWER', 'The previous payment round is still active');
      if (billing.mode === 'paid') {
        if (!buyerWallet || !isAddress(buyerWallet))
          throw new InputError('BUYER_WALLET_INVALID', 'A valid buyer wallet is required');
        if (owner && buyerWallet !== owner.buyer_wallet)
          throw new ConflictError('BUYER_WALLET_MISMATCH', 'Paid follow-ups must use the original buyer wallet');
        await this.preparePaidRequest(client, buyerWallet, options, ['followup', callId, content]);
      }

      const competingCall = await client.query<{ id: string }>(
        `
          SELECT id
          FROM calls
          WHERE expert_id = $1 AND status IN ('open', 'awaiting_deposit') AND id <> $2
          LIMIT 1
        `,
        [call.expert_id, callId],
      );
      if (competingCall.rowCount !== 0) {
        throw new ConflictError(
          'EXPERT_HAS_OPEN_CALL',
          'The expert is currently handling another open call',
        );
      }

      const messageId = randomUUID();
      const messageResult = await client.query<{ id: string }>(
        `
          INSERT INTO messages (id, call_id, author, content)
          VALUES ($1, $2, 'user', $3)
          RETURNING id
        `,
        [messageId, callId, content],
      );
      const message = messageResult.rows[0];
      if (!message) throw new Error('The database did not return the created message');
      await saveInspection(client,approval,'followup',investigationId ?? undefined,message.id,content);
      await this.recordInvestigationOperation(client,investigationId ?? undefined,options.requestId,['followup',callId,content],callId,message.id);

      await client.query(
        'UPDATE calls SET status = $3, pending_message_id = $2 WHERE id = $1',
        [callId, message.id, billing.mode === 'paid' ? 'awaiting_deposit' : 'open'],
      );

      if (billing.mode === 'paid') {
        const payment = await this.payments!.reserve(client, {
          privacyInspectionId:approval.id,
          callId, round: (paidRound?.round ?? 0) + 1, questionMessageId: message.id,
          buyerWallet: buyerWallet!, expertWallet: expert.wallet_address,
          ...this.paidTerms(options, ['followup', callId, content]),
        });
        return { messageId: message.id, status: 'awaiting_deposit', billing: 'paid', payment };
      }

      if (this.whatsapp?.() && await this.whatsapp()!.isCall(client,callId)) await this.whatsapp()!.enqueueQuestion(client,callId,message.id);
      else await client.query('INSERT INTO free_question_deliveries(message_id) VALUES($1)',[message.id]);

      return { messageId: message.id, status: 'open', billing: 'free' };
    });
    if (result.billing === 'free') result.deliveryStatus = await this.dispatchFreeQuestion(callId,result.messageId);
    return result;
  }

  private async dispatchFreeQuestion(callId: string, messageId?: string): Promise<'pending' | 'delivered' | 'delivery_unknown'> {
    if (this.whatsapp?.() && await this.whatsapp()!.isCall(this.pool,callId)) return this.whatsapp()!.delivery(callId,messageId);
    // Privacy reinspection precedes a durable claim and the actual external send.
    const item = (await this.pool.query<{ message_id:string;state:'pending'|'delivered'|'delivery_unknown';content:string;expert_id:string;call_status:string;content_digest:string|null }>(`SELECT d.message_id,d.state,m.content,c.expert_id,c.status call_status,
      (SELECT p.content_digest FROM privacy_inspections p WHERE p.message_id=m.id AND p.purpose IN ('question','followup') ORDER BY p.created_at LIMIT 1) content_digest FROM free_question_deliveries d
      JOIN messages m ON m.id=d.message_id JOIN calls c ON c.id=m.call_id
      WHERE c.id=$1 AND m.id=COALESCE($2::uuid,c.original_message_id)`,[callId,messageId ?? null])).rows[0];
    if (!item) throw new ServiceUnavailableError('DELIVERY_STATE_UNAVAILABLE','The question delivery record is unavailable; reconcile this call before retrying');
    if (item.state !== 'pending') return item.state;
    const destination = await telegramCallDestination(this.pool, callId);
    if(item.call_status==='closed')throw new ConflictError('CALL_CLOSED','The call was stopped before dispatch');
    if(item.content_digest!==digest(item.content))throw new InputError('PRIVACY_CONTENT_CHANGED','Question content changed after inspection; reconcile the saved request instead of sending altered terms');
    const envelope = formatTelegramQuestion(item.content);
    const approval = await this.privacyService.approve(envelope);
    const claimed = await withTransaction(this.pool,async client=>{
      const claim = await client.query(`UPDATE free_question_deliveries SET state='delivery_unknown',claimed_at=clock_timestamp()
        WHERE message_id=$1 AND state='pending' RETURNING message_id`,[item.message_id]);
      if (claim.rowCount) await saveInspection(client,approval,'free_dispatch',undefined,item.message_id);
      return !!claim.rowCount;
    });
    if (!claimed) return (await this.pool.query<{state:'delivered'|'delivery_unknown'}>('SELECT state FROM free_question_deliveries WHERE message_id=$1',[item.message_id])).rows[0]!.state;
    let telegramId:number;
    try { telegramId = await this.messenger.sendMessage(destination,envelope); }
    catch { return 'delivery_unknown'; }
    await withTransaction(this.pool,async client=>{
      await this.recordOutgoingTelegramMessage(client,telegramId,callId,item.expert_id,item.message_id);
      await client.query("UPDATE free_question_deliveries SET state='delivered',telegram_message_id=$2,delivered_at=clock_timestamp() WHERE message_id=$1",[item.message_id,telegramId]);
    });
    return 'delivered';
  }
  private async inspectQuotedTransport(content:string,mode:'free'|'paid') {
    if(mode==='free') {await this.privacyService.approve(freeQuestionEnvelope(content));return;}
    const config=this.payments!.config;
    await this.privacyService.approveEnvelope(paidQuestionEnvelope(content,config,1),content);
    if(config.maxDispatchAttempts>1) await this.privacyService.approveEnvelope(paidQuestionEnvelope(content,config,config.maxDispatchAttempts),content);
  }

  async recordTelegramReply(input: TelegramReplyInput): Promise<TelegramReplyOutcome> {
    const receivedAt = input.receivedAt ?? new Date();
    let acceptedRound: RoundRow | undefined;
    const outcome: TelegramReplyOutcome = await withTransaction(this.pool, async (client) => {
      const updateResult = await client.query(
        `
          INSERT INTO telegram_updates (telegram_update_id)
          VALUES ($1)
          ON CONFLICT DO NOTHING
          RETURNING telegram_update_id
        `,
        [input.updateId],
      );
      if (updateResult.rowCount === 0) return 'ignored_duplicate';

      const mappingResult = await client.query<{
        call_id: string;
        status: CallStatus;
        source_message_id: string;
        pending_message_id: string | null;
      }>(
        `
          SELECT tm.call_id, tm.source_message_id, c.status, c.pending_message_id
          FROM channel_message_mappings tm
          JOIN expert_channel_identities i ON i.id=tm.identity_id AND i.expert_id=tm.expert_id
          JOIN calls c ON c.id=tm.call_id AND c.channel_identity_id=i.id
          WHERE i.channel='telegram' AND i.business_account_id='legacy' AND i.external_user_id=$1 AND i.active
            AND tm.external_message_id=$2::text
          FOR UPDATE OF c
        `,
        [input.telegramUserId, input.replyToMessageId],
      );
      const mapping = mappingResult.rows[0];
      if (!mapping) return 'ignored_unknown_reply';
      const roundResult = await client.query<RoundRow>('SELECT * FROM call_escrows WHERE call_id=$1 AND question_message_id=$2 FOR UPDATE', [mapping.call_id, mapping.source_message_id]);
      const round = roundResult.rows[0];
      if (round && !this.payments) {
        await this.queuePaymentReplyGuidance(client, input, round,
          'Paid answers are unavailable while payments are disabled. Your reply was not recorded.');
        return 'ignored_payment_round';
      }
      if (round && !await this.payments!.acceptReply(client, round, mapping.source_message_id, receivedAt)) {
        await this.queuePaymentReplyGuidance(client, input, round,
          'This payment round is no longer accepting answers. Your reply was not recorded. Use Reply on a new question when it arrives.');
        return 'ignored_payment_round';
      }
      if (mapping.status === 'closed') return 'ignored_closed_call';

      await client.query(
        `
          INSERT INTO messages (call_id, author, content, reply_to_message_id, release_status)
          VALUES ($1, 'expert', $2, $3, $4)
        `,
        [mapping.call_id, input.content, mapping.source_message_id, round ? 'held' : 'not_required'],
      );
      if (!round && mapping.pending_message_id === mapping.source_message_id) {
        await client.query(
          "UPDATE calls SET status = 'answered', pending_message_id = NULL WHERE id = $1",
          [mapping.call_id],
        );
      }
      acceptedRound = round;
      return 'accepted';
    });
    if (acceptedRound)
      this.payments!.recordAnswerReceived(acceptedRound.call_id, acceptedRound.escrow_address, receivedAt);
    if (outcome === 'ignored_payment_round' || outcome === 'ignored_duplicate')
      await this.notices.flush();
    return outcome;
  }

  private async prepareInvestigationRound(client: DatabaseClient, id: string | undefined, token: string | undefined, requestId: string | undefined, terms: unknown[]) {
    if (!id) return undefined;
    const row = await authorizeInvestigation(client,id,token,true);
    if (!requestId) throw new InputError('REQUEST_ID_REQUIRED','Investigation rounds require a stable request ID');
    const replay = (await client.query<{ call_id:string; message_id:string; fingerprint:string }>('SELECT call_id,message_id,fingerprint FROM investigation_operations WHERE investigation_id=$1 AND request_id=$2',[id,requestId])).rows[0];
    if (replay) {
      if (replay.fingerprint !== digest(JSON.stringify(terms))) throw new ConflictError('IDEMPOTENCY_CONFLICT','The round request ID has different terms');
      return replay;
    }
    if (row.state !== 'active') throw new ConflictError('INVESTIGATION_NOT_ACTIVE','Activate or resume the investigation before asking another question');
    if (row.wait_until <= (this.clock?.() ?? new Date())) throw new ConflictError('INVESTIGATION_WAIT_EXPIRED','The investigation waiting allowance has ended');
    const count = (await client.query<{ count:number }>(`SELECT count(*)::integer count FROM messages m JOIN calls c ON c.id=m.call_id WHERE c.investigation_id=$1 AND m.author='user'`,[id])).rows[0]!.count;
    if (count >= row.max_rounds) throw new ConflictError('INVESTIGATION_ROUND_LIMIT','The investigation round limit has been reached');
    return undefined;
  }
  private async recordInvestigationOperation(client: DatabaseClient,id: string | undefined,requestId: string | undefined,terms: unknown[],callId:string,messageId:string) {
    if (id) await client.query('INSERT INTO investigation_operations(investigation_id,request_id,fingerprint,call_id,message_id) VALUES($1,$2,$3,$4,$5)',[id,requestId,digest(JSON.stringify(terms)),callId,messageId]);
  }
  private paidTerms(options: ConsultationOptions, terms: unknown[]) {
    return { ...(options.sessionId ? { sessionId: options.sessionId } : {}), ...(options.requestId ? { requestId: options.requestId } : {}),
      fingerprint: createHash('sha256').update(JSON.stringify([options.sessionId ?? null, ...terms,...(options.investigationId ? [options.investigationId] : [])])).digest('hex') };
  }

  private async preparePaidRequest(client: DatabaseClient, wallet: string | undefined, options: ConsultationOptions, terms: unknown[]) {
    if (!this.payments) return undefined;
    if (!wallet || !isAddress(wallet)) throw new InputError('BUYER_WALLET_INVALID', 'A valid buyer wallet is required');
    await this.payments.consultations.lockAccount(client, wallet);
    if (!options.requestId) throw new InputError('REQUEST_ID_REQUIRED', 'Paid rounds require a stable request ID');
    const existing = await this.findPaidReplay(client, wallet, options, terms);
    if (!existing) await this.payments.consultations.authorizeRound(client, wallet, options.sessionId);
    return existing;
  }

  private async findPaidReplay(client: DatabaseClient, wallet: string | undefined, options: ConsultationOptions, terms: unknown[]) {
    if (!this.payments || !options.requestId) return undefined;
    const existing = (await client.query<{ escrow_id: string; fingerprint: string; buyer_wallet: string; call_id: string; question_message_id: string; call_status: CallStatus; expert_id: string }>(
      `SELECT b.escrow_id,b.fingerprint,e.buyer_wallet,e.call_id,e.question_message_id,c.status call_status,c.expert_id
       FROM budget_rounds b JOIN call_escrows e ON e.id=b.escrow_id JOIN calls c ON c.id=e.call_id
       WHERE b.scope=$1 AND b.request_id=$2`, [this.payments.config.budgetScope, options.requestId])).rows[0];
    if(existing)await authorizeCall(client,existing.call_id,options.accessToken);
    if (existing && (existing.buyer_wallet !== wallet || existing.fingerprint !== this.paidTerms(options, terms).fingerprint))
      throw new ConflictError('IDEMPOTENCY_CONFLICT', 'The request ID was already used with different consultation terms');
    return existing;
  }

  /** Free requests do not initialize, synchronize or reserve any budget. */
  private async lockExistingBudget(client: DatabaseClient, wallet?: string) {
    if (this.payments && wallet && isAddress(wallet))
      await client.query('SELECT buyer_wallet FROM budget_accounts WHERE scope=$1 AND buyer_wallet=$2 FOR UPDATE', [this.payments.config.budgetScope, wallet]);
  }

  private billingFor(expert: ExpertRow, call?: { status: CallStatus; charges_override: boolean | null }): Exclude<EffectiveBilling, { mode: 'blocked' }> {
    const billing = resolveBilling(Boolean(this.payments), {
      charges: expert.charges, walletAddress: expert.wallet_address,
      identityDisclosure: 'hidden', identityWindowExpiresAt: null, contact: null,
    }, call ? { status: call.status, chargesOverride: call.charges_override, identityOverride: null } : null);
    if (billing.mode === 'blocked')
      throw new ConflictError(billing.code, 'The expert must register a wallet before a paid call');
    return billing;
  }

  private requirePaidAccess(billing: { mode: string }, allowPaid: boolean) {
    if (billing.mode === 'paid' && !allowPaid)
      throw new ServiceUnavailableError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid calls require the buyer signer through MCP stdio');
  }

  /** Receipt belongs to the latest question, never to an older paid round. */
  private async currentPayment(client: DatabaseClient, callId: string) {
    const escrow = (await client.query<{ id: string | null }>(`SELECT e.id FROM messages m
      LEFT JOIN call_escrows e ON e.question_message_id=m.id AND e.call_id=m.call_id
      WHERE m.call_id=$1 AND m.author='user' ORDER BY m.created_at DESC,m.id DESC LIMIT 1`, [callId])).rows[0];
    return escrow?.id ? readPaymentSummary(client, callId, this.payments?.consultations, escrow.id) : undefined;
  }
  private async paymentForMessage(client:DatabaseClient,callId:string,messageId:string) {
    const row=(await client.query<{id:string}>('SELECT id FROM call_escrows WHERE call_id=$1 AND question_message_id=$2',[callId,messageId])).rows[0];
    return row ? readPaymentSummary(client,callId,this.payments?.consultations,row.id) : undefined;
  }

  /** Identity comes only from the secret-authenticated Telegram webhook's sender. */
  async handleTelegramWallet(
    input: StandaloneTelegramTextInput & { content: string },
  ): Promise<TelegramReplyOutcome> {
    const outcome: TelegramReplyOutcome = await withTransaction(this.pool, async (client) => {
      const update = await client.query(
        'INSERT INTO telegram_updates(telegram_update_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING telegram_update_id',
        [input.updateId],
      );
      if (!update.rowCount) return 'ignored_duplicate';
      const expert = await client.query<{ id: string }>(
        'SELECT id FROM experts WHERE telegram_user_id = $1 FOR UPDATE',
        [input.telegramUserId],
      );
      if (!expert.rowCount) return 'ignored_unknown_sender';
      const parts = input.content.trim().split(/\s+/);
      const wallet = parts[1];
      const valid = parts.length === 2 && wallet !== undefined && isAddress(wallet);
      if (valid) {
        await client.query(
          'UPDATE experts SET wallet_address = $2, wallet_updated_at = now() WHERE id = $1',
          [expert.rows[0]!.id, wallet],
        );
      }
      await this.notices.enqueue(client, {
        key: `wallet:${input.updateId}`,
        updateId: input.updateId,
        userId: input.telegramUserId,
        content: valid
          ? `Wallet saved: ${wallet}\nThis address applies only to future payment quotes. Existing rounds keep their quoted wallet. Devnet test tokens only.`
          : 'Use /wallet <address> with one valid 32-byte Solana address in base58. Your wallet was not changed. Never send a private key or seed phrase.',
      });
      return valid ? 'wallet_updated' : 'wallet_invalid';
    });
    await this.notices.flush();
    return outcome;
  }

  private async queuePaymentReplyGuidance(
    client: DatabaseClient,
    input: TelegramReplyInput,
    round: RoundRow,
    content: string,
  ): Promise<void> {
    await this.notices.enqueue(client, {
      key: `reply:${input.updateId}`,
      updateId: input.updateId,
      userId: input.telegramUserId,
      content: `Call ${round.call_id}, round ${round.round}\n${content}`,
    });
  }

  async handleStandaloneTelegramText(
    input: StandaloneTelegramTextInput,
  ): Promise<TelegramReplyOutcome> {
    const outcome: TelegramReplyOutcome = await withTransaction(this.pool, async (client) => {
      const updateResult = await client.query(
        `
          INSERT INTO telegram_updates (telegram_update_id)
          VALUES ($1)
          ON CONFLICT DO NOTHING
          RETURNING telegram_update_id
        `,
        [input.updateId],
      );
      if (updateResult.rowCount === 0) return 'ignored_duplicate';

      const expertResult = await client.query(
        'SELECT 1 FROM experts WHERE telegram_user_id = $1',
        [input.telegramUserId],
      );
      if (expertResult.rowCount === 0) return 'ignored_unknown_sender';

      await this.notices.enqueue(client, { key: `guidance:${input.updateId}`, updateId: input.updateId,
        userId: input.telegramUserId, content: STANDALONE_MESSAGE_GUIDANCE });
      return 'guidance_sent';
    });
    await this.notices.flush();
    return outcome;
  }

  private async recordOutgoingTelegramMessage(
    client: DatabaseClient,
    telegramMessageId: number,
    callId: string,
    expertId: string,
    sourceMessageId: string,
  ): Promise<void> {
    await client.query(
      `
        INSERT INTO telegram_messages (
          telegram_message_id, call_id, expert_id, source_message_id
        )
        VALUES ($1, $2, $3, $4)
      `,
      [telegramMessageId, callId, expertId, sourceMessageId],
    );
  }

  private async lockExpertById(client: DatabaseClient, expertId: string, callId?: string): Promise<ExpertRow> {
    const result = await client.query<ExpertRow>(
      `SELECT e.id,e.wallet_address,e.charges,e.preferred_channel,
        EXISTS(SELECT 1 FROM expert_channel_identities i WHERE i.expert_id=e.id AND (i.channel='telegram' AND i.business_account_id='legacy' OR i.channel='whatsapp' AND i.business_account_id=$3 AND i.invitation_consent_at IS NOT NULL AND i.consent_version='whatsapp-participation-1') AND i.active
          AND ($2::uuid IS NULL OR i.id=(SELECT channel_identity_id FROM calls WHERE id=$2 AND expert_id=e.id))) channel_ready
        FROM experts e WHERE e.id=$1 FOR UPDATE`,
      [expertId, callId ?? null,this.whatsapp?.()?.account.namespace ?? null],
    );
    const expert = result.rows[0];
    if (!expert) throw new NotFoundError('EXPERT_NOT_FOUND', 'Expert not found');
    if (!expert.channel_ready || (!callId && expert.preferred_channel !== 'telegram' && !(expert.preferred_channel === 'whatsapp' && this.whatsapp?.())))
      throw new ServiceUnavailableError('EXPERT_CHANNEL_UNAVAILABLE', 'The selected expert channel is not available for consultations yet');
    if (callId && this.whatsapp?.() && await this.whatsapp()!.isCall(client,callId)) {
      const identity=(await client.query<{channel_identity_id:string}>('SELECT channel_identity_id FROM calls WHERE id=$1',[callId])).rows[0]!;
      await this.whatsapp()!.ready(client,identity.channel_identity_id);
    }
    return expert;
  }

  private async lockAvailableExpertByTopic(
    client: DatabaseClient,
    topic: string,
  ): Promise<ExpertRow> {
    const result = await client.query<ExpertRow>(
      `
        SELECT e.id, e.wallet_address, e.charges,e.preferred_channel,true channel_ready
        FROM experts e
        WHERE lower(e.specialty) = lower($1)
          AND e.preferred_channel='telegram'
          AND EXISTS(SELECT 1 FROM expert_channel_identities i WHERE i.expert_id=e.id AND i.channel='telegram' AND i.active)
          AND NOT EXISTS (
            SELECT 1 FROM calls c WHERE c.expert_id = e.id AND c.status IN ('open', 'awaiting_deposit')
          )
        ORDER BY e.id
        FOR UPDATE OF e
      `,
      [topic],
    );
    // The lock query may have waited for a concurrent creation. Refresh availability
    // under the acquired expert locks before selecting or checking homogeneity.
    const busy = new Set((await client.query<{ expert_id: string }>(
      "SELECT expert_id FROM calls WHERE expert_id=ANY($1::uuid[]) AND status IN ('open','awaiting_deposit')",
      [result.rows.map(expert => expert.id)],
    )).rows.map(call => call.expert_id));
    const available = result.rows.filter(expert => !busy.has(expert.id));
    const modes = new Set(available.map(expert => !this.payments || expert.charges === false ? 'free' : 'paid'));
    if (modes.size > 1)
      throw new ConflictError('EXPERT_SELECTION_REQUIRED', 'Available experts have different billing modes. Select an expertId explicitly.');
    const expert = available[0];
    if (expert) return expert;

    const matchingExpert = await client.query(
      'SELECT 1 FROM experts WHERE lower(specialty) = lower($1) LIMIT 1',
      [topic],
    );
    if (matchingExpert.rowCount === 0) {
      throw new NotFoundError('EXPERT_NOT_FOUND', 'No expert matches the requested topic');
    }
    const routable = await client.query(`SELECT 1 FROM experts e WHERE lower(e.specialty)=lower($1) AND e.preferred_channel='telegram'
      AND EXISTS(SELECT 1 FROM expert_channel_identities i WHERE i.expert_id=e.id AND i.channel='telegram' AND i.active) LIMIT 1`, [topic]);
    if (!routable.rowCount)
      throw new ServiceUnavailableError('EXPERT_CHANNEL_UNAVAILABLE', 'Matching experts do not have an available consultation channel yet');
    throw new ConflictError(
      'EXPERT_HAS_OPEN_CALL',
      'All experts matching the requested topic already have an open call',
    );
  }
}

function requireText(value: string, field: string): string {
  const normalized = value.trim();
  if (!normalized) throw new InputError('VALIDATION_ERROR', `${field} must not be blank`);
  return normalized;
}

function formatTelegramQuestion(content: string): string {
  return freeQuestionEnvelope(content);
}

function isUniqueViolation(error: unknown): error is { code: '23505' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
