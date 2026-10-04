import { isAddress } from '@solana/kit';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ConflictError, InputError, NotFoundError } from '../domain/errors.js';
import type { PaymentConfig } from '../payments/config.js';
import type { ConsultationContext, GeneralBudget, SessionSummary, SessionDetail, StartSessionInput } from './schema.js';
import { startSessionSchema } from './schema.js';

interface SessionRow { id: string; buyer_wallet: string; objective: string; budget_amount: string; max_wait_seconds: number; status: 'active' | 'closed'; created_at: Date }
const nonnegative = (v: bigint) => (v > 0n ? v : 0n).toString();

/** Application authorization, not wallet custody. Every write locks the account
 * before session/call/round locks. Round accounting survives call deletion. */
export class ConsultationService {
  constructor(readonly pool: DatabasePool, readonly config: PaymentConfig,
    private readonly now: () => Date,
    private readonly stopResponses: (client: DatabaseClient, sessionId: string) => Promise<void>) {}

  async lockAccount(client: DatabaseClient, wallet: string): Promise<void> {
    if (!isAddress(wallet)) throw new InputError('BUYER_WALLET_INVALID', 'A valid buyer wallet is required');
    await client.query(`INSERT INTO budget_accounts(scope,buyer_wallet,total_amount) VALUES($1,$2,$3)
      ON CONFLICT(scope,buyer_wallet) DO UPDATE SET total_amount = EXCLUDED.total_amount`, [this.config.budgetScope, wallet, this.config.totalBudget.toString()]);
    // A legacy row is not assigned an asset merely because an operator opened
    // this environment. Only a verified matching on-chain account can bind it.
    const incompatible = await client.query(`SELECT 1 FROM budget_rounds b JOIN call_escrows e ON e.id=b.escrow_id
      WHERE e.buyer_wallet=$1 AND b.scope <> $2 LIMIT 1`, [wallet, this.config.budgetScope]);
    if (incompatible.rowCount) throw new ConflictError('BUDGET_SCOPE_MISMATCH', 'Budget history belongs to another asset or network; reconcile the environment before spending');
  }

  async general(client: DatabaseClient, wallet: string): Promise<GeneralBudget> {
    const rows = await client.query<{ spent: string; reserved: string; review: boolean }>(`WITH rounds AS (
      SELECT b.* FROM budget_rounds b JOIN call_escrows e ON e.id=b.escrow_id WHERE (b.scope=$1 OR b.scope IS NULL) AND e.buyer_wallet=$2
    ), sessions AS (
      SELECT s.id,s.budget_amount,COALESCE(sum(r.amount) FILTER(WHERE r.state='spent'),0) spent
      FROM consultation_sessions s LEFT JOIN rounds r ON r.session_id=s.id
      WHERE s.scope=$1 AND s.buyer_wallet=$2 AND s.status='active' GROUP BY s.id
    ) SELECT COALESCE((SELECT sum(amount) FROM rounds WHERE state='spent'),0)::text spent,
      (COALESCE((SELECT sum(budget_amount-spent) FROM sessions),0) +
       COALESCE((SELECT sum(r.amount) FROM rounds r LEFT JOIN consultation_sessions s ON s.id=r.session_id
         WHERE r.state IN ('reserved','needs_review') AND (s.id IS NULL OR s.status='closed')),0))::text reserved,
      EXISTS(SELECT 1 FROM rounds WHERE state='needs_review') review`, [this.config.budgetScope, wallet]);
    const r = rows.rows[0]!;
    const remaining = this.config.totalBudget - BigInt(r.spent) - BigInt(r.reserved);
    return { totalAmount: this.config.totalBudget.toString(), spentAmount: r.spent, reservedAmount: r.reserved,
      availableAmount: nonnegative(remaining), overcommitted: remaining < 0n, reconciliationRequired: r.review };
  }

