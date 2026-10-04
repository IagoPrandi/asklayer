import { readPaymentSummary } from '../payments/service.js';
import { isAddress } from '@solana/kit';
import { TelegramNoticeService } from '../telegram/notices.js';
import type { PaymentService, PaymentSummary, RoundRow } from '../payments/service.js';
import { randomUUID, createHash } from 'node:crypto';
import type { ConsultationOptions } from '../consultations/schema.js';
import { consultationContext } from '../consultations/service.js';
import type { QueryResultRow } from 'pg';
import { ConflictError, InputError, NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import type { CallAnswer, CallStatus, CallSummary, Expert } from '../domain/types.js';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ExpertMessenger } from '../telegram/client.js';

interface ExpertRow extends QueryResultRow {
  id: string;
  name: string;
  specialty: string;
  telegram_user_id: string;
  wallet_address: string | null;
}

interface CallRow extends QueryResultRow {
  id: string;
  status: CallStatus;
  original_question: string;
  topic: string;
  created_at: Date;
  expert_id: string;
  expert_name: string;
  expert_specialty: string;
  original_message_id: string;
}

interface MessageRow extends QueryResultRow {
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
  sessionId?: string;
  requestId?: string;
  buyerWallet?: string;
  expertId?: string;
  question: string;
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

const REPLY_INSTRUCTION =
  'To answer, use Reply directly on this message. Standalone messages are not recorded.';
const STANDALONE_MESSAGE_GUIDANCE =
  'To submit your answer, use Reply on the specific question from this bot. Standalone messages are not recorded.';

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
  async getConsultationContext(wallet?: string) {
    const context = await consultationContext(this.pool, this.payments?.consultations, wallet);
    const rent = await this.payments?.depositRent();
    if (rent) Object.assign(context.solCosts, rent);
    return context;
  }
  private readonly notices: TelegramNoticeService;
  constructor(
    private readonly pool: DatabasePool,
    private readonly messenger: ExpertMessenger,
    private readonly payments?: PaymentService,
  ) {
    this.notices = new TelegramNoticeService(pool, messenger);
  }

