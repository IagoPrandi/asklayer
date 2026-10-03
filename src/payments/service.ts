import { isAddress } from '@solana/kit';
import type { QueryResultRow } from 'pg';
import { ConflictError, InputError } from '../domain/errors.js';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ExpertMessenger } from '../telegram/client.js';
import type { PaymentConfig } from './config.js';
import type { PaymentGateway, PaymentQuote } from './gateway.js';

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
}
export interface PaymentSummary {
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
}
export class PaymentService {
  constructor(
    private readonly pool: DatabasePool,
    private readonly messenger: ExpertMessenger,
    readonly config: PaymentConfig,
    private readonly gateway: PaymentGateway,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async reserve(
    client: DatabaseClient,
    input: {
      callId: string;
      questionMessageId: string;
      buyerWallet?: string;
      expertWallet: string | null;
    },
  ): Promise<PaymentSummary> {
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
    const now = this.now();
    const expires = new Date(now.getTime() + this.config.depositWindowMs);
    const deadline = new Date(
      expires.getTime() +
        this.config.responseTimeoutMs * this.config.maxDispatchAttempts,
    );
    const quote: PaymentQuote = {
      callId: input.callId,
      round: 1,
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
         deadline_at,deposit_expires_at,max_dispatch_attempts)
        VALUES ($1,1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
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
        ],
      );
      return summarize(result.rows[0]!);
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
    return readPaymentSummary(client, callId);
  }