  async start(raw: StartSessionInput): Promise<SessionDetail> {
    const parsed = startSessionSchema.safeParse(raw);
    if (!parsed.success) throw new InputError('SESSION_INPUT_INVALID', 'Provide a valid objective, positive integer budget, waiting tolerance and request ID');
    const input = parsed.data;
    return withTransaction(this.pool, async client => {
      await this.lockAccount(client, input.buyerWallet);
      const existing = (await client.query<SessionRow>('SELECT * FROM consultation_sessions WHERE scope=$1 AND buyer_wallet=$2 AND request_id=$3',
        [this.config.budgetScope, input.buyerWallet, input.requestId])).rows[0];
      if (existing) {
        if (existing.objective !== input.objective || existing.budget_amount !== BigInt(input.budgetAmount).toString() || existing.max_wait_seconds !== input.maxWaitSeconds)
          throw new ConflictError('IDEMPOTENCY_CONFLICT', 'The request ID was already used with different session terms');
        return this.detail(client, existing.id);
      }
      const general = await this.general(client, input.buyerWallet);
      if (general.reconciliationRequired) throw new ConflictError('BUDGET_RECONCILIATION_REQUIRED', 'Reconcile historical deposits before authorizing new spending');
      if (BigInt(input.budgetAmount) > BigInt(general.availableAmount))
        throw new ConflictError('GENERAL_BUDGET_EXCEEDED', 'The session budget exceeds the available general authorization');
      const inserted = await client.query<{ id: string }>(`INSERT INTO consultation_sessions(scope,buyer_wallet,request_id,objective,budget_amount,max_wait_seconds,created_at)
        VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`, [this.config.budgetScope, input.buyerWallet, input.requestId, input.objective, input.budgetAmount, input.maxWaitSeconds, this.now()]);
      return this.detail(client, inserted.rows[0]!.id);
    });
  }

  async summary(client: DatabaseClient, id: string): Promise<SessionSummary> {
    const s = (await client.query<SessionRow>('SELECT * FROM consultation_sessions WHERE id=$1 AND scope=$2', [id, this.config.budgetScope])).rows[0];
    if (!s) throw new NotFoundError('SESSION_NOT_FOUND', 'Consultation session not found');
    const totals = (await client.query<{ spent: string; reserved: string }>(`SELECT
      COALESCE(sum(amount) FILTER(WHERE state='spent'),0)::text spent,
      COALESCE(sum(amount) FILTER(WHERE state IN ('reserved','needs_review')),0)::text reserved FROM budget_rounds WHERE session_id=$1`, [id])).rows[0]!;
    return { sessionId: s.id, buyerWallet: s.buyer_wallet, objective: s.objective, status: s.status,
      budgetAmount: s.budget_amount, spentAmount: totals.spent, reservedAmount: totals.reserved,
      availableAmount: s.status === 'closed' ? '0' : nonnegative(BigInt(s.budget_amount) - BigInt(totals.spent) - BigInt(totals.reserved)),
      maxWaitSeconds: s.max_wait_seconds, createdAt: s.created_at.toISOString(),
      waitUntil: new Date(s.created_at.getTime() + s.max_wait_seconds * 1000).toISOString(), general: await this.general(client, s.buyer_wallet) };
  }

  async detail(client: DatabaseClient, id: string): Promise<SessionDetail> {
    const summary = await this.summary(client, id);
    const calls = await client.query<{ callId: string; round: number; status: string; escrow: string }>(`SELECT e.call_id "callId",e.round,e.status,e.escrow_address escrow
      FROM budget_rounds b JOIN call_escrows e ON e.id=b.escrow_id WHERE b.session_id=$1 ORDER BY e.created_at,e.round`, [id]);
    return { ...summary, calls: calls.rows };
  }

  async get(id: string, close = false): Promise<SessionDetail> {
    return withTransaction(this.pool, async client => {
      const s = (await client.query<SessionRow>('SELECT * FROM consultation_sessions WHERE id=$1 AND scope=$2', [id, this.config.budgetScope])).rows[0];
      if (!s) throw new NotFoundError('SESSION_NOT_FOUND', 'Consultation session not found');
      await this.lockAccount(client, s.buyer_wallet);
      if (close) {
        await client.query("UPDATE consultation_sessions SET status='closed' WHERE id=$1", [id]);
        await this.stopResponses(client, id);
      }
      return this.detail(client, id);
    });
  }