  async createCall(input: CreateCallInput): Promise<CallSummary> {
    const question = requireText(input.question, 'question');
    const topic = requireText(input.topic, 'topic');
    const callId = randomUUID();
    const originalMessageId = randomUUID();

    return withTransaction(this.pool, async (client) => {
      const replay = await this.preparePaidRequest(client, input.buyerWallet, input, ['initial', question, topic, input.expertId ?? null]);
      if (replay) return { callId: replay.call_id, status: replay.call_status, expert: { id: replay.expert_id, name: replay.name, specialty: replay.specialty },
        payment: (await readPaymentSummary(client, replay.call_id, this.payments!.consultations, replay.escrow_id))! };
      const expert = input.expertId
        ? await this.lockExpertById(client, input.expertId)
        : await this.lockAvailableExpertByTopic(client, topic);

      let result;
      try {
        result = await client.query<{ id: string; status: CallStatus }>(
          `
            INSERT INTO calls (
              id, expert_id, original_question, topic, original_message_id, pending_message_id, status
            )
            VALUES ($1, $2, $3, $4, $5, $5, $6)
            RETURNING id, status
          `,
          [callId, expert.id, question, topic, originalMessageId, this.payments ? 'awaiting_deposit' : 'open'],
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

      await client.query(
        `
          INSERT INTO messages (id, call_id, author, content)
          VALUES ($1, $2, 'user', $3)
        `,
        [originalMessageId, call.id, question],
      );

      if (this.payments) {
        const payment = await this.payments.reserve(client, {
          callId: call.id, questionMessageId: originalMessageId, expertWallet: expert.wallet_address,
          ...(input.buyerWallet ? { buyerWallet: input.buyerWallet } : {}),
          ...this.paidTerms(input, ['initial', question, topic, input.expertId ?? null]),
        });
        return { callId: call.id, status: call.status, expert: toExpert(expert), payment };
      }

      const telegramMessageId = await this.messenger.sendMessage(
        expert.telegram_user_id,
        formatTelegramQuestion(question),
      );
      await this.recordOutgoingTelegramMessage(
        client,
        telegramMessageId,
        call.id,
        expert.id,
        originalMessageId,
      );

      return { callId: call.id, status: call.status, expert: toExpert(expert) };
    });
  }

  async getCall(callId: string): Promise<CallAnswer> {
    return withTransaction(this.pool, async (client) => {
      await this.payments?.lockBudgetForCall(client, callId);
      const callResult = await client.query<CallRow>(
        `
          SELECT c.id, c.status, c.original_question, c.topic, c.created_at,
                 c.original_message_id,
                 e.id AS expert_id, e.name AS expert_name, e.specialty AS expert_specialty
          FROM calls c
          JOIN experts e ON e.id = c.expert_id
          WHERE c.id = $1
          FOR SHARE OF c
        `,
        [callId],
      );
      const call = callResult.rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');

      const messagesResult = await client.query<MessageRow>(
        `
          SELECT answer.id, answer.author, answer.content, answer.created_at,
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

      const payment = await readPaymentSummary(client, callId, this.payments?.consultations);
      return {
        ...(payment ? { payment } : {}),
        callId: call.id,
        status: call.status,
        originalQuestion: call.original_question,
        topic: call.topic,
        createdAt: call.created_at.toISOString(),
        expert: {
          id: call.expert_id,
          name: call.expert_name,
          specialty: call.expert_specialty,
        },
        messages: messagesResult.rows.map((message) => ({
          ...(message.payment_round === null ? {} : { round: message.payment_round }),
          id: message.id,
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

  async stopResponses(callId: string): Promise<CallSummary> {
    const result = await withTransaction(this.pool, async client => {
      if (this.payments) await this.payments.lockBudgetForCall(client, callId);
      const call = (await client.query<CallRow>(`SELECT c.*, e.name expert_name, e.specialty expert_specialty
        FROM calls c JOIN experts e ON e.id=c.expert_id WHERE c.id=$1 FOR UPDATE OF c`, [callId])).rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
      const round = (await client.query<RoundRow>('SELECT * FROM call_escrows WHERE call_id=$1 ORDER BY round DESC LIMIT 1 FOR UPDATE', [callId])).rows[0];
      if (round) {
        if (!this.payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Stopping paid responses requires payments to be enabled');
        await this.payments.stopResponses(client, round);
      } else if (call.status !== 'closed') {
        await client.query("UPDATE calls SET status='closed', pending_message_id=NULL WHERE id=$1", [callId]);
        await this.notices.enqueue(client, { key: `call:${callId}:stopped`, callId,
          userId: (await client.query<{ telegram_user_id: string }>('SELECT telegram_user_id FROM experts WHERE id=$1', [call.expert_id])).rows[0]!.telegram_user_id,
          content: `Call ${callId}\nThe buyer ended the response period. Answers are no longer accepted for this call.` });
      }
      const status = (await client.query<{ status: CallStatus }>('SELECT status FROM calls WHERE id=$1', [callId])).rows[0]!.status;
      const payment = await readPaymentSummary(client, callId, this.payments?.consultations);
      return { callId, status, expert: { id: call.expert_id, name: call.expert_name, specialty: call.expert_specialty }, ...(payment ? { payment } : {}) };
    });
    await this.notices.flush();
    return result;
  }

  async addUserMessage(
    callId: string,
    rawContent: string,
    buyerWallet?: string,
    options: ConsultationOptions = {},
  ): Promise<{ messageId: string; status: CallStatus; payment?: PaymentSummary }> {
    const content = requireText(rawContent, 'message');

    return withTransaction(this.pool, async (client) => {
      if (this.payments && buyerWallet) {
        const replay = await this.preparePaidRequest(client, buyerWallet, options, ['followup', callId, content]);
        if (replay) return { messageId: replay.question_message_id, status: replay.call_status,
          payment: (await readPaymentSummary(client, replay.call_id, this.payments.consultations, replay.escrow_id))! };
      }
      const callResult = await client.query<{
        status: CallStatus;
        expert_id: string;
        telegram_user_id: string;
      }>(
        `
          SELECT c.status, c.expert_id, e.telegram_user_id
          FROM calls c
          JOIN experts e ON e.id = c.expert_id
          WHERE c.id = $1
          FOR UPDATE OF c
        `,
        [callId],
      );
      const call = callResult.rows[0];
      if (!call) throw new NotFoundError('CALL_NOT_FOUND', 'Call not found');
      const paidRound = (await client.query<RoundRow>(
        'SELECT * FROM call_escrows WHERE call_id = $1 ORDER BY round DESC LIMIT 1 FOR UPDATE', [callId],
      )).rows[0];
      if (paidRound && !this.payments) {
        throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Paid follow-ups require payments to be enabled');
      }
      if (call.status === 'closed') {
        throw new ConflictError('CALL_CLOSED', 'Messages cannot be added to a closed call');
      }
      if (call.status === 'open' || call.status === 'awaiting_deposit') {
        throw new ConflictError(
          'CALL_AWAITING_ANSWER',
          'A follow-up cannot be sent while the expert still has a pending question',
        );
      }
      if (paidRound) {
        if (!buyerWallet || !isAddress(buyerWallet))
          throw new InputError('BUYER_WALLET_INVALID', 'A valid buyer wallet is required');
        if (buyerWallet !== paidRound.buyer_wallet)
          throw new ConflictError('BUYER_WALLET_MISMATCH', 'Follow-ups must use the original buyer wallet');
        if (!['settled', 'refunded', 'unfunded_expired'].includes(paidRound.status))
          throw new ConflictError('CALL_AWAITING_ANSWER', 'The previous payment round is still active');
      }

      // Serialize follow-ups with call creation, which locks the same expert row.
      const expert = await client.query<{ wallet_address: string | null }>(
        'SELECT wallet_address FROM experts WHERE id = $1 FOR UPDATE', [call.expert_id],
      );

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

      await client.query(
        'UPDATE calls SET status = $3, pending_message_id = $2 WHERE id = $1',
        [callId, message.id, paidRound ? 'awaiting_deposit' : 'open'],
      );

      if (paidRound) {
        const payment = await this.payments!.reserve(client, {
          callId, round: paidRound.round + 1, questionMessageId: message.id,
          buyerWallet: buyerWallet!, expertWallet: expert.rows[0]!.wallet_address,
          ...this.paidTerms(options, ['followup', callId, content]),
        });
        return { messageId: message.id, status: 'awaiting_deposit', payment };
      }

      const telegramMessageId = await this.messenger.sendMessage(
        call.telegram_user_id,
        formatTelegramQuestion(content),
      );
      await this.recordOutgoingTelegramMessage(
        client,
        telegramMessageId,
        callId,
        call.expert_id,
        message.id,
      );

      return { messageId: message.id, status: 'open' };
    });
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
          FROM telegram_messages tm
          JOIN experts e ON e.id = tm.expert_id
          JOIN calls c ON c.id = tm.call_id
          WHERE e.telegram_user_id = $1
            AND tm.telegram_message_id = $2
          FOR UPDATE OF c
        `,
        [input.telegramUserId, input.replyToMessageId],
      );
      const mapping = mappingResult.rows[0];
      if (!mapping) return 'ignored_unknown_reply';
      const roundResult = await client.query<RoundRow>('SELECT * FROM call_escrows WHERE call_id = $1 ORDER BY round DESC LIMIT 1 FOR UPDATE', [mapping.call_id]);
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

  private paidTerms(options: ConsultationOptions, terms: unknown[]) {
    return { ...(options.sessionId ? { sessionId: options.sessionId } : {}), ...(options.requestId ? { requestId: options.requestId } : {}),
      fingerprint: createHash('sha256').update(JSON.stringify([options.sessionId ?? null, ...terms])).digest('hex') };
  }

  private async preparePaidRequest(client: DatabaseClient, wallet: string | undefined, options: ConsultationOptions, terms: unknown[]) {
    if (!this.payments) return undefined;
    if (!wallet || !isAddress(wallet)) throw new InputError('BUYER_WALLET_INVALID', 'A valid buyer wallet is required');
    await this.payments.consultations.lockAccount(client, wallet);
    if (!options.requestId) throw new InputError('REQUEST_ID_REQUIRED', 'Paid rounds require a stable request ID');
    const existing = (await client.query<{ escrow_id: string; fingerprint: string; buyer_wallet: string; call_id: string; question_message_id: string; call_status: CallStatus; expert_id: string; name: string; specialty: string }>(
      `SELECT b.escrow_id,b.fingerprint,e.buyer_wallet,e.call_id,e.question_message_id,c.status call_status,c.expert_id,x.name,x.specialty
       FROM budget_rounds b JOIN call_escrows e ON e.id=b.escrow_id JOIN calls c ON c.id=e.call_id JOIN experts x ON x.id=c.expert_id
       WHERE b.scope=$1 AND b.request_id=$2`, [this.payments.config.budgetScope, options.requestId])).rows[0];
    if (existing && (existing.buyer_wallet !== wallet || existing.fingerprint !== this.paidTerms(options, terms).fingerprint))
      throw new ConflictError('IDEMPOTENCY_CONFLICT', 'The request ID was already used with different consultation terms');
    if (!existing && terms[0] === 'initial') await this.payments.consultations.authorizeRound(client, wallet, options.sessionId);
    return existing;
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
    return withTransaction(this.pool, async (client) => {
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

      await this.messenger.sendNotice(input.telegramUserId, STANDALONE_MESSAGE_GUIDANCE);
      return 'guidance_sent';
    });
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

  private async lockExpertById(client: DatabaseClient, expertId: string): Promise<ExpertRow> {
    const result = await client.query<ExpertRow>(
      'SELECT id, name, specialty, telegram_user_id, wallet_address FROM experts WHERE id = $1 FOR UPDATE',
      [expertId],
    );
    const expert = result.rows[0];
    if (!expert) throw new NotFoundError('EXPERT_NOT_FOUND', 'Expert not found');
    return expert;
  }

  private async lockAvailableExpertByTopic(
    client: DatabaseClient,
    topic: string,
  ): Promise<ExpertRow> {
    const result = await client.query<ExpertRow>(
      `
        SELECT e.id, e.name, e.specialty, e.telegram_user_id, e.wallet_address
        FROM experts e
        WHERE lower(e.specialty) = lower($1)
          AND NOT EXISTS (
            SELECT 1 FROM calls c WHERE c.expert_id = e.id AND c.status IN ('open', 'awaiting_deposit')
          )
        ORDER BY e.id
        FOR UPDATE OF e SKIP LOCKED
        LIMIT 1
      `,
      [topic],
    );
    const expert = result.rows[0];
    if (expert) return expert;

    const matchingExpert = await client.query(
      'SELECT 1 FROM experts WHERE lower(specialty) = lower($1) LIMIT 1',
      [topic],
    );
    if (matchingExpert.rowCount === 0) {
      throw new NotFoundError('EXPERT_NOT_FOUND', 'No expert matches the requested topic');
    }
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
  return `${content}\n\n${REPLY_INSTRUCTION}`;
}

function toExpert(row: ExpertRow): Expert {
  return { id: row.id, name: row.name, specialty: row.specialty };
}

function isUniqueViolation(error: unknown): error is { code: '23505' } {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}
