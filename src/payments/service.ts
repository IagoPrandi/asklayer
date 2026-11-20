import type { InteractionLanguage } from '../channels/interaction-language.js';
import { ExpertSessionService, discardAnswerDraft, startResponseWindow } from '../consultations/expert-session.js';
import { isWhatsAppCall, queueConsultationNotice, type WhatsAppConsultationService } from '../whatsapp/consultations.js';
import { isAddress } from '@solana/kit';
import { telegramCallDestination } from '../channels/legacy-telegram.js';
import type { QueryResultRow } from 'pg';
import {
  AppError,
  ConflictError,
  InputError,
  NotFoundError,
  ServiceUnavailableError,
} from '../domain/errors.js';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ExpertMessenger } from '../telegram/client.js';
import { TelegramNoticeService } from '../telegram/notices.js';
import type { PaymentConfig } from './config.js';
import { ConsultationService } from '../consultations/service.js';
import type { SessionSummary } from '../consultations/schema.js';
import { depositIntentSchema } from '../consultations/schema.js';
import type { PaymentGateway, PaymentQuote } from './gateway.js';
import { PaymentGatewayError } from './solana-gateway.js';
import type { PaymentEvent, PaymentTelemetry } from './telemetry.js';
import { paymentErrorMessage } from '../solana/errors.js';
import { PrivacyService, paidQuestionEnvelope,digest } from '../interactions/privacy.js';
import { saveInspection } from '../interactions/service.js';

export type RoundStatus =
  | 'awaiting_deposit'
  | 'funded'
  | 'settling'
  | 'settled'
  | 'unfunded_expired'
  | 'refunding'
  | 'refunded'
  | 'settle_failed';
export interface RoundRow extends QueryResultRow {
  privacy_inspection_id:string|null;
  id: string;
  call_id: string;
  round: number;
  question_message_id: string;
  buyer_wallet: string;
  expert_wallet: string;
  escrow_address: string;
  fund_amount: string;
  fee_amount: string;
  deadline_at: Date;
  deposit_expires_at: Date;
  response_deadline_at: Date | null;
  dispatch_attempt: number;
  max_dispatch_attempts: number;
  status: RoundStatus;
  settle_attempts: number;
  next_attempt_at: Date | null;
  open_tx_signature: string | null;
  settle_tx_signature: string | null;
  last_error: string | null;
}
export interface PaymentSummary {
  privacyInspectionId?:string;
  sessionId?: string;
  sessionBudget?: SessionSummary;
  round: number;
  buyerWallet: string;
  expertWallet: string;
  status: RoundStatus;
  fundAmount: string;
  feeAmount: string;
  escrow: string;
  deadlineAt: string;
  depositExpiresAt: string;
  dispatchAttempt: number;
  maxDispatchAttempts: number;
  responseDeadlineAt: string | null;
  settleSignature: string | null;
  depositSignature: string | null;
  error?: { code: string; message: string };
}
export class PaymentService {
  private privacy = new PrivacyService();
  private whatsapp: (()=>WhatsAppConsultationService | undefined) | undefined;
  setWhatsApp(get: ()=>WhatsAppConsultationService | undefined) { this.whatsapp=get; }
  setPrivacyService(privacy: PrivacyService) { this.privacy = privacy; }
  get privacyService() { return this.privacy; }
  depositRent() { return this.gateway.depositRent?.(); }
  readonly consultations: ConsultationService;
  recordAnswerReceived(callId: string, escrow: string, receivedAt: Date): void {
    this.telemetry?.({ stage: 'answer_received', callId, escrow, occurredAt: receivedAt.toISOString() });
  }
  private readonly notices: TelegramNoticeService;
  constructor(
    private readonly pool: DatabasePool,
    private readonly messenger: ExpertMessenger,
    readonly config: PaymentConfig,
    private readonly gateway: PaymentGateway,
    private readonly now: () => Date = () => new Date(),
    private readonly telemetry?: PaymentTelemetry,
    private readonly journalPool: DatabasePool = pool,
  ) {
    this.notices = new TelegramNoticeService(pool, messenger);
    this.consultations = new ConsultationService(pool, config, now,
      (client, sessionId) => this.stopSessionResponses(client, sessionId));
  }

  async endSession(sessionId: string) {
    const session = await this.consultations.get(sessionId, true);
    await this.notices.flush();
    return session;
  }

  /** Account and call locks precede the round lock, as in deposit/worker operations. */
  private async stopSessionResponses(client: DatabaseClient, sessionId: string): Promise<void> {
    const calls = await client.query<{ id: string }>(`SELECT c.id FROM calls c
      WHERE EXISTS(SELECT 1 FROM call_escrows e JOIN budget_rounds b ON b.escrow_id=e.id
        WHERE e.call_id=c.id AND b.session_id=$1 AND e.question_message_id=COALESCE(c.pending_message_id,
          (SELECT id FROM messages WHERE call_id=c.id AND author='user' ORDER BY created_at DESC,id DESC LIMIT 1))) AND c.status<>'closed'
      ORDER BY c.id FOR UPDATE`, [sessionId]);
    for (const call of calls.rows) {
      await new ExpertSessionService(this.pool,this.messenger,this).close(client,call.id,'The requester ended this session. You can receive new consultation requests.');
    }
  }