  async authorizeRound(client: DatabaseClient, wallet: string, sessionId: string | undefined): Promise<SessionSummary> {
    if (!sessionId) throw new InputError('SESSION_REQUIRED', 'Authorize a consultation session before opening a paid round');
    const s = await this.summary(client, sessionId);
    if (s.buyerWallet !== wallet) throw new ConflictError('SESSION_BUYER_MISMATCH', 'The session belongs to another buyer');
    if (s.status !== 'active') throw new ConflictError('SESSION_CLOSED', 'This session no longer authorizes spending');
    if (this.now() >= new Date(s.waitUntil)) throw new ConflictError('SESSION_WAIT_EXPIRED', 'The session time allowance has ended; resume with a newly authorized session');
    if (s.general.overcommitted || s.general.reconciliationRequired)
      throw new ConflictError('GENERAL_BUDGET_UNAVAILABLE', 'General spending is blocked until budget commitments are reconciled');
    if (this.config.fundAmount + this.config.feeAmount > BigInt(s.availableAmount))
      throw new ConflictError('SESSION_BUDGET_EXCEEDED', 'The session does not have enough authorization for another paid round');
    return s;
  }
}

export async function consultationContext(pool: DatabasePool, consultations?: ConsultationService, wallet?: string): Promise<ConsultationContext> {
  return withTransaction(pool, async client => {
    if (consultations && wallet) await consultations.lockAccount(client, wallet);
    const experts = await client.query<{ id: string; name: string; specialty: string; available: boolean; paymentReady: boolean }>(`SELECT e.id,e.name,e.specialty,
      NOT EXISTS(SELECT 1 FROM calls c WHERE c.expert_id=e.id AND c.status IN ('open','awaiting_deposit')) available,
      (e.wallet_address IS NOT NULL) "paymentReady" FROM experts e ORDER BY e.specialty,e.name,e.id`);
    const c = consultations?.config;
    const sessionRows = consultations && wallet ? (await client.query<{ sessionId: string; objective: string; status: 'active' | 'closed'; created_at: Date; max_wait_seconds: number }>(`SELECT s.id "sessionId",s.objective,s.status,s.created_at,s.max_wait_seconds
      FROM consultation_sessions s WHERE s.scope=$1 AND s.buyer_wallet=$2 AND
      (s.status='active' OR EXISTS(SELECT 1 FROM budget_rounds b WHERE b.session_id=s.id AND b.state IN ('reserved','needs_review')))
      ORDER BY s.created_at`, [consultations.config.budgetScope, wallet])).rows : [];
    const sessions = sessionRows.map(s => ({ sessionId: s.sessionId, objective: s.objective, status: s.status,
      waitUntil: new Date(s.created_at.getTime()+s.max_wait_seconds*1000).toISOString() }));
    return { paymentsEnabled: Boolean(c), buyerWallet: wallet ?? null,
      sessions,
      budget: consultations && wallet ? await consultations.general(client, wallet) : null,
      experts: experts.rows, pricing: c ? { fundAmount: c.fundAmount.toString(), feeAmount: c.feeAmount.toString(), totalAmount: (c.fundAmount+c.feeAmount).toString(), decimals: 6, unit: 'paid_round', currency: 'devnet_test_token', fixed: true } : null,
      timing: c ? { responseWindowSeconds: c.responseTimeoutMs/1000, maxDispatchAttempts: c.maxDispatchAttempts, depositWindowSeconds: c.depositWindowMs/1000, settleGraceSeconds: c.settleGraceMs/1000, humanPollSeconds: 30, settlementPollSeconds: 5 } : null,
      solCosts: { includedInTokenBudget: false, escrowRentLamports: null, vaultRentLamports: null, networkFeeLamports: null,
        description: 'Network fees and account rent require separate SOL funding. Null estimates mean not measured; network fees are computed during deposit simulation. The token budget does not cap SOL spending.' } };
  });
}