  async lockRound(
    client: DatabaseClient,
    callId: string,
  ): Promise<RoundRow | undefined> {
    const result = await client.query<RoundRow>(
      'SELECT * FROM call_escrows WHERE call_id = $1 ORDER BY round DESC LIMIT 1 FOR UPDATE',
      [callId],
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
    await this.locked(callId, async (client, round) => {
      if (round.status !== 'awaiting_deposit') return;
      const observed = await this.gateway.read(
        quoteFor(round),
        round.escrow_address,
      );
      if (observed.status !== 'open')
        throw new ConflictError(
          'DEPOSIT_NOT_VERIFIED',
          'The escrow deposit has not been verified',
        );
      await client.query(
        'UPDATE call_escrows SET open_tx_signature = $2 WHERE id = $1',
        [round.id, signature],
      );
      if (this.now() > round.deposit_expires_at) {
        await this.transition(client, round, 'refunding');
        return;
      }
      await this.dispatch(client, round);
    });
  }

  /** Retry with the expected attempt makes duplicate worker delivery a no-op. */
  async retryDispatch(callId: string, expectedAttempt: number): Promise<void> {
    await this.locked(callId, async (client, round) => {
      if (
        round.status !== 'funded' ||
        round.dispatch_attempt !== expectedAttempt ||
        !round.response_deadline_at ||
        this.now() <= round.response_deadline_at
      )
        return;
      if (round.dispatch_attempt < round.max_dispatch_attempts)
        await this.dispatch(client, round);
      else await this.transition(client, round, 'refunding');
    });
  }

  /** One durable reconciliation step. M4 will schedule and implement the real gateway. */
  async advance(callId: string): Promise<void> {
    await this.locked(callId, async (client, round) => {
      if (['settled', 'refunded', 'unfunded_expired'].includes(round.status))
        return;
      if (round.next_attempt_at && this.now() < round.next_attempt_at) return;
      let observed;
      try {
        observed = await this.gateway.read(
          quoteFor(round),
          round.escrow_address,
        );
      } catch {
        await this.failure(client, round, 'PAYMENT_READ_FAILED');
        return;
      }
      if (observed.status === 'settled') {
        if (!observed.finalized) return;
        if (
          round.status !== 'settling' ||
          observed.payouts.length !== 1 ||
          observed.payouts[0]!.wallet !== round.expert_wallet ||
          observed.payouts[0]!.amount !== BigInt(round.fund_amount)
        ) {
          await this.failure(client, round, 'SETTLEMENT_MISMATCH');
          return;
        }
        const answer = await client.query<{ id: string }>(
          `SELECT id FROM messages WHERE call_id = $1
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
        await client.query(
          "UPDATE calls SET status = 'answered', pending_message_id = NULL WHERE id = $1",
          [callId],
        );
        return;
      }
      if (observed.status === 'refunded') {
        if (!observed.finalized) return;
        await client.query(
          "UPDATE call_escrows SET status = 'refunded', refund_tx_signature = $2, updated_at = now() WHERE id = $1",
          [round.id, observed.signature],
        );
        await this.restoreCall(client, round);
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
      if (
        round.status === 'funded' &&
        round.response_deadline_at &&
        this.now() > round.response_deadline_at
      ) {
        if (round.dispatch_attempt < round.max_dispatch_attempts)
          await this.dispatch(client, round);
        else await this.transition(client, round, 'refunding');
        return;
      }
      if (round.status === 'settle_failed') {
        await this.transition(client, round, 'refunding');
        return;
      }
      if (observed.status !== 'open') return;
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
        } catch {
          await this.failure(client, round, 'SETTLEMENT_FAILED');
        }
      } else if (round.status === 'refunding') {
        try {
          await this.gateway.refund(quoteFor(round), round.escrow_address);
        } catch {
          await this.failure(client, round, 'REFUND_FAILED');
        }
      }
    });
  }

  private async locked(
    callId: string,
    operation: (client: DatabaseClient, round: RoundRow) => Promise<void>,
  ): Promise<void> {
    await withTransaction(this.pool, async (client) => {
      const call = await client.query(
        'SELECT id FROM calls WHERE id = $1 FOR UPDATE SKIP LOCKED',
        [callId],
      );
      if (!call.rowCount) return;
      const round = await this.lockRound(client, callId);
      if (round) await operation(client, round);
    });
  }
  private async transition(
    client: DatabaseClient,
    round: RoundRow,
    status: RoundStatus,
  ): Promise<void> {
    await client.query(
      'UPDATE call_escrows SET status = $2, next_attempt_at = NULL, updated_at = now() WHERE id = $1',
      [round.id, status],
    );
  }
  private async restoreCall(
    client: DatabaseClient,
    round: RoundRow,
  ): Promise<void> {
    await client.query(
      'UPDATE calls SET status = $2, pending_message_id = NULL WHERE id = $1',
      [round.call_id, round.round === 1 ? 'closed' : 'answered'],
    );
  }
  private async failure(
    client: DatabaseClient,
    round: RoundRow,
    code: string,
  ): Promise<void> {
    await client.query(
      'UPDATE call_escrows SET last_error = $2, next_attempt_at = $3, updated_at = now() WHERE id = $1',
      [
        round.id,
        code,
        new Date(this.now().getTime() + this.config.retryBackoffMs),
      ],
    );
  }
  private async dispatch(
    client: DatabaseClient,
    round: RoundRow,
  ): Promise<void> {
    if (
      this.now().getTime() + this.config.responseTimeoutMs >
      round.deadline_at.getTime() + this.config.settleGraceMs
    ) {
      await this.transition(client, round, 'refunding');
      await this.failure(client, round, 'RESPONSE_WINDOW_UNAVAILABLE');
      return;
    }
    const info = await client.query<{
      expert_id: string;
      telegram_user_id: string;
      content: string;
    }>(
      `SELECT c.expert_id,e.telegram_user_id,m.content
      FROM calls c JOIN experts e ON e.id = c.expert_id JOIN messages m ON m.id = $2 WHERE c.id = $1`,
      [round.call_id, round.question_message_id],
    );
    const row = info.rows[0]!;
    const attempt = round.dispatch_attempt + 1;
    let messageId;
    try {
      messageId = await this.messenger.sendMessage(
        row.telegram_user_id,
        `${attempt > 1 ? 'Reminder: this question is still open.\n\n' : ''}${row.content}\n\nTo answer, use Reply directly on this message. Standalone messages are not recorded.`,
      );
    } catch {
      await this.transition(client, round, 'refunding');
      await this.failure(client, round, 'DISPATCH_FAILED');
      return;
    }
    const sentAt = this.now();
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
  }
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
  return {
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
  };
}

export async function readPaymentSummary(
  client: DatabaseClient,
  callId: string,
): Promise<PaymentSummary | undefined> {
  const result = await client.query<RoundRow>(
    'SELECT * FROM call_escrows WHERE call_id = $1 ORDER BY round DESC LIMIT 1',
    [callId],
  );
  return result.rows[0] ? summarize(result.rows[0]) : undefined;
}