  /** Keep commitments until chain proof; an already accepted answer still settles. */
  async stopResponses(client: DatabaseClient, round: RoundRow, notify = true): Promise<void> {
    if (!['awaiting_deposit', 'funded'].includes(round.status)) return;
    await this.transition(client, round, round.status === 'funded' ? 'refunding' : 'unfunded_expired');
    await client.query('UPDATE call_escrows SET last_error=$2 WHERE id=$1', [round.id, 'RESPONSE_PERIOD_STOPPED']);
    await this.restoreCall(client, round);
    if (notify && round.dispatch_attempt > 0) await this.queueRoundNotice(client, round, 'stopped',
      'The buyer ended the response period early. Answers and reminders are no longer accepted for this round. No expert payment was made; any deposit remains subject to refund reconciliation.');
  }

  async reserve(
    client: DatabaseClient,
    input: {
      privacyInspectionId:string;
      callId: string;
      round?: number;
      questionMessageId: string;
      buyerWallet?: string;
      expertWallet: string | null;
      sessionId?: string;
      requestId?: string;
      fingerprint?: string;
    },
  ): Promise<PaymentSummary> {
    const inspection=await client.query('SELECT id FROM privacy_inspections WHERE id=$1 AND message_id=$2',[input.privacyInspectionId,input.questionMessageId]);
    if(!inspection.rowCount)throw new InputError('PRIVACY_APPROVAL_REQUIRED','A paid quote requires an approved inspection for this question version');
    if (!input.buyerWallet || !isAddress(input.buyerWallet))
      throw new InputError(
        'BUYER_WALLET_INVALID',
        'A valid buyer wallet is required',
      );
    if (!input.expertWallet || !isAddress(input.expertWallet))
      throw new ConflictError(
        'EXPERT_WALLET_MISSING',
        'The expert must register a wallet before a paid call',
      );
    await this.consultations.authorizeRound(client, input.buyerWallet, input.sessionId);
    if (!input.requestId || !input.fingerprint)
      throw new InputError('REQUEST_ID_REQUIRED', 'Paid rounds require a stable request ID');
    const now = this.now();
    const expires = new Date(now.getTime() + this.config.depositWindowMs);
    const deadline = new Date(
      Math.ceil(
        (expires.getTime() +
          this.config.responseTimeoutMs * this.config.maxDispatchAttempts) /
          1000,
      ) * 1000,
    );
    const quote: PaymentQuote = {
      callId: input.callId,
      round: input.round ?? 1,
      buyerWallet: input.buyerWallet,
      expertWallet: input.expertWallet,
      fundAmount: this.config.fundAmount,
      feeAmount: this.config.feeAmount,
      deadline,
    };
    const address = await this.gateway.deriveEscrow(quote);
    if (!isAddress(address))
      throw new Error('Payment gateway returned an invalid escrow address');
    try {
      const result = await client.query<RoundRow>(
        `INSERT INTO call_escrows
        (call_id,round,question_message_id,buyer_wallet,expert_wallet,escrow_address,fund_amount,fee_amount,
         deadline_at,deposit_expires_at,max_dispatch_attempts,privacy_inspection_id)
        VALUES ($1,$11,$2,$3,$4,$5,$6,$7,$8,$9,$10,$12) RETURNING *`,
        [
          input.callId,
          input.questionMessageId,
          input.buyerWallet,
          input.expertWallet,
          address,
          this.config.fundAmount.toString(),
          this.config.feeAmount.toString(),
          deadline,
          expires,
          this.config.maxDispatchAttempts,
          quote.round,
          input.privacyInspectionId,
        ],
      );
      const row = result.rows[0]!;
      if (await isWhatsAppCall(client,row.call_id)) {
        const whatsapp=this.whatsapp?.();
        if (!whatsapp?.paidEnabled) throw new ServiceUnavailableError('WHATSAPP_PAID_NOT_ENABLED','Paid WhatsApp capability must be explicitly enabled');
        await whatsapp.inspectPaidQuote(client,row);
      }
      await client.query(`INSERT INTO budget_rounds(escrow_id,scope,session_id,amount,state,request_id,fingerprint)
        VALUES($1,$2,$3,$4,'reserved',$5,$6)`, [row.id, this.config.budgetScope, input.sessionId,
        (this.config.fundAmount+this.config.feeAmount).toString(), input.requestId, input.fingerprint]);
      return (await this.summary(client, input.callId))!;
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'constraint' in error &&
        error.constraint === 'call_escrows_one_active_per_buyer_idx'
      ) {
        throw new ConflictError(
          'BUYER_HAS_ACTIVE_ROUND',
          'The buyer already has an active payment round',
        );
      }
      throw error;
    }
  }

  async summary(
    client: DatabaseClient,
    callId: string,
  ): Promise<PaymentSummary | undefined> {
    return readPaymentSummary(client, callId, this.consultations);
  }

  async lockRound(
    client: DatabaseClient,
    callId: string,
    escrowId?: string,
  ): Promise<RoundRow | undefined> {
    const result = await client.query<RoundRow>(
      'SELECT * FROM call_escrows WHERE call_id = $1 AND ($2::uuid IS NULL OR id=$2) ORDER BY round DESC LIMIT 1 FOR UPDATE',
      [callId, escrowId ?? null],
    );
    return result.rows[0];
  }

  /** Caller already holds the call lock, shared by webhook and all round operations. */
  async acceptReply(
    client: DatabaseClient,
    round: RoundRow,
    sourceMessageId: string,
    receivedAt: Date,
  ): Promise<boolean> {
    if (
      round.status !== 'funded' ||
      sourceMessageId !== round.question_message_id ||
      !round.response_deadline_at ||
      receivedAt.getTime() > round.response_deadline_at.getTime()
    )
      return false;
    await client.query(
      "UPDATE call_escrows SET status = 'settling', updated_at = now() WHERE id = $1",
      [round.id],
    );
    return true;
  }

  /** Domain operation for M4's deposit verifier. No HTTP settlement/refund endpoint. */
  async confirmDeposit(callId: string, signature: string): Promise<void> {
    await this.locked(
      callId,
      async (client, round, afterCommit) => {
        if (round.status !== 'awaiting_deposit') return;
        let observed;
        try {
          observed = await this.gateway.read(
            quoteFor(round),
            round.escrow_address,
          );
          if (observed.status === 'open')
            await this.gateway.verifyDeposit?.(
              quoteFor(round),
              round.escrow_address,
              signature,
            );
        } catch (error) {
          throw new ServiceUnavailableError(
            paymentErrorCode(error, 'DEPOSIT_VERIFICATION_FAILED'),
            'The deposit could not be verified on-chain',
          );
        }
        if (observed.status === 'divergent') {
          await this.transition(client, round, 'refunding');
          await this.failure(client, round, 'DEPOSIT_MISMATCH');
          return;
        }
        if (observed.status !== 'open')
          throw new ConflictError(
            'DEPOSIT_NOT_VERIFIED',
            'The escrow deposit has not been verified',
          );
        await client.query(
          'UPDATE call_escrows SET open_tx_signature = $2 WHERE id = $1',
          [round.id, signature],
        );
        afterCommit({
          stage: 'deposit_confirmed',
          callId,
          escrow: round.escrow_address,
          signature,
        });
        if (this.now() > round.deposit_expires_at) {
          await this.transition(client, round, 'refunding');
          return;
        }
        await this.dispatch(client, round);
      },
      false,
    );
  }

  async getSummary(callId: string): Promise<PaymentSummary> {
    const summary = await withTransaction(this.pool, async client => {
      await this.lockBudgetForCall(client, callId);
      return this.summary(client, callId);
    });
    if (!summary)
      throw new NotFoundError('PAYMENT_NOT_FOUND', 'Payment round not found');
    return summary;
  }

  async registerDepositIntent(callId: string, raw: unknown): Promise<PaymentSummary> {
    const intent = depositIntentSchema.parse(raw);
    await this.locked(callId, async (client, round) => {
      if (round.round !== intent.round || round.status !== 'awaiting_deposit' || this.now() >= round.deposit_expires_at)
        throw new ConflictError('PAYMENT_QUOTE_EXPIRED', 'The quoted round is no longer accepting deposits');
      if (await isWhatsAppCall(client,callId)) {
        const whatsapp=this.whatsapp?.();
        if (!whatsapp?.paidEnabled) throw new ServiceUnavailableError('WHATSAPP_PAID_NOT_ENABLED','Paid WhatsApp capability is unavailable before deposit');
        await whatsapp.inspectPaidQuote(client,round,false);
      }
      const b = (await client.query<{ session_id: string | null; deposit_signature: string | null; last_valid_block_height: string | null }>('SELECT * FROM budget_rounds WHERE escrow_id=$1 FOR UPDATE', [round.id])).rows[0]!;
      if (b.deposit_signature) {
        if (b.deposit_signature === intent.signature && b.last_valid_block_height === intent.lastValidBlockHeight) return;
        throw new ConflictError('DEPOSIT_INTENT_EXISTS', 'A deposit may already have been sent; reconcile the existing signature');
      }
      if (!b.session_id) throw new ConflictError('SESSION_REQUIRED', 'Legacy rounds cannot authorize new deposits');
      const session = await this.consultations.summary(client, b.session_id);
      if (session.status !== 'active' || this.now() >= new Date(session.waitUntil))
        throw new ConflictError('SESSION_CLOSED', 'The session no longer authorizes a new deposit');
      if (session.general.overcommitted || session.general.reconciliationRequired)
        throw new ConflictError('GENERAL_BUDGET_UNAVAILABLE', 'General spending is blocked until budget commitments are reconciled');
      await client.query('UPDATE budget_rounds SET deposit_signature=$2,last_valid_block_height=$3 WHERE escrow_id=$1',
        [round.id, intent.signature, intent.lastValidBlockHeight]);
    }, false);
    return this.getSummary(callId);
  }

  /** Bounded scheduler batch; each round rechecks eligibility under the webhook lock. */
  async runBatch(limit = 20): Promise<void> {
    const rounds = await this.pool.query<{ call_id: string; id: string }>(
      `SELECT e.call_id,e.id FROM call_escrows e JOIN budget_rounds b ON b.escrow_id=e.id
      WHERE (e.status NOT IN ('settled','refunded','unfunded_expired') OR b.state IN ('reserved','needs_review'))
        AND (next_attempt_at IS NULL OR next_attempt_at <= $1)
      ORDER BY updated_at LIMIT $2`,
      [this.now(), limit],
    );
    for (const round of rounds.rows) {
      try {
        await this.advance(round.call_id, round.id);
      } catch {
        this.telemetry?.({
          stage: 'worker_failed',
          callId: round.call_id,
          code: 'PAYMENT_WORK_FAILED',
        });
      }
    }
    // Terminal rounds can still have committed notices pending after a restart.
    await this.notices.flush(limit);
  }

  /** Legacy retry entry point reconciles expiry without resending a session question. */
  async retryDispatch(callId: string, expectedAttempt: number): Promise<void> {
    await this.locked(callId, async (client, round) => {
      if (
        round.status !== 'funded' ||
        round.dispatch_attempt !== expectedAttempt ||
        !round.response_deadline_at ||
        this.now() <= round.response_deadline_at
      )
        return;
      await new ExpertSessionService(this.pool,this.messenger,this).close(client,round.call_id,'The response window has ended. You can receive new consultation requests.');
    });
  }

  /** One durable reconciliation step. M4 will schedule and implement the real gateway. */
  async advance(callId: string, escrowId?: string): Promise<void> {
    await this.locked(callId, async (client, round, afterCommit) => {
      const budget = (await client.query<{ state: string; scope: string | null }>('SELECT state,scope FROM budget_rounds WHERE escrow_id=$1', [round.id])).rows[0]!;
      if (['settled', 'refunded'].includes(round.status) && budget.state !== 'needs_review')
        return;
      if (round.next_attempt_at && this.now() < round.next_attempt_at) return;
      let observed;
      try {
        observed = await this.gateway.read(
          quoteFor(round),
          round.escrow_address,
        );
      } catch (error) {
        if (round.status === 'settling') {
          await client.query(
            'UPDATE call_escrows SET settle_attempts = settle_attempts + 1 WHERE id = $1',
            [round.id],
          );
          if (
            round.settle_attempts + 1 >= this.config.maxSettleAttempts ||
            this.now().getTime() >
              round.deadline_at.getTime() + this.config.settleGraceMs
          )
            await this.transition(client, round, 'settle_failed');
        }
        await this.failure(
          client,
          round,
          paymentErrorCode(error, 'PAYMENT_READ_FAILED'),
        );
        return;
      }
      if (budget.state === 'needs_review') {
        if (round.status === 'settled' && observed.status === 'settled' && observed.finalized && observed.payouts.length === 1 &&
          observed.payouts[0]!.wallet === round.expert_wallet && observed.payouts[0]!.amount === BigInt(round.fund_amount)) {
          await client.query("UPDATE budget_rounds SET state='spent',scope=$2 WHERE escrow_id=$1", [round.id, this.config.budgetScope]); return;
        }
        if (round.status === 'refunded' && observed.status === 'refunded' && observed.finalized) {
          await client.query("UPDATE budget_rounds SET state='released',scope=$2 WHERE escrow_id=$1", [round.id, this.config.budgetScope]); return;
        }
        if (['settled','refunded'].includes(round.status)) { await this.failure(client, round, 'BUDGET_RECONCILIATION_REQUIRED'); return; }
        if (observed.status === 'open') {
          await client.query("UPDATE budget_rounds SET state='reserved',scope=$2 WHERE escrow_id=$1", [round.id, this.config.budgetScope]);
          budget.scope = this.config.budgetScope;
        }
      }
      if (observed.status === 'settled') {
        if (!observed.finalized) return;
        if (
          !['settling', 'settle_failed', 'refunding'].includes(round.status) ||
          observed.payouts.length !== 1 ||
          observed.payouts[0]!.wallet !== round.expert_wallet ||
          observed.payouts[0]!.amount !== BigInt(round.fund_amount)
        ) {
          await this.failure(client, round, 'SETTLEMENT_MISMATCH');
          return;
        }
        const answer = await client.query<{ id: string; created_at: Date }>(
          `SELECT id,created_at FROM messages WHERE call_id = $1
          AND reply_to_message_id = $2 AND release_status = 'held' FOR UPDATE`,
          [callId, round.question_message_id],
        );
        if (answer.rows.length !== 1)
          throw new Error('A settled round must have exactly one held answer');
        await client.query(
          `INSERT INTO payouts (escrow_id,expert_id,wallet_address,amount,message_id)
          SELECT $1,expert_id,$2,$3,$4 FROM calls WHERE id = $5`,
          [
            round.id,
            round.expert_wallet,
            round.fund_amount,
            answer.rows[0]!.id,
            callId,
          ],
        );
        await client.query(
          "UPDATE messages SET release_status = 'released' WHERE id = $1",
          [answer.rows[0]!.id],
        );
        await client.query(
          "UPDATE call_escrows SET status = 'settled', settle_tx_signature = $2, last_error = NULL, updated_at = now() WHERE id = $1",
          [round.id, observed.signature],
        );
        await client.query("UPDATE budget_rounds SET state='spent',scope=$2 WHERE escrow_id=$1", [round.id, this.config.budgetScope]);
        await client.query(
          "UPDATE calls SET status = CASE WHEN status='closed' THEN status ELSE 'answered'::call_status END, pending_message_id = NULL WHERE id = $1",
          [callId],
        );
        afterCommit({
          stage: 'settle_finalized',
          callId,
          escrow: round.escrow_address,
          signature: observed.signature,
          durationMs: Math.max(
            0,
            this.now().getTime() - answer.rows[0]!.created_at.getTime(),
          ),
        });
        await this.queueRoundNotice(
          client,
          round,
          'settled',
          `Payment finalized: ${formatTestTokens(BigInt(round.fund_amount))} test tokens received.`,
        );
        return;
      }
      if (observed.status === 'refunded') {
        if (!observed.finalized) return;
        await client.query(
          "UPDATE call_escrows SET status = 'refunded', refund_tx_signature = $2, updated_at = now() WHERE id = $1",
          [round.id, observed.signature],
        );
        await client.query("UPDATE budget_rounds SET state='released',scope=$2 WHERE escrow_id=$1", [round.id, this.config.budgetScope]);
        await this.restoreCall(client, round);
        await this.queueRoundNotice(
          client,
          round,
          'refunded',
          'The consultation payment was refunded to the requester. No expert payment was made.',
        );
        return;
      }
      if (observed.status === 'divergent' && round.status !== 'refunding') {
        await this.transition(client, round, 'refunding');
        await this.failure(client, round, 'DEPOSIT_MISMATCH');
        return;
      }
      if (round.status === 'unfunded_expired') {
        if (observed.status === 'open') { await this.transition(client, round, 'refunding'); return; }
        if (budget.scope !== null && observed.status === 'absent' && await this.gateway.depositCannotLand?.(quoteFor(round), round.escrow_address))
          await client.query("UPDATE budget_rounds SET state='released' WHERE escrow_id=$1", [round.id]);
        return;
      }
      if (
        round.status === 'awaiting_deposit' &&
        this.now() > round.deposit_expires_at
      ) {
        await this.transition(
          client,
          round,
          observed.status === 'absent' ? 'unfunded_expired' : 'refunding',
        );
        if (observed.status === 'absent') await this.restoreCall(client, round);
        return;
      }
      if (observed.status === 'absent' && round.status !== 'awaiting_deposit') {
        await this.failure(client, round, 'ESCROW_MISSING');
        return;
      }
      if (round.status === 'funded' && !round.response_deadline_at && !await isWhatsAppCall(client,round.call_id)) {
        await this.dispatch(client,round); return;
      }
      if (round.status === 'funded' && !round.response_deadline_at && await isWhatsAppCall(client,round.call_id)) {
        const output = (await client.query<{state:string}>(`SELECT o.state FROM channel_outbox o JOIN whatsapp_consultation_outputs w ON w.source_key=o.source_key
          WHERE w.escrow_id=$1 AND w.attempt=$2`,[round.id,round.dispatch_attempt])).rows[0];
        if (!output || ['failed','cancelled','delivery_unknown'].includes(output.state) || this.now().getTime()+this.config.responseTimeoutMs>round.deadline_at.getTime()) {
          await client.query(`UPDATE channel_outbox o SET state='cancelled',failure_code='PAID_DEADLINE_UNAVAILABLE'
            FROM whatsapp_consultation_outputs w WHERE o.source_key=w.source_key AND w.escrow_id=$1 AND o.state='pending'`,[round.id]);
          await this.transition(client,round,'refunding'); await this.failure(client,round,'DISPATCH_UNCERTAIN');
        }
        return;
      }
      if (round.status === 'awaiting_deposit' && observed.status === 'open') {
        const signature = await this.gateway.depositSignature?.(
          round.escrow_address,
        );
        if (signature) {
          await client.query(
            'UPDATE call_escrows SET open_tx_signature = $2 WHERE id = $1',
            [round.id, signature],
          );
          afterCommit({
            stage: 'deposit_confirmed',
            callId,
            escrow: round.escrow_address,
            signature,
          });
        }
        await this.dispatch(client, round);
        return;
      }
      if (
        round.status === 'funded' &&
        round.response_deadline_at &&
        this.now() > round.response_deadline_at
      ) {
        await new ExpertSessionService(this.pool,this.messenger,this).close(client,round.call_id,'The response window has ended. You can receive new consultation requests.');
        return;
      }
      if (round.status === 'settle_failed') {
        await this.transition(client, round, 'refunding');
        return;
      }
      if (
        observed.status !== 'open' &&
        !(observed.status === 'divergent' && round.status === 'refunding')
      )
        return;
      if (round.status === 'settling') {
        if (
          this.now().getTime() >
            round.deadline_at.getTime() + this.config.settleGraceMs ||
          round.settle_attempts >= this.config.maxSettleAttempts
        ) {
          await this.transition(client, round, 'settle_failed');
          return;
        }
        await client.query(
          'UPDATE call_escrows SET settle_attempts = settle_attempts + 1, next_attempt_at = $2 WHERE id = $1',
          [
            round.id,
            new Date(
              this.now().getTime() +
                this.config.retryBackoffMs * 2 ** round.settle_attempts,
            ),
          ],
        );
        try {
          await this.gateway.settle(quoteFor(round), round.escrow_address);
        } catch (error) {
          await this.failure(
            client,
            round,
            paymentErrorCode(error, 'SETTLEMENT_FAILED'),
          );
        }
      } else if (round.status === 'refunding') {
        try {
          await this.gateway.refund(quoteFor(round), round.escrow_address);
        } catch (error) {
          await this.failure(
            client,
            round,
            paymentErrorCode(error, 'REFUND_FAILED'),
          );
        }
      }
    }, true, escrowId);
  }

  private async locked(
    callId: string,
    operation: (
      client: DatabaseClient,
      round: RoundRow,
      afterCommit: (event: PaymentEvent) => void,
    ) => Promise<void>,
    skipLocked = true,
    escrowId?: string,
  ): Promise<void> {
    const committedEvents: PaymentEvent[] = [];
    await withTransaction(this.pool, async (client) => {
      await this.lockBudgetForCall(client, callId);
      const call = await client.query(
        `SELECT id FROM calls WHERE id = $1 FOR UPDATE${skipLocked ? ' SKIP LOCKED' : ''}`,
        [callId],
      );
      if (!call.rowCount) {
        if (!skipLocked)
          throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
        return;
      }
      const round = await this.lockRound(client, callId, escrowId);
      if (round)
        await operation(client, round, (event) => committedEvents.push(event));
      else if (!skipLocked)
        throw new NotFoundError('PAYMENT_NOT_FOUND', 'Payment round not found');
      if (round)
        await client.query(
          'UPDATE call_escrows SET updated_at = now() WHERE id = $1',
          [round.id],
        );
    });
    for (const event of committedEvents) this.telemetry?.(event);
    await this.notices.flush();
  }
  async lockBudgetForCall(client: DatabaseClient, callId: string): Promise<void> {
    const owner = (await client.query<{ buyer_wallet: string }>('SELECT buyer_wallet FROM call_escrows WHERE call_id=$1 ORDER BY round DESC LIMIT 1', [callId])).rows[0];
    if (owner) await this.consultations.lockAccount(client, owner.buyer_wallet);
  }
  private async transition(
    client: DatabaseClient,
    round: RoundRow,
    status: RoundStatus,
  ): Promise<void> {
    if (
      status === 'refunding' && round.status === 'funded' &&
      round.response_deadline_at && this.now() > round.response_deadline_at
    ) {
      await this.queueRoundNotice(
        client,
        round,
        'expired',
        'The response deadline has expired. This round is no longer accepting answers. A refund is pending; it has not yet been confirmed.',
      );
    }
    await client.query(
      'UPDATE call_escrows SET status = $2, next_attempt_at = NULL, updated_at = now() WHERE id = $1',
      [round.id, status],
    );
  }
  private async restoreCall(
    client: DatabaseClient,
    round: RoundRow,
  ): Promise<void> {
    const restored=await client.query(
      `UPDATE calls SET status = CASE WHEN original_message_id=$2 THEN 'closed'::call_status ELSE 'answered'::call_status END,
         pending_message_id=NULL,invitation_pending=false WHERE id=$1 AND pending_message_id=$2 AND status<>'closed'`,
      [round.call_id, round.question_message_id],
    );
    if (restored.rowCount) await discardAnswerDraft(client,round.call_id);
  }
  private async failure(
    client: DatabaseClient,
    round: RoundRow,
    code: string,
  ): Promise<void> {
    this.telemetry?.({
      stage: 'payment_failed',
      callId: round.call_id,
      escrow: round.escrow_address,
      code,
    });
    await client.query(
      'UPDATE call_escrows SET last_error = $2, next_attempt_at = $3, updated_at = now() WHERE id = $1',
      [
        round.id,
        code,
        new Date(
          this.now().getTime() +
            Math.min(
              this.config.settleGraceMs,
              this.config.retryBackoffMs *
                (round.status === 'settling' ? 2 ** round.settle_attempts : 1),
            ),
        ),
      ],
    );
  }
  private async dispatch(
    client: DatabaseClient,
    round: RoundRow,
  ): Promise<void> {
    const session=(await client.query<{status:string;invitation_pending:boolean}>('SELECT status,invitation_pending FROM calls WHERE id=$1',[round.call_id])).rows[0]!;
    if (session.status === 'closed') { await this.stopResponses(client,round,false);return; }
    if (session.invitation_pending) {
      // A verified deposit reserves funds while the specialist decides; it is not a dispatch.
      await client.query("UPDATE call_escrows SET status='funded',updated_at=now() WHERE id=$1 AND status='awaiting_deposit'",[round.id]);
      await client.query("UPDATE calls SET status='open' WHERE id=$1",[round.call_id]);
      return;
    }
    if (
      this.now().getTime() + this.config.responseTimeoutMs >
      round.deadline_at.getTime()
    ) {
      await this.transition(client, round, 'refunding');
      await this.failure(client, round, 'RESPONSE_WINDOW_UNAVAILABLE');
      return;
    }
    const info = await client.query<{
      expert_id: string;
      content: string;
    }>(
      `SELECT c.expert_id,m.content
      FROM calls c JOIN messages m ON m.id = $2 AND m.call_id=c.id WHERE c.id = $1`,
      [round.call_id, round.question_message_id],
    );
    const row = info.rows[0]!;
    const whatsapp = this.whatsapp?.();
    if (await isWhatsAppCall(client,round.call_id)) {
      if (!whatsapp?.paidEnabled || !await whatsapp.isCall(client,round.call_id)) {
        await this.transition(client,round,'refunding'); await this.failure(client,round,'WHATSAPP_RUNTIME_UNAVAILABLE');return;
      }
      const prior = (await client.query<{state:string;provider_failed:boolean}>(`SELECT o.state,o.provider_failed FROM channel_outbox o
        JOIN whatsapp_consultation_outputs w ON w.source_key=o.source_key WHERE w.escrow_id=$1 AND w.attempt=$2`,[round.id,round.dispatch_attempt])).rows[0];
      if (prior && (prior.state !== 'accepted' || prior.provider_failed)) {
        await this.transition(client,round,'refunding'); await this.failure(client,round,'DISPATCH_UNCERTAIN'); return;
      }
      try { await whatsapp.enqueueQuestion(client,round.call_id,round.question_message_id,round); }
      catch (error) {
        if (!(error instanceof AppError)) throw error;
        await this.transition(client,round,'refunding'); await this.failure(client,round,'WHATSAPP_DISPATCH_BLOCKED'); return;
      }
      await client.query(`UPDATE call_escrows SET status='funded',dispatch_attempt=$2,response_deadline_at=NULL,next_attempt_at=NULL,updated_at=now() WHERE id=$1`,[round.id,round.dispatch_attempt+1]);
      await client.query("UPDATE calls SET status='open' WHERE id=$1",[round.call_id]);
      return;
    }
    const destination = await telegramCallDestination(client, round.call_id);
    if(round.privacy_inspection_id){
      const inspection=(await client.query<{content_digest:string|null}>('SELECT content_digest FROM privacy_inspections WHERE id=$1 AND message_id=$2',[round.privacy_inspection_id,round.question_message_id])).rows[0];
      if(inspection?.content_digest!==digest(row.content))throw new InputError('PRIVACY_CONTENT_CHANGED','Question content changed after quotation; reconcile the original round before proceeding');
    }
    const attempt = round.dispatch_attempt + 1;
    const language = (await client.query<{interaction_language:InteractionLanguage}>('SELECT interaction_language FROM calls WHERE id=$1',[round.call_id])).rows[0]!.interaction_language;
    const envelope = paidQuestionEnvelope(row.content,{...this.config,fundAmount:BigInt(round.fund_amount),maxDispatchAttempts:round.max_dispatch_attempts},attempt,language);
    const approval = await this.privacy.approveEnvelope(envelope,row.content);
    await saveInspection(client,approval,'paid_dispatch',undefined,round.question_message_id);
    const claimed = await this.journalPool.query(
      `INSERT INTO payment_dispatches (escrow_address,attempt)
      VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING attempt`,
      [round.escrow_address, attempt],
    );
    let messageId: number;
    let sentAt: Date;
    if (!claimed.rowCount) {
      const saved = (
        await this.journalPool.query<{
          telegram_message_id: string | null;
          sent_at: Date | null;
        }>(
          'SELECT telegram_message_id,sent_at FROM payment_dispatches WHERE escrow_address = $1 AND attempt = $2',
          [round.escrow_address, attempt],
        )
      ).rows[0]!;
      if (saved.telegram_message_id === null || saved.sent_at === null) {
        await this.transition(client, round, 'refunding');
        await this.failure(client, round, 'DISPATCH_UNCERTAIN');
        return;
      }
      messageId = Number(saved.telegram_message_id);
      sentAt = saved.sent_at;
    } else {
      try {
        messageId = await this.messenger.sendMessage(
          destination,
          envelope,
        );
      } catch {
        await this.transition(client, round, 'refunding');
        await this.failure(client, round, 'DISPATCH_FAILED');
        return;
      }
      sentAt = this.now();
      await this.journalPool.query(
        `UPDATE payment_dispatches SET telegram_message_id = $3, sent_at = $4
      WHERE escrow_address = $1 AND attempt = $2`,
        [round.escrow_address, attempt, messageId, sentAt],
      );
    }
    await client.query(
      `INSERT INTO telegram_messages (telegram_message_id,call_id,expert_id,source_message_id,escrow_id,dispatch_attempt)
      VALUES ($1,$2,$3,$4,$5,$6)`,
      [
        messageId,
        round.call_id,
        row.expert_id,
        round.question_message_id,
        round.id,
        attempt,
      ],
    );
    await client.query(
      `UPDATE call_escrows SET status = 'funded', dispatch_attempt = $2,
      dispatched_at = COALESCE(dispatched_at,$3), response_deadline_at = $4, next_attempt_at = NULL, updated_at = now() WHERE id = $1`,
      [
        round.id,
        attempt,
        sentAt,
        new Date(sentAt.getTime() + this.config.responseTimeoutMs),
      ],
    );
    await client.query("UPDATE calls SET status = 'open' WHERE id = $1", [
      round.call_id,
    ]);
    await startResponseWindow(client,round.question_message_id,this.config.responseTimeoutMs);
  }

  private async queueRoundNotice(
    client: DatabaseClient,
    round: RoundRow,
    kind: 'settled' | 'expired' | 'refunded' | 'stopped',
    content: string,
  ): Promise<void> {
    const language = (await client.query<{interaction_language:InteractionLanguage}>('SELECT interaction_language FROM calls WHERE id=$1',[round.call_id])).rows[0]!.interaction_language;
    if (language === 'pt-BR') {
      switch (kind) {
        case 'settled': content = `Pagamento finalizado: ${formatTestTokens(BigInt(round.fund_amount))} tokens de teste recebidos.`; break;
        case 'refunded': content = 'O pagamento da consulta foi reembolsado à pessoa solicitante. Nenhum pagamento foi feito à pessoa especialista.'; break;
        case 'expired': content = 'O prazo de resposta expirou. Esta rodada não aceita mais respostas. Um reembolso está pendente e ainda não foi confirmado.'; break;
        case 'stopped': content = 'A pessoa solicitante encerrou o prazo de resposta antecipadamente. Esta rodada não aceita mais respostas nem lembretes. Nenhum pagamento foi feito à pessoa especialista; qualquer depósito permanece sujeito à reconciliação do reembolso.'; break;
      }
    }
    if (await isWhatsAppCall(client,round.call_id)) {
      await queueConsultationNotice(client,round.call_id,`round:${round.id}:${kind}`,content,undefined,'');
      return;
    }
    await this.notices.enqueue(client, {
      key: `round:${round.id}:${kind}`,
      escrowId: round.id,
      userId: await telegramCallDestination(client, round.call_id),
      content,
    });
  }
}

function formatTestTokens(amount: bigint): string {
  return `${amount / 1_000_000n}.${(amount % 1_000_000n).toString().padStart(6, '0')}`;
}
function quoteFor(row: RoundRow): PaymentQuote {
  return {
    callId: row.call_id,
    round: row.round,
    buyerWallet: row.buyer_wallet,
    expertWallet: row.expert_wallet,
    fundAmount: BigInt(row.fund_amount),
    feeAmount: BigInt(row.fee_amount),
    deadline: row.deadline_at,
  };
}
function summarize(row: RoundRow): PaymentSummary {
  const code = row.status === 'unfunded_expired' && row.last_error !== 'RESPONSE_PERIOD_STOPPED'
    ? 'DEPOSIT_EXPIRED' : row.last_error;
  const message = code ? paymentErrorMessage(code) : undefined;
  return {
    ...(row.privacy_inspection_id ? {privacyInspectionId:row.privacy_inspection_id} : {}),
    round: row.round,
    buyerWallet: row.buyer_wallet,
    expertWallet: row.expert_wallet,
    status: row.status,
    fundAmount: row.fund_amount,
    feeAmount: row.fee_amount,
    escrow: row.escrow_address,
    deadlineAt: row.deadline_at.toISOString(),
    depositExpiresAt: row.deposit_expires_at.toISOString(),
    dispatchAttempt: row.dispatch_attempt,
    maxDispatchAttempts: row.max_dispatch_attempts,
    responseDeadlineAt: row.response_deadline_at?.toISOString() ?? null,
    settleSignature: row.settle_tx_signature,
    depositSignature: row.open_tx_signature,
    ...(code && message && !['settled', 'refunded'].includes(row.status) ? { error: { code, message } } : {}),
  };
}

function paymentErrorCode(error: unknown, defaultCode: string): string {
  return error instanceof PaymentGatewayError ? error.code : defaultCode;
}

export async function readPaymentSummary(
  client: DatabaseClient,
  callId: string,
  consultations?: ConsultationService,
  escrowId?: string,
): Promise<PaymentSummary | undefined> {
  const result = await client.query<RoundRow>(
    'SELECT * FROM call_escrows WHERE call_id = $1 AND ($2::uuid IS NULL OR id=$2) ORDER BY round DESC LIMIT 1',
    [callId, escrowId ?? null],
  );
  const row = result.rows[0];
  if (!row) return undefined;
  const budget = (await client.query<{ session_id: string | null; deposit_signature: string | null }>('SELECT session_id,deposit_signature FROM budget_rounds WHERE escrow_id=$1', [row.id])).rows[0];
  return { ...summarize(row), depositSignature: row.open_tx_signature ?? budget?.deposit_signature ?? null, ...(budget?.session_id && consultations ? {
    sessionId: budget.session_id, sessionBudget: await consultations.summary(client, budget.session_id),
  } : {}) };
}
