import { freeQuestionEnvelope, paidQuestionEnvelope } from '../src/interactions/privacy.js';
import { syntheticPrivacy, createTestPaymentService } from './helpers/privacy.js';
import { randomUUID, createHash } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { beforeAll, beforeEach, afterAll, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { CallService } from '../src/services/call-service.js';
import type { PaymentService, RoundRow } from '../src/payments/service.js';
import { PaymentGatewayError } from '../src/payments/solana-gateway.js';
import type {
  PaymentGateway,
  PaymentObservation,
  PaymentQuote,
} from '../src/payments/gateway.js';
import type { PaymentConfig } from '../src/payments/config.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { HttpAskHumanApi } from '../src/mcp/api-client.js';
import type { BuyerPaymentSigner } from '../src/solana/buyer.js';
import type { ExpertMessenger } from '../src/telegram/client.js';

const buyer = '11111111111111111111111111111112';
const expertWallet = '11111111111111111111111111111113';
const secret = 'payment_webhook_secret_123';
const config: PaymentConfig = {
  totalBudget: 9_223_372_036_854_775_807n, budgetScope: 'test:payments',
  fundAmount: 5n,
  feeAmount: 1n,
  depositWindowMs: 120000,
  responseTimeoutMs: 900000,
  maxDispatchAttempts: 2,
  settleGraceMs: 300000,
  maxSettleAttempts: 2,
  retryBackoffMs: 1000,
};
// Test-only fake: never imported by src or selected from environment configuration.
class FakePaymentGateway implements PaymentGateway {
  cannotLand = true;
  readonly cluster = 'devnet' as const;
  state: PaymentObservation = { status: 'absent' };
  settlements = 0;
  refunds = 0;
  failRead = false;
  failSettle = false;
  finalized = true;
  failAfterSubmission = false;
  failRefund = false;
  async deriveEscrow(quote: PaymentQuote): Promise<string> {
    return await Promise.resolve(
      getAddressDecoder().decode(
        createHash('sha256').update(`${quote.callId}:${quote.round}`).digest(),
      ),
    );
  }
  async depositCannotLand(): Promise<boolean> { return await Promise.resolve(this.cannotLand); }
  async read(_quote: PaymentQuote, _escrowAddress: string): Promise<PaymentObservation> {
    void _quote; void _escrowAddress;
    if (this.failRead) throw new Error('RPC secret must never appear');
    return await Promise.resolve(this.state);
  }
  async settle(quote: PaymentQuote): Promise<void> {
    await Promise.resolve();
    this.settlements++;
    if (this.failSettle) throw new Error('Private answer / RPC secret');
    this.state = {
      status: 'settled',
      finalized: this.finalized,
      signature: 'settle-signature',
      payouts: [{ wallet: quote.expertWallet, amount: quote.fundAmount }],
    };
    if (this.failAfterSubmission)
      throw new Error('Process failed after submission');
  }
  async refund(): Promise<void> {
    await Promise.resolve();
    this.refunds++;
    if (this.failRefund) throw new Error('Refund provider credential');
    this.state = {
      status: 'refunded',
      finalized: true,
      signature: 'refund-signature',
    };
  }
}
class FakeMessenger implements ExpertMessenger {
  deliveries: { id: number; content: string }[] = [];
  notices: string[] = [];
  fail = false;
  failNotice = false;
  async sendMessage(_user: string, content: string): Promise<number> {
    await Promise.resolve();
    if (this.fail) throw new Error('Telegram send failed');
    const id = 100 + this.deliveries.length;
    this.deliveries.push({ id, content });
    return id;
  }
  async sendNotice(_user: string, content: string): Promise<void> {
    await Promise.resolve();
    if (this.failNotice) throw new Error('Telegram credential / private answer');
    this.notices.push(content);
  }
}
let pool: DatabasePool;
let app: FastifyInstance;
let url: string;
let payments: PaymentService;
let calls: CallService;
let gateway: FakePaymentGateway;
let messenger: FakeMessenger;
let now: Date;
let expertId: string;
let sessionId: string;
const privateAnswer = 'PRIVATE_HELD_CONTENT_abcdefghijklmnopqrstuvwxyz';
beforeAll(async () => {
  const databaseUrl = process.env.TEST_DATABASE_URL;
  if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
    throw new Error('A _test database is required');
  pool = createPool(databaseUrl);
  await runMigrations(pool);
});
beforeEach(async () => {
  if (app) await app.close();
  await pool.query(
    'TRUNCATE budget_accounts, consultation_sessions, budget_rounds, telegram_updates, telegram_messages, messages, calls, experts CASCADE',
  );
  now = new Date('2026-10-02T12:00:00Z');
  gateway = new FakePaymentGateway();
  messenger = new FakeMessenger();
  payments = createTestPaymentService(pool, messenger, config, gateway, () => now);
  calls = new CallService(pool, messenger, payments);
  sessionId = (await payments.consultations.start({ buyerWallet: buyer, requestId: randomUUID(), objective: 'Test research', budgetAmount: config.totalBudget.toString(), maxWaitSeconds: 86400 })).sessionId;
  app = buildApp({ privacy: syntheticPrivacy,
    pool,
    payments,
    telegram: { messenger, webhookSecret: secret },
  });
  url = await app.listen({ host: '127.0.0.1', port: 0 });
  expertId = (
    await pool.query<{ id: string }>(
      `INSERT INTO experts(name,specialty,telegram_user_id,wallet_address)
    VALUES ('Paid expert','Research',12345,$1) RETURNING id`,
      [expertWallet],
    )
  ).rows[0]!.id;
});
afterAll(async () => {
  if (app) await app.close();
  if (pool) await pool.end();
});
async function create() {
  return calls.createCall({
    expertId,
    question: 'Question?',
    topic: 'Research',
    buyerWallet: buyer, sessionId, requestId: randomUUID(),
  });
}
async function funded() {
  const call = await create();
  gateway.state = { status: 'open' };
  await payments.confirmDeposit(call.callId, 'deposit-signature');
  return call;
}
async function reply(
  callId: string,
  receivedAt = now,
  messageId = 100,
  updateId = 1,
) {
  void callId;
  return calls.recordTelegramReply({
    updateId,
    telegramUserId: '12345',
    replyToMessageId: messageId,
    content: privateAnswer,
    receivedAt,
  });
}
function move(ms: number) {
  now = new Date(now.getTime() + ms);
}

describe('persistent consultation budgets', () => {
  async function setup(total = 18n) {
    await payments.consultations.get(sessionId, true);
    payments = createTestPaymentService(pool, messenger, { ...config, totalBudget: total }, gateway, () => now);
    calls = new CallService(pool, messenger, payments);
    await app.close();
    app = buildApp({ privacy: syntheticPrivacy, pool, payments, telegram: { messenger, webhookSecret: secret } });
    url = await app.listen({ host: '127.0.0.1', port: 0 });
  }
  async function authorize(amount = '12', seconds = 3600) {
    const s = await payments.consultations.start({ buyerWallet: buyer, objective: 'Sector research', budgetAmount: amount, maxWaitSeconds: seconds, requestId: randomUUID() });
    sessionId = s.sessionId;
    return s;
  }
  async function settle() {
    const call = await funded();
    await reply(call.callId);
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    gateway.state = { status: 'absent' };
    return call;
  }

  it('reserves a user budget without creating an escrow, and serializes competing session allocations', async () => {
    await setup(12n);
    const outcomes = await Promise.allSettled([authorize('9'), authorize('9')]);
    expect(outcomes.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'GENERAL_BUDGET_EXCEEDED' } });
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(0);
    expect(messenger.deliveries).toHaveLength(0);
  });

  it('uses the same session for initial, follow-up and new calls, stopping before overspending', async () => {
    await setup(18n);
    await authorize('12');
    const first = await settle();
    expect((await payments.consultations.get(sessionId)).spentAmount).toBe('6');
    const follow = await calls.addUserMessage(first.callId, 'Clarify the evidence', buyer, { sessionId, requestId: randomUUID() });
    expect(follow.payment?.sessionBudget).toMatchObject({ spentAmount: '6', reservedAmount: '6', availableAmount: '0' });
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(first.callId, 'second-deposit');
    await reply(first.callId, now, 101, 2);
    await payments.advance(first.callId); move(1001); await payments.advance(first.callId);
    gateway.state = { status: 'absent' };
    await expect(create()).rejects.toMatchObject({ code: 'SESSION_BUDGET_EXCEEDED' });
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(2);
    const closed = await payments.consultations.get(sessionId, true);
    expect(closed.general).toMatchObject({ spentAmount: '12', reservedAmount: '0', availableAmount: '6' });
    await authorize('6');
    expect((await create()).payment?.sessionBudget).toMatchObject({ reservedAmount: '6', general: { spentAmount: '12', availableAmount: '0' } });
  });

  it('keeps finalized costs across restart and adds authorization without resetting history', async () => {
    await setup(12n); await authorize('6'); await settle();
    await payments.consultations.get(sessionId, true);
    await setup(18n);
    const next = await authorize('12');
    expect(next.general).toMatchObject({ totalAmount: '18', spentAmount: '6', reservedAmount: '12', availableAmount: '0' });
    await payments.consultations.get(sessionId, true);
    expect((await calls.getConsultationContext(buyer)).budget).toMatchObject({ spentAmount: '6', availableAmount: '12' });
  });

  it('blocks new deposits after lowering the ceiling but still finalizes existing work', async () => {
    await setup(18n); await authorize('12');
    const call = await funded(); await reply(call.callId);
    payments = createTestPaymentService(pool, messenger, { ...config, totalBudget: 5n }, gateway, () => now);
    calls = new CallService(pool, messenger, payments);
    expect((await calls.getConsultationContext(buyer)).budget?.overcommitted).toBe(true);
    await expect(payments.registerDepositIntent(call.callId, { round: 1, signature: '1'.repeat(64), lastValidBlockHeight: '100' })).rejects.toMatchObject({ code: 'PAYMENT_QUOTE_EXPIRED' });
    await payments.advance(call.callId); move(1001); await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).spentAmount).toBe('6');
    await expect(create()).rejects.toMatchObject({ code: 'GENERAL_BUDGET_UNAVAILABLE' });
  });

  it('ends a session without releasing a possibly sent deposit and reconciles a late deposit', async () => {
    await setup(12n); await authorize('12');
    const call = await create();
    const intent = { round: 1, signature: '1'.repeat(64), lastValidBlockHeight: '100' };
    await payments.registerDepositIntent(call.callId, intent);
    await payments.registerDepositIntent(call.callId, intent);
    await expect(payments.registerDepositIntent(call.callId, { ...intent, signature: '2'.repeat(64) })).rejects.toMatchObject({ code: 'DEPOSIT_INTENT_EXISTS' });
    const closed = await payments.consultations.get(sessionId, true);
    expect(closed.general).toMatchObject({ reservedAmount: '6', availableAmount: '6' });
    await expect(create()).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
    gateway.cannotLand = false; move(config.depositWindowMs+1);
    await payments.advance(call.callId); await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).general.reservedAmount).toBe('6');
    gateway.state = { status: 'open' }; await payments.advance(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    await payments.advance(call.callId); await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).general).toMatchObject({ reservedAmount: '0', availableAmount: '12', spentAmount: '0' });
  });

  it('retains refund reservations until finality and releases proven unused rounds', async () => {
    await setup(12n); await authorize('6');
    const call = await create(); gateway.cannotLand = false;
    move(config.depositWindowMs+1); await payments.advance(call.callId); await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('6');
    gateway.state = { status: 'refunded', signature: 'refund', finalized: false };
    await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('6');
    gateway.state = { status: 'refunded', signature: 'refund', finalized: true };
    await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).availableAmount).toBe('6');
    const next = await create(); gateway.state = { status: 'absent' };
    move(config.depositWindowMs+1); await payments.advance(next.callId);
    gateway.cannotLand = true; await payments.advance(next.callId);
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('0');
  });

  it('preserves exact operation identity and refuses conflicting retries', async () => {
    await setup();
    const input = { buyerWallet: buyer, objective: 'Research', budgetAmount: '12', maxWaitSeconds: 3600, requestId: randomUUID() };
    const first = await payments.consultations.start(input);
    expect((await payments.consultations.start(input)).sessionId).toBe(first.sessionId);
    await expect(payments.consultations.start({ ...input, budgetAmount: '6' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    const request = { buyerWallet: buyer, sessionId: first.sessionId, requestId: randomUUID(), topic: 'Research', question: 'Which constraints?', expertId };
    const quoted = await calls.createCall(request);
    expect((await calls.createCall(request)).callId).toBe(quoted.callId);
    await expect(calls.createCall({ ...request, question: 'Another question?' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(1);
  });

  it('discovers exact prices and specialists, supports independent selection and exposes sessions for resumption', async () => {
    await setup(); await authorize('6');
    const other = (await pool.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES('Another expert','Research',67890,$1) RETURNING id", [expertWallet])).rows[0]!.id;
    const context = await calls.getConsultationContext(buyer);
    expect(context.pricing).toMatchObject({ fundAmount: '5', feeAmount: '1', totalAmount: '6', fixed: true });
    expect(context.timing).toMatchObject({ responseWindowSeconds: 900, maxDispatchAttempts: 2, humanPollSeconds: 30, settlementPollSeconds: 5 });
    expect(context.solCosts.includedInTokenBudget).toBe(false);
    expect(context.sessions.map(s => s.sessionId)).toContain(sessionId);
    // Anonymous by default, charging on with a wallet: paid and payment-ready.
    expect(context.experts.map(({ id, identity, billing, paymentReady }) => ({ id, identity, billing, paymentReady })).sort((a, b) => a.id.localeCompare(b.id)))
      .toEqual([expertId, other].sort().map(id => ({ id, identity: 'hidden', billing: { mode: 'paid' }, paymentReady: true })));
    expect(JSON.stringify(context)).not.toMatch(/Paid expert|Another expert/);
    const call = await calls.createCall({ question: 'Independent perspective?', topic: 'Research', expertId: other, buyerWallet: buyer, sessionId, requestId: randomUUID() });
    expect(call.expert).toStrictEqual({ id: other, alias: call.expert.alias, specialty: 'Research', identity: 'hidden' });
    const before = await pool.query('SELECT delivered_to_agent FROM messages');
    await payments.consultations.get(sessionId);
    expect((await pool.query('SELECT delivered_to_agent FROM messages')).rows).toEqual(before.rows);
  });

  it('blocks incompatible or inconclusive imported history until verified', async () => {
    await setup(); await authorize('6'); const call = await settle();
    await payments.consultations.get(sessionId, true);
    await pool.query("UPDATE budget_rounds SET session_id=NULL,scope=NULL,state='needs_review' WHERE escrow_id=(SELECT id FROM call_escrows WHERE call_id=$1)", [call.callId]);
    expect((await calls.getConsultationContext(buyer)).budget?.reconciliationRequired).toBe(true);
    await expect(authorize('6')).rejects.toMatchObject({ code: 'BUDGET_RECONCILIATION_REQUIRED' });
    gateway.state = { status: 'settled', finalized: true, signature: 'verified', payouts: [{ wallet: expertWallet, amount: 5n }] };
    await payments.runBatch();
    expect((await calls.getConsultationContext(buyer)).budget).toMatchObject({ reconciliationRequired: false, spentAmount: '6' });
    await pool.query("UPDATE budget_rounds SET scope='another:asset'");
    await expect(calls.getConsultationContext(buyer)).rejects.toMatchObject({ code: 'BUDGET_SCOPE_MISMATCH' });
  });

  it('never infers a legacy asset scope or zero cost from absence on the configured chain', async () => {
    await setup(); await authorize('6'); const call = await create();
    await pool.query("UPDATE budget_rounds SET scope=NULL,session_id=NULL,state='needs_review'");
    await pool.query("UPDATE call_escrows SET status='unfunded_expired' WHERE call_id=$1", [call.callId]);
    gateway.cannotLand = true; gateway.state = { status: 'absent' };
    await payments.runBatch();
    const history = (await pool.query<{ scope: string | null; state: string }>('SELECT scope,state FROM budget_rounds')).rows[0];
    expect(history).toEqual({ scope: null, state: 'needs_review' });
    expect((await calls.getConsultationContext(buyer)).budget?.reconciliationRequired).toBe(true);
    await expect(authorize('6')).rejects.toMatchObject({ code: 'BUDGET_RECONCILIATION_REQUIRED' });
  });

  it('uses an explicit waiting allowance and refuses new rounds after it expires', async () => {
    await setup(); await authorize('12', 1); move(1001);
    await expect(create()).rejects.toMatchObject({ code: 'SESSION_WAIT_EXPIRED' });
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(0);
  });

  it('reconciles an expired older round without clearing the newer follow-up question', async () => {
    await setup(18n); await authorize('18');
    const call = await settle();
    const second = await calls.addUserMessage(call.callId, 'Second question', buyer, { sessionId, requestId: randomUUID() });
    gateway.cannotLand = false; move(config.depositWindowMs+1); await payments.advance(call.callId);
    const third = await calls.addUserMessage(call.callId, 'Third question', buyer, { sessionId, requestId: randomUUID() });
    gateway.read = async (_quote, escrow) => await Promise.resolve(escrow === second.payment!.escrow
      ? { status: 'refunded', finalized: true, signature: 'older-refund' } : { status: 'absent' });
    await payments.runBatch();
    const current = (await pool.query<{ status: string; pending_message_id: string }>('SELECT status,pending_message_id FROM calls WHERE id=$1', [call.callId])).rows[0];
    expect(current).toEqual({ status: 'awaiting_deposit', pending_message_id: third.messageId });
    expect((await payments.consultations.get(sessionId))).toMatchObject({ spentAmount: '6', reservedAmount: '6', availableAmount: '6' });
  });

  it('keeps a persisted deposit across a lost HTTP acknowledgement and never deposits twice on retry', async () => {
    await setup(12n);
    let deposits = 0;
    const signature = '1'.repeat(64);
    const signer: BuyerPaymentSigner = {
      wallet: buyer, totalBudget: 12n, explorerUrl: () => null,
      deposit: async (_callId, _quote, register) => {
        await register(signature, '100'); deposits++; gateway.state = { status: 'open' }; return signature;
      },
    };
    const api = new HttpAskHumanApi({ baseUrl: url, buyer: signer, fetchImplementation: async (input, init) => {
      if (new URL(input instanceof Request ? input.url : input.toString()).pathname.endsWith('/payment'))
        throw new Error('Synthetic lost acknowledgement');
      return fetch(input, init);
    } });
    const s = await api.startSession({ requestId: randomUUID(), objective: 'One focused research question', budgetAmount: '6', maxWaitSeconds: 3600 });
    const options = { sessionId: s.sessionId, requestId: randomUUID(), expertId };
    await expect(api.askExpert('Which constraint matters most?', 'Research', options)).rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE', recovery: { depositSignature: signature } });
    await expect(api.askExpert('Which constraint matters most?', 'Research', options)).rejects.toMatchObject({ code: 'DEPOSIT_INTENT_EXISTS' });
    expect(deposits).toBe(1);
    const callId = (await api.getSession(s.sessionId)).calls[0]!.callId;
    await createTestPaymentService(pool, messenger, { ...config, totalBudget: 12n }, gateway, () => now).advance(callId);
    expect(await api.askExpert('Which constraint matters most?', 'Research', options)).toMatchObject({ callId, status: 'open', payment: { depositSignature: signature } });
    expect(deposits).toBe(1);
    expect((await pool.query('SELECT * FROM budget_rounds')).rowCount).toBe(1);
  });

  it('validates session API inputs and refuses an unavailable specialty without creating paid work', async () => {
    await setup();
    const response = await app.inject({ method: 'POST', url: '/sessions', payload: { buyerWallet: buyer,
      requestId: randomUUID(), objective: 'Research', budgetAmount: '1.5', maxWaitSeconds: 60 } });
    expect(response.statusCode).toBe(400);
    await authorize('6');
    await expect(calls.createCall({ question: 'Medical guidance?', topic: 'Medicine', buyerWallet: buyer,
      sessionId, requestId: randomUUID() })).rejects.toMatchObject({ code: 'EXPERT_NOT_FOUND' });
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('0');
    expect(messenger.deliveries).toHaveLength(0);
  });
});
async function row(callId: string) {
  return (
    await pool.query<RoundRow & { last_error: string | null }>(
      'SELECT * FROM call_escrows WHERE call_id = $1',
      [callId],
    )
  ).rows[0]!;
}

describe('early response interruption', () => {
  it('stops a funded round before its deadline without a reminder or premature budget release', async () => {
    const call = await funded();
    const deadline = (await row(call.callId)).response_deadline_at!;
    expect(now.getTime()).toBeLessThan(deadline.getTime());
    const api = new HttpAskHumanApi({ baseUrl: url });
    expect(await api.stopResponses(call.callId)).toMatchObject({ status: 'closed', payment: {
      status: 'refunding', error: { code: 'RESPONSE_PERIOD_STOPPED' }, sessionBudget: { reservedAmount: '6' },
    } });
    await api.stopResponses(call.callId);
    expect(messenger.notices.filter(n => n.includes('ended the response period early'))).toHaveLength(1);
    expect(gateway.refunds).toBe(0);
    expect(await reply(call.callId)).toBe('ignored_payment_round');
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    expect(messenger.deliveries).toHaveLength(1);
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    gateway.state = { status: 'refunded', signature: 'independent-refund', finalized: false };
    await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('6');
    gateway.state = { status: 'refunded', signature: 'independent-refund', finalized: true };
    await payments.advance(call.callId);
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('0');
  });

  it('ends session response collection through MCP, preserving pending commitments', async () => {
    const call = await funded();
    const client = new Client({ name: 'early-end', version: '1.0.0' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)) as Transport);
      const ended = await client.callTool({ name: 'end_session', arguments: { sessionId } });
      expect(ended.isError).not.toBe(true);
      expect(ended.structuredContent).toMatchObject({ status: 'closed', reservedAmount: '6', calls: [{ status: 'refunding' }] });
      expect((await payments.getSummary(call.callId)).status).toBe('refunding');
      await expect(create()).rejects.toMatchObject({ code: 'SESSION_CLOSED' });
      expect(await reply(call.callId)).toBe('ignored_payment_round');
      await payments.endSession(sessionId);
      expect(messenger.notices.filter(n => n.includes('ended the response period early'))).toHaveLength(1);
    } finally { await client.close(); }
  });

  it('retires an unfunded quote and refunds a late deposit without dispatching a question', async () => {
    const call = await create();
    await payments.registerDepositIntent(call.callId, { round: 1, signature: '1'.repeat(64), lastValidBlockHeight: '100' });
    await new HttpAskHumanApi({ baseUrl: url }).endSession(sessionId);
    expect((await payments.getSummary(call.callId))).toMatchObject({ status: 'unfunded_expired', error: { code: 'RESPONSE_PERIOD_STOPPED' } });
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('6');
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(call.callId, 'late-deposit');
    await payments.advance(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    expect(messenger.deliveries).toEqual([]);
    expect(gateway.settlements).toBe(0);
  });

  it('preserves an answer accepted before session interruption until finalized settlement', async () => {
    const call = await funded();
    expect(await reply(call.callId)).toBe('accepted');
    await app.inject({ method: 'POST', url: `/sessions/${sessionId}/end` });
    await calls.stopResponses(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('settling');
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    await payments.advance(call.callId); move(1001); await payments.advance(call.callId);
    expect(now.getTime()).toBeLessThan((await row(call.callId)).response_deadline_at!.getTime());
    expect((await calls.getCall(call.callId)).messages).toMatchObject([{ content: privateAnswer }]);
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    expect((await payments.consultations.get(sessionId)).spentAmount).toBe('6');
    expect(gateway.refunds).toBe(0);
  });

  it('serializes a reply racing with interruption without losing an accepted answer', async () => {
    const call = await funded();
    const [outcome] = await Promise.all([reply(call.callId), payments.endSession(sessionId)]);
    const answerCount = (await pool.query("SELECT 1 FROM messages WHERE call_id=$1 AND author='expert'", [call.callId])).rowCount;
    if (outcome === 'accepted') {
      expect((await payments.getSummary(call.callId)).status).toBe('settling');
      expect(answerCount).toBe(1);
    } else {
      expect(outcome).toBe('ignored_payment_round');
      expect((await payments.getSummary(call.callId)).status).toBe('refunding');
      expect(answerCount).toBe(0);
    }
    expect((await payments.consultations.get(sessionId)).reservedAmount).toBe('6');
  });

  it('does not stop a newer follow-up financed by another session when ending the old session again', async () => {
    const call = await funded();
    await reply(call.callId);
    await payments.advance(call.callId); move(1001); await payments.advance(call.callId);
    await payments.endSession(sessionId);
    const oldSession = sessionId;
    sessionId = (await payments.consultations.start({ buyerWallet: buyer, requestId: randomUUID(), objective: 'Follow-up research', budgetAmount: '6', maxWaitSeconds: 3600 })).sessionId;
    await calls.addUserMessage(call.callId, 'More detail?', buyer, { sessionId, requestId: randomUUID() });
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(call.callId, 'followup-deposit');
    await payments.endSession(oldSession);
    expect((await payments.getSummary(call.callId))).toMatchObject({ status: 'funded', sessionId });
    const stopped = await calls.stopResponses(call.callId);
    expect(stopped).toMatchObject({ status: 'answered', payment: { status: 'refunding', round: 2 } });
    expect((await calls.getCall(call.callId)).messages).toMatchObject([{ round: 1, content: privateAnswer }]);
    expect(await reply(call.callId, now, 101, 2)).toBe('ignored_payment_round');
    expect((await pool.query('SELECT 1 FROM payouts')).rowCount).toBe(1);
  });

  it('retains the stop when its Telegram notice fails and never repeats an uncertain notice', async () => {
    const call = await funded();
    messenger.failNotice = true;
    const result = await app.inject({ method: 'POST', url: `/calls/${call.callId}/stop-responses` });
    expect(result.statusCode).toBe(502);
    expect(result.json()).toMatchObject({ error: { code: 'TELEGRAM_NOTICE_UNCERTAIN' } });
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    messenger.failNotice = false;
    await calls.stopResponses(call.callId);
    expect(messenger.notices).toEqual([]);
    expect(await reply(call.callId)).toBe('ignored_payment_round');
  });
});

describe('off-chain payment domain', () => {
  async function settledCall() {
    const call = await funded();
    expect(await reply(call.callId)).toBe('accepted');
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('settled');
    gateway.state = { status: 'absent' };
    return call;
  }

  async function followup(callId: string, wallet = buyer) {
    return app.inject({ method: 'POST', url: `/calls/${callId}/messages`,
      payload: { message: 'Follow-up question?', buyerWallet: wallet, sessionId, requestId: randomUUID() } });
  }

  it('settles two consecutive rounds with separate escrows, answers, payouts and receipts', async () => {
    const call = await settledCall();
    const first = await payments.getSummary(call.callId);
    const response = await followup(call.callId);
    expect(response.statusCode).toBe(201);
    const second = response.json<{ messageId: string; payment: { round: number; escrow: string } }>();
    expect(response.json()).toMatchObject({ status: 'awaiting_deposit', payment: { round: 2, dispatchAttempt: 0 } });
    expect(second.payment.escrow).not.toBe(first.escrow);
    expect(messenger.deliveries).toHaveLength(1);
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(call.callId, 'second-deposit');
    await payments.confirmDeposit(call.callId, 'second-deposit');
    expect(messenger.deliveries).toHaveLength(2);
    expect(messenger.deliveries[1]!.content).toContain('Follow-up question?');
    expect(await reply(call.callId, now, 100, 2)).toBe('ignored_payment_round');
    expect(await reply(call.callId, now, 101, 3)).toBe('accepted');
    const whileHeld = await calls.getCall(call.callId);
    expect(whileHeld.messages).toHaveLength(1); // Only the previously released answer.
    expect(whileHeld.messages[0]!.replyTo?.kind).toBe('initial_question');
    expect(whileHeld.messages[0]!.round).toBe(1);
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    const answer = await calls.getCall(call.callId);
    expect(answer).toMatchObject({ status: 'answered', payment: { round: 2, status: 'settled', depositSignature: 'second-deposit' },
      messages: [{ round: 2, replyTo: { messageId: second.messageId, content: 'Follow-up question?', kind: 'follow_up' } }] });
    const payouts = await pool.query<{ round: number; question_message_id: string; reply_to_message_id: string }>(
      `SELECT ce.round, ce.question_message_id, m.reply_to_message_id FROM payouts p
       JOIN call_escrows ce ON ce.id = p.escrow_id JOIN messages m ON m.id = p.message_id ORDER BY ce.round`);
    expect(payouts.rows.map(p => p.round)).toEqual([1, 2]);
    for (const payout of payouts.rows) expect(payout.reply_to_message_id).toBe(payout.question_message_id);
    expect(gateway.settlements).toBe(2);
    expect(messenger.notices.filter(n => n.includes('Payment finalized'))).toHaveLength(2);
  });

  it('snapshots a new expert wallet only for the follow-up quote', async () => {
    const call = await settledCall();
    const newWallet = '11111111111111111111111111111114';
    await pool.query('UPDATE experts SET wallet_address = $1 WHERE id = $2', [newWallet, expertId]);
    expect((await followup(call.callId)).json()).toMatchObject({ payment: { expertWallet: newWallet } });
    expect((await pool.query<{ expert_wallet: string }>('SELECT expert_wallet FROM call_escrows ORDER BY round')).rows.map(r => r.expert_wallet))
      .toEqual([expertWallet, newWallet]);
  });

  it('expires an unfunded follow-up, restores answered and reserves round three', async () => {
    const call = await settledCall();
    await followup(call.callId);
    move(config.depositWindowMs + 1);
    await payments.advance(call.callId);
    expect(await calls.getCall(call.callId)).toMatchObject({ status: 'answered', payment: { round: 2, status: 'unfunded_expired' } });
    expect((await calls.getCall(call.callId)).payment?.error).toMatchObject({ code: 'DEPOSIT_EXPIRED' });
    expect(messenger.deliveries).toHaveLength(1);
    expect((await followup(call.callId)).json()).toMatchObject({ status: 'awaiting_deposit', payment: { round: 3 } });
  });

  it('accepts a reply to the first follow-up attempt in the second attempt window', async () => {
    const call = await settledCall();
    await followup(call.callId);
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(call.callId, 'second-deposit');
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    await payments.retryDispatch(call.callId, 1);
    expect(messenger.deliveries).toHaveLength(3);
    expect(await reply(call.callId, now, 101, 2)).toBe('accepted');
    expect((await payments.getSummary(call.callId)).status).toBe('settling');
  });

  it('refunds a follow-up after both attempts and restores answered without changing its first payout', async () => {
    const call = await settledCall();
    await followup(call.callId);
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(call.callId, 'second-deposit');
    move(config.responseTimeoutMs + 1);
    await payments.advance(call.callId);
    move(config.responseTimeoutMs + 1);
    await payments.advance(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    expect(await calls.getCall(call.callId)).toMatchObject({ status: 'answered', payment: { round: 2, status: 'refunded' } });
    expect((await pool.query('SELECT * FROM payouts')).rowCount).toBe(1);
    expect(gateway.refunds).toBe(1);
    expect(await reply(call.callId, now, 101, 2)).toBe('ignored_payment_round');
    gateway.state = { status: 'absent' };
    expect((await followup(call.callId)).json()).toMatchObject({ payment: { round: 3 } });
  });

  it('serializes concurrent paid follow-ups and rolls back the losing request', async () => {
    const call = await settledCall();
    const results = await Promise.all([followup(call.callId), followup(call.callId)]);
    expect(results.map(r => r.statusCode).sort()).toEqual([201, 409]);
    expect(results.find(r => r.statusCode === 409)!.json()).toMatchObject({ error: { code: 'CALL_AWAITING_ANSWER' } });
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(2);
    expect((await pool.query("SELECT * FROM messages WHERE author = 'user'")).rowCount).toBe(2);
  });

  it('rejects a missing or different buyer and an expert reserved by another call without creating a round', async () => {
    const call = await settledCall();
    const missing = await app.inject({ method: 'POST', url: `/calls/${call.callId}/messages`, payload: { message: 'Follow-up' } });
    expect(missing.json()).toMatchObject({ error: { code: 'BUYER_WALLET_INVALID' } });
    expect((await followup(call.callId, expertWallet)).json()).toMatchObject({ error: { code: 'BUYER_WALLET_MISMATCH' } });
    await create();
    expect((await followup(call.callId)).json()).toMatchObject({ error: { code: 'EXPERT_HAS_OPEN_CALL' } });
    expect((await pool.query('SELECT * FROM call_escrows WHERE call_id = $1', [call.callId])).rowCount).toBe(1);
  });

  it('rejects HTTP MCP follow-up signing before reserving a new round', async () => {
    const call = await settledCall();
    const client = new Client({ name: 'm7-http', version: '1.0.0' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`)) as Transport);
      const result = await client.callTool({ name: 'send_followup', arguments: { callId: call.callId, message: 'Follow-up' } });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain('PAYMENT_SIGNER_UNAVAILABLE');
      expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(1);
    } finally { await client.close(); }
  });

  it('rolls back a follow-up if the buyer already has another active round', async () => {
    const call = await settledCall();
    const otherId = (await pool.query<{ id: string }>(
      `INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('Another expert','Research',54321,$1) RETURNING id`, [expertWallet],
    )).rows[0]!.id;
    await calls.createCall({ expertId: otherId, question: 'Other question', topic: 'Research', buyerWallet: buyer, sessionId, requestId: randomUUID() });
    expect((await followup(call.callId)).json()).toMatchObject({ error: { code: 'BUYER_HAS_ACTIVE_ROUND' } });
    expect((await calls.getCall(call.callId)).status).toBe('answered');
    expect((await pool.query('SELECT * FROM call_escrows WHERE call_id = $1', [call.callId])).rowCount).toBe(1);
    expect((await pool.query("SELECT * FROM messages WHERE call_id = $1 AND author = 'user'", [call.callId])).rowCount).toBe(1);
  });

  it('rejects a follow-up if the expert no longer has a wallet without changing the previous round', async () => {
    const call = await settledCall();
    await pool.query('UPDATE experts SET wallet_address = NULL WHERE id = $1', [expertId]);
    expect((await followup(call.callId)).json()).toMatchObject({ error: { code: 'EXPERT_WALLET_MISSING' } });
    expect((await calls.getCall(call.callId)).status).toBe('answered');
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(1);
  });

  it('restores answered after a failed follow-up delivery and finalized refund', async () => {
    const call = await settledCall();
    await followup(call.callId);
    gateway.state = { status: 'open' };
    messenger.fail = true;
    await payments.confirmDeposit(call.callId, 'second-deposit');
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    move(config.retryBackoffMs + 1);
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).status).toBe('answered');
    expect((await pool.query('SELECT * FROM payouts')).rowCount).toBe(1);
    expect(messenger.deliveries).toHaveLength(1);
  });

  async function walletCommand(content: string, updateId = 700, userId = 12345, chatType = 'private', replyTo?: number) {
    return app.inject({
      method: 'POST', url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': secret },
      payload: {
        update_id: updateId,
        message: {
          message_id: 77, from: { id: userId }, chat: { id: userId, type: chatType }, text: content,
          ...(replyTo === undefined ? {} : { reply_to_message: { message_id: replyTo } }),
        },
      },
    });
  }

  it('registers a wallet by authenticated Telegram ID, deduplicates commands and preserves quotes', async () => {
    const call = await create();
    const newWallet = '11111111111111111111111111111114';
    const results = await Promise.all([
      walletCommand(`/wallet ${newWallet}`), walletCommand(`/wallet ${newWallet}`),
    ]);
    expect(results.map(r => r.statusCode)).toEqual([200, 200]);
    const expert = (await pool.query<{ wallet_address: string; wallet_updated_at: Date }>('SELECT wallet_address,wallet_updated_at FROM experts WHERE id = $1', [expertId])).rows[0]!;
    expect(expert.wallet_address).toBe(newWallet);
    expect(expert.wallet_updated_at).toBeInstanceOf(Date);
    expect((await row(call.callId)).expert_wallet).toBe(expertWallet);
    expect(messenger.notices).toHaveLength(1);
    expect(messenger.notices[0]).toContain('future payment quotes');
    gateway.state = { status: 'open' };
    await payments.confirmDeposit(call.callId, 'deposit');
    await reply(call.callId);
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM payouts')).rows[0]!.wallet_address).toBe(expertWallet);
    gateway.state = { status: 'absent' };
    expect((await create()).payment!.expertWallet).toBe(newWallet);
  });

  it.each(['/wallet', '/wallet 0OIl', '/wallet 1111111111111111111111111111111', `/wallet ${expertWallet} extra`, `/wallet ${'1'.repeat(45)}`])(
    'rejects malformed wallet command %s without changing the wallet or creating an answer', async (command) => {
      const call = await funded();
      expect((await walletCommand(command, 700, 12345, 'private', 100)).statusCode).toBe(200);
      expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts')).rows[0]!.wallet_address).toBe(expertWallet);
      expect(messenger.notices[0]).toContain('Your wallet was not changed');
      expect((await row(call.callId)).status).toBe('funded');
      expect((await pool.query("SELECT id FROM messages WHERE author = 'expert'")).rowCount).toBe(0);
    },
  );

  it('does not authorize wallet registration for unknown senders, group chats or invalid webhook secrets', async () => {
    await walletCommand(`/wallet ${buyer}`, 701, 99999);
    await walletCommand(`/wallet ${buyer}`, 702, 12345, 'group');
    const invalidSecret = await app.inject({
      method: 'POST', url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': 'invalid' },
      payload: { update_id: 703, message: { message_id: 78, from: { id: 12345 }, chat: { id: 12345, type: 'private' }, text: `/wallet ${buyer}` } },
    });
    expect(invalidSecret.statusCode).toBe(401);
    expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts')).rows[0]!.wallet_address).toBe(expertWallet);
    expect(messenger.notices).toEqual([expect.stringContaining('Register as a specialist with /register')]);
  });

  it('treats a wallet command sent as Reply as registration, never as a paid answer', async () => {
    const call = await funded();
    await walletCommand(`/wallet@askhuman_bot ${buyer}`, 700, 12345, 'private', 100);
    expect((await row(call.callId)).status).toBe('funded');
    expect((await pool.query("SELECT id FROM messages WHERE author = 'expert'")).rowCount).toBe(0);
    expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts')).rows[0]!.wallet_address).toBe(buyer);
  });

  it.each([undefined, { id: 12345, type: 'supergroup' }, { id: 99999, type: 'private' }])(
    'requires the sender private chat for wallet registration (%j)', async (chat) => {
      const response = await app.inject({
        method: 'POST', url: '/telegram/webhook',
        headers: { 'x-telegram-bot-api-secret-token': secret },
        payload: { update_id: 710, message: { message_id: 79, from: { id: 12345 }, text: `/wallet ${buyer}`, ...(chat ? { chat } : {}) } },
      });
      expect(response.statusCode).toBe(200);
      expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts')).rows[0]!.wallet_address).toBe(expertWallet);
      expect(messenger.notices).toEqual([]);
    },
  );

  it('does not repeat or reapply a wallet command after uncertain notice delivery', async () => {
    messenger.failNotice = true;
    const response = await walletCommand(`/wallet ${buyer}`, 711);
    expect(response.statusCode).toBe(502);
    expect(response.json<{ error: { code: string } }>().error.code).toBe('TELEGRAM_NOTICE_UNCERTAIN');
    expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts')).rows[0]!.wallet_address).toBe(buyer);
    messenger.failNotice = false;
    expect((await walletCommand(`/wallet ${expertWallet}`, 711)).statusCode).toBe(200);
    expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts')).rows[0]!.wallet_address).toBe(buyer);
    expect(messenger.notices).toEqual([]);
    expect((await pool.query<{ status: string }>('SELECT status FROM telegram_notices')).rows[0]!.status).toBe('uncertain');
  });

  it('includes the reward and response window on each separate replyable attempt', async () => {
    const call = await funded();
    expect(messenger.deliveries[0]!.content).toContain('Reward: 0.000005 test tokens');
    expect(messenger.deliveries[0]!.content).toContain('Reply in 900s (1/2)');
    expect(messenger.deliveries[0]!.content).toContain('using Reply.');
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    await payments.retryDispatch(call.callId, 1);
    expect(messenger.deliveries).toHaveLength(2);
    expect(messenger.deliveries[1]!.content).toContain('Reminder\nReward: 0.000005 test tokens');
    expect(messenger.deliveries[1]!.content).toContain('Reply in 900s (2/2)');
    expect(messenger.deliveries[1]!.id).not.toBe(messenger.deliveries[0]!.id);
  });

  it('keeps a maximum-length paid question within Telegram limits without truncating it', async () => {
    const largeConfig = { ...config, fundAmount: 9_223_372_036_854_775_806n, maxDispatchAttempts: 10 };
    const question = 'Q'.repeat(4096 - paidQuestionEnvelope('', largeConfig, 10).length);
    const largePayments = createTestPaymentService(pool, messenger, largeConfig, gateway, () => now);
    const largeCalls = new CallService(pool, messenger, largePayments);
    const call = await largeCalls.createCall({ expertId, question, topic: 'Research', buyerWallet: buyer, sessionId, requestId: randomUUID() });
    gateway.state = { status: 'open' };
    await largePayments.confirmDeposit(call.callId, 'deposit');
    // Check the longer reminder as well as the initial question.
    move(config.responseTimeoutMs + 1);
    await largePayments.retryDispatch(call.callId, 1);
    for (const delivery of messenger.deliveries) {
      expect(delivery.content).toContain(question);
      expect(delivery.content.length).toBeLessThanOrEqual(4096);
      expect(delivery.content).toContain('9223372036854.775806');
    }
  });

  it('sends exactly one finalized receipt after payout persistence, without held-answer content', async () => {
    const call = await funded();
    await reply(call.callId);
    gateway.finalized = false;
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect(messenger.notices).toEqual([]);
    expect((await pool.query('SELECT * FROM payouts')).rowCount).toBe(0);
    if (gateway.state.status !== 'settled') throw new Error('Expected test settlement');
    gateway.state.finalized = true;
    const originalSend = messenger.sendNotice.bind(messenger);
    messenger.sendNotice = async (user, content) => {
      expect((await row(call.callId)).status).toBe('settled');
      expect((await pool.query('SELECT * FROM payouts')).rowCount).toBe(1);
      await originalSend(user, content);
    };
    await Promise.all([payments.advance(call.callId), payments.advance(call.callId)]);
    await payments.advance(call.callId);
    expect(messenger.notices).toHaveLength(1);
    expect(messenger.notices[0]).toContain('Payment finalized: 0.000005 test tokens');
    expect(messenger.notices[0]).toContain(expertWallet);
    expect(messenger.notices[0]).toContain('https://explorer.solana.com/tx/settle-signature?cluster=devnet');
    expect(messenger.notices[0]).not.toContain(privateAnswer);
  });

  it('sends distinct expiry and finalized refund notices once, without claiming a failed refund succeeded', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    expect(messenger.notices).toEqual([]);
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 2);
    await payments.retryDispatch(call.callId, 2);
    expect(messenger.notices).toHaveLength(1);
    expect(messenger.notices[0]).toContain('A refund is pending');
    gateway.failRefund = true;
    await payments.advance(call.callId);
    expect(messenger.notices).toHaveLength(1);
    gateway.failRefund = false;
    move(1001);
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    expect(messenger.notices).toHaveLength(2);
    expect(messenger.notices[1]).toContain('was refunded to the buyer');
    expect(messenger.notices[1]).toContain('https://explorer.solana.com/tx/refund-signature?cluster=devnet');
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
  });

  it('recovers a committed pending receipt for a terminal round through the batch worker', async () => {
    const call = await funded();
    await reply(call.callId);
    await payments.advance(call.callId);
    move(1001);
    // Emulate process exit after commit and before any notice claim.
    await pool.query(`CREATE FUNCTION fail_test_notice_claim() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Crash before claiming notice'; END $$;
      CREATE TRIGGER fail_test_notice_claim BEFORE UPDATE ON telegram_notices FOR EACH ROW
      WHEN (NEW.status = 'sending') EXECUTE FUNCTION fail_test_notice_claim();`);
    try {
      await expect(payments.advance(call.callId)).rejects.toThrow('Crash before claiming notice');
    } finally {
      await pool.query('DROP TRIGGER fail_test_notice_claim ON telegram_notices; DROP FUNCTION fail_test_notice_claim();');
    }
    expect((await row(call.callId)).status).toBe('settled');
    expect(messenger.notices).toEqual([]);
    const restarted = createTestPaymentService(pool, messenger, config, gateway, () => now);
    await restarted.runBatch();
    await restarted.runBatch();
    expect(messenger.notices).toHaveLength(1);
    expect(gateway.settlements).toBe(1);
  });

  it('preserves settled funds and release when Telegram fails, records uncertainty and never blindly replays', async () => {
    const call = await funded();
    await reply(call.callId);
    await payments.advance(call.callId);
    move(1001);
    messenger.failNotice = true;
    await expect(payments.advance(call.callId)).rejects.toMatchObject({ code: 'TELEGRAM_NOTICE_UNCERTAIN' });
    expect((await row(call.callId)).status).toBe('settled');
    expect((await pool.query('SELECT * FROM payouts')).rowCount).toBe(1);
    expect((await pool.query('SELECT status,last_error FROM telegram_notices')).rows[0]).toEqual({ status: 'uncertain', last_error: 'TELEGRAM_NOTICE_UNCERTAIN' });
    expect((await calls.getCall(call.callId)).messages[0]!.content).toBe(privateAnswer);
    messenger.failNotice = false;
    await payments.runBatch();
    await payments.advance(call.callId);
    expect(messenger.notices).toEqual([]);
    expect(gateway.settlements).toBe(1);
  });

  it('never duplicates a receipt after Telegram succeeds and saving the delivery result crashes', async () => {
    const call = await funded();
    await reply(call.callId);
    await payments.advance(call.callId);
    move(1001);
    await pool.query(`CREATE FUNCTION fail_test_notice_sent() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Crash after sending notice'; END $$;
      CREATE TRIGGER fail_test_notice_sent BEFORE UPDATE ON telegram_notices FOR EACH ROW
      WHEN (NEW.status = 'sent') EXECUTE FUNCTION fail_test_notice_sent();`);
    try {
      await expect(payments.advance(call.callId)).rejects.toThrow('Crash after sending notice');
    } finally {
      await pool.query('DROP TRIGGER fail_test_notice_sent ON telegram_notices; DROP FUNCTION fail_test_notice_sent();');
    }
    expect(messenger.notices).toHaveLength(1);
    expect((await row(call.callId)).status).toBe('settled');
    expect((await pool.query<{ status: string }>('SELECT status FROM telegram_notices')).rows[0]!.status).toBe('sending');
    await createTestPaymentService(pool, messenger, config, gateway, () => now).runBatch();
    expect(messenger.notices).toHaveLength(1);
    expect(gateway.settlements).toBe(1);
  });
  it('confirms through HTTP, rejects an absent deposit and serializes duplicate confirmations', async () => {
    const call = await create();
    const path = `/calls/${call.callId}/payment`;
    const absent = await app.inject({
      method: 'POST',
      url: path,
      payload: { signature: '1'.repeat(88) },
    });
    expect(absent.statusCode).toBe(409);
    expect(messenger.deliveries).toHaveLength(0);
    gateway.state = { status: 'open' };
    const results = await Promise.all(
      [1, 2].map(() =>
        app.inject({
          method: 'POST',
          url: path,
          payload: { signature: '1'.repeat(88) },
        }),
      ),
    );
    expect(results.map((r) => r.statusCode)).toEqual([200, 200]);
    expect(messenger.deliveries).toHaveLength(1);
    expect(results[0]!.json()).toMatchObject({
      payment: { expertWallet, buyerWallet: buyer, round: 1, status: 'funded' },
    });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          payload: { signature: 'invalid' },
        })
      ).statusCode,
    ).toBe(400);
  });
  it('routes a divergent deposit to refund without delivering the question', async () => {
    const call = await create();
    gateway.state = { status: 'divergent' };
    await payments.confirmDeposit(call.callId, 'deposit');
    expect((await row(call.callId)).last_error).toBe('DEPOSIT_MISMATCH');
    move(1001);
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('refunded');
    expect(messenger.deliveries).toHaveLength(0);
  });
  it('reuses a durable Telegram receipt after the round transaction rolls back', async () => {
    const call = await create();
    gateway.state = { status: 'open' };
    await pool.query(`CREATE FUNCTION fail_test_mapping() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Simulated mapping failure'; END $$;
      CREATE TRIGGER fail_test_mapping BEFORE INSERT ON telegram_messages FOR EACH ROW EXECUTE FUNCTION fail_test_mapping();`);
    try {
      await expect(
        payments.confirmDeposit(call.callId, 'deposit'),
      ).rejects.toThrow('Simulated mapping failure');
      expect((await row(call.callId)).status).toBe('awaiting_deposit');
      expect(messenger.deliveries).toHaveLength(1);
    } finally {
      await pool.query(
        'DROP TRIGGER fail_test_mapping ON telegram_messages; DROP FUNCTION fail_test_mapping();',
      );
    }
    await payments.confirmDeposit(call.callId, 'deposit');
    expect(messenger.deliveries).toHaveLength(1);
    expect((await row(call.callId)).dispatch_attempt).toBe(1);
    expect(await reply(call.callId)).toBe('accepted');
  });
  it('surfaces an uncertain Telegram send and refunds instead of sending again', async () => {
    const call = await create();
    gateway.state = { status: 'open' };
    await pool.query(
      'INSERT INTO payment_dispatches(escrow_address,attempt) VALUES ($1,1)',
      [call.payment!.escrow],
    );
    await payments.confirmDeposit(call.callId, 'deposit');
    expect((await row(call.callId)).status).toBe('refunding');
    expect((await row(call.callId)).last_error).toBe('DISPATCH_UNCERTAIN');
    expect(messenger.deliveries).toHaveLength(0);
  });
  it('accepts the last-second answer in the last window and settles inside grace', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    const r = await row(call.callId);
    const received = new Date(r.response_deadline_at!.getTime() - 1000);
    now = new Date(r.deadline_at.getTime() + 1000);
    expect(await reply(call.callId, received)).toBe('accepted');
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('settled');
  });
  it('rejects an answer one second after the last window', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    now = new Date(
      (await row(call.callId)).response_deadline_at!.getTime() + 1000,
    );
    expect(await reply(call.callId)).toBe('ignored_payment_round');
    expect(
      (await pool.query("SELECT * FROM messages WHERE author = 'expert'")).rows,
    ).toHaveLength(0);
  });
  it('serializes a timely Reply racing with a reminder into one accepted answer', async () => {
    const call = await funded();
    const receipt = new Date(
      (await row(call.callId)).response_deadline_at!.getTime() - 1000,
    );
    move(config.responseTimeoutMs + 1);
    const result = await Promise.all([
      reply(call.callId, receipt),
      payments.retryDispatch(call.callId, 1),
    ]);
    expect(result[0]).toBe('accepted');
    expect((await row(call.callId)).status).toBe('settling');
    expect(
      (await pool.query("SELECT * FROM messages WHERE author = 'expert'")).rows,
    ).toHaveLength(1);
    expect(gateway.refunds).toBe(0);
  });
  it('refunds when the second delivery fails', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    messenger.fail = true;
    await payments.advance(call.callId);
    expect((await row(call.callId)).last_error).toBe('DISPATCH_FAILED');
    move(1001);
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('refunded');
    expect(messenger.deliveries).toHaveLength(1);
  });
  it('bounds settlement attempts even if RPC reads keep failing', async () => {
    const call = await funded();
    await reply(call.callId);
    gateway.failRead = true;
    for (let attempt = 0; attempt < config.maxSettleAttempts; attempt++) {
      await payments.advance(call.callId);
      move(5000);
    }
    expect((await row(call.callId)).status).toBe('settle_failed');
    gateway.failRead = false;
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('refunding');
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
  });
  it('resumes an open deposit when the client never confirms it', async () => {
    const call = await create();
    gateway.state = { status: 'open' };
    await payments.runBatch();
    expect((await row(call.callId)).status).toBe('funded');
    expect(messenger.deliveries).toHaveLength(1);
  });
  it('reserves without sending, snapshots the expert wallet and enforces both reservations', async () => {
    const call = await create();
    expect(call.status).toBe('awaiting_deposit');
    expect(messenger.deliveries).toHaveLength(0);
    await expect(create()).rejects.toMatchObject({
      code: 'EXPERT_HAS_OPEN_CALL',
    });
    await pool.query(
      `INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('Other','Other',54321,$1)`,
      [expertWallet],
    );
    await expect(
      calls.createCall({
        question: 'Other?',
        topic: 'Other',
        buyerWallet: buyer, sessionId, requestId: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: 'BUYER_HAS_ACTIVE_ROUND' });
    await pool.query('UPDATE experts SET wallet_address = $1 WHERE id = $2', [
      buyer,
      expertId,
    ]);
    expect((await row(call.callId)).expert_wallet).toBe(expertWallet);
  });
  it('rejects missing wallets without creating or sending a call', async () => {
    await expect(
      calls.createCall({ expertId, question: 'Q', topic: 'Research' }),
    ).rejects.toMatchObject({ code: 'BUYER_WALLET_INVALID' });
    await pool.query('UPDATE experts SET wallet_address = NULL');
    await expect(create()).rejects.toMatchObject({
      code: 'EXPERT_WALLET_MISSING',
    });
    expect((await pool.query('SELECT * FROM calls')).rows).toHaveLength(0);
  });
  it('expires an unfunded deposit and frees the specialist slot', async () => {
    const call = await create();
    move(config.depositWindowMs + 1);
    await Promise.all([
      payments.advance(call.callId),
      payments.advance(call.callId),
    ]);
    expect((await row(call.callId)).status).toBe('unfunded_expired');
    expect((await calls.getCall(call.callId)).status).toBe('closed');
    expect((await create()).status).toBe('awaiting_deposit');
    expect(gateway.refunds).toBe(0);
  });
  it('fails closed during deposit verification and detects a deposit after expiry', async () => {
    const call = await create();
    await expect(
      payments.confirmDeposit(call.callId, 'forged'),
    ).rejects.toMatchObject({ code: 'DEPOSIT_NOT_VERIFIED' });
    move(config.depositWindowMs + 1);
    gateway.failRead = true;
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('awaiting_deposit');
    gateway.failRead = false;
    gateway.state = { status: 'open' };
    move(1001);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('refunding');
    expect(messenger.deliveries).toHaveLength(0);
  });
  it('holds without consuming or exposing contents through API, MCP or its text mirror', async () => {
    const call = await funded();
    expect(await reply(call.callId)).toBe('accepted');
    const api = await calls.getCall(call.callId);
    expect(api.messages).toEqual([]);
    expect(api.payment?.status).toBe('settling');
    await pool.query(
      "UPDATE messages SET content = $1 WHERE release_status = 'held'",
      ['x'],
    );
    expect(await calls.getCall(call.callId)).toEqual(api);
    await pool.query(
      "UPDATE messages SET content = $1 WHERE release_status = 'held'",
      [privateAnswer],
    );
    const held = (
      await pool.query<{ release_status: string; delivered_to_agent: boolean }>(
        "SELECT release_status, delivered_to_agent FROM messages WHERE author = 'expert'",
      )
    ).rows[0];
    expect(held).toEqual({ release_status: 'held', delivered_to_agent: false });
    const client = new Client({ name: 'payment-test', version: '1' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${url}/mcp`)) as Transport,
      );
      const result = await client.callTool({
        name: 'get_answer',
        arguments: { callId: call.callId },
      });
      expect(JSON.stringify(result)).not.toContain(privateAnswer);
      expect(result.structuredContent).toMatchObject({
        messages: [],
        payment: { status: 'settling' },
      });
      expect(JSON.stringify(result)).not.toContain('preview');
    } finally {
      await client.close();
    }
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).messages[0]?.content).toBe(
      privateAnswer,
    );
    expect((await pool.query('SELECT * FROM payouts')).rows).toHaveLength(1);
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
  });
  it('serializes duplicate settlement and refund work and reconciles after a submission failure', async () => {
    const call = await funded();
    await reply(call.callId);
    gateway.failAfterSubmission = true;
    await Promise.all([
      payments.advance(call.callId),
      payments.retryDispatch(call.callId, 1),
      payments.advance(call.callId),
    ]);
    // SKIP LOCKED can let the no-op retry worker win the first lock.
    // Ensure a settlement step occurred before advancing the retry clock.
    await payments.advance(call.callId);
    move(1001);
    const restarted = createTestPaymentService(
      pool,
      messenger,
      config,
      gateway,
      () => now,
    );
    await restarted.advance(call.callId);
    await restarted.advance(call.callId);
    expect(gateway.settlements).toBe(1);
    expect(gateway.refunds).toBe(0);
    expect((await row(call.callId)).status).toBe('settled');
    expect((await pool.query('SELECT * FROM payouts')).rows).toHaveLength(1);
  });
  it('waits for finality and refuses unexpected payout amounts', async () => {
    const call = await funded();
    await reply(call.callId);
    gateway.finalized = false;
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    gateway.state = {
      status: 'settled',
      finalized: true,
      signature: 'bad',
      payouts: [{ wallet: expertWallet, amount: 4n }],
    };
    await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    expect((await row(call.callId)).last_error).toBe('SETTLEMENT_MISMATCH');
  });
  it('retries exactly once per expected attempt and accepts a Reply to attempt 1 during attempt 2', async () => {
    const call = await funded();
    await payments.confirmDeposit(call.callId, 'duplicate');
    move(config.responseTimeoutMs + 1);
    await Promise.all([
      payments.retryDispatch(call.callId, 1),
      payments.retryDispatch(call.callId, 1),
    ]);
    await payments.retryDispatch(call.callId, 1);
    expect(messenger.deliveries).toHaveLength(2);
    expect((await row(call.callId)).dispatch_attempt).toBe(2);
    expect(await reply(call.callId, now, 100)).toBe('accepted');
    expect(await reply(call.callId, now, 101, 2)).toBe('ignored_payment_round');
    expect(
      (await pool.query("SELECT * FROM messages WHERE author = 'expert'")).rows,
    ).toHaveLength(1);
  });
  it('exhausts both windows and refunds only once under concurrent processing', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 2);
    await Promise.all([
      payments.advance(call.callId),
      payments.advance(call.callId),
    ]);
    await payments.advance(call.callId);
    await payments.advance(call.callId);
    expect(gateway.refunds).toBe(1);
    expect((await row(call.callId)).status).toBe('refunded');
    expect(await reply(call.callId)).toBe('ignored_payment_round');
  });
  it('uses received time at the exact deadline even if processing is later', async () => {
    const call = await funded();
    const deadline = new Date(
      (await row(call.callId)).response_deadline_at as Date,
    );
    now = new Date(deadline.getTime() + 1000);
    expect(await reply(call.callId, deadline)).toBe('accepted');
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('settled');
  });
  it('does not record a late answer and sends guidance idempotently by update ID', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    expect(await reply(call.callId)).toBe('ignored_payment_round');
    expect(await reply(call.callId)).toBe('ignored_duplicate');
    expect(messenger.notices).toHaveLength(1);
    expect(
      (await pool.query("SELECT * FROM messages WHERE author = 'expert'")).rows,
    ).toHaveLength(0);
  });
  it('bounds settlement retries, sanitizes errors and refunds without releasing the answer', async () => {
    const call = await funded();
    await reply(call.callId);
    gateway.failSettle = true;
    for (let step = 0; step < 6; step++) {
      await payments.advance(call.callId);
      move(5000);
    }
    expect(gateway.settlements).toBe(2);
    expect(gateway.refunds).toBe(1);
    expect((await row(call.callId)).status).toBe('refunded');
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    expect(JSON.stringify(await row(call.callId))).not.toContain(
      'Private answer',
    );
  });
  it('keeps a held answer hidden when payments are disabled later and blocks paid follow-ups', async () => {
    const call = await funded();
    await reply(call.callId);
    const disabled = new CallService(pool, messenger, undefined, undefined, syntheticPrivacy);
    expect((await disabled.getCall(call.callId)).messages).toEqual([]);
    await expect(
      disabled.addUserMessage(call.callId, 'Follow up'),
    ).rejects.toMatchObject({ code: 'PAYMENTS_DISABLED' });
    expect(
      await disabled.recordTelegramReply({
        updateId: 2,
        telegramUserId: '12345',
        replyToMessageId: 100,
        content: 'Other',
      }),
    ).toBe('ignored_payment_round');
  });
  it('reports actionable worker failures without exposing a held answer or raw stored errors', async () => {
    const call = await funded();
    await reply(call.callId);
    gateway.read = async () => { await Promise.resolve(); throw new PaymentGatewayError('RPC_UNAVAILABLE'); };
    await payments.advance(call.callId);
    const result = await calls.getCall(call.callId);
    expect(result).toMatchObject({ messages: [], payment: { status: 'settling', error: { code: 'RPC_UNAVAILABLE' } } });
    expect(result.payment?.error?.message).toContain('reconcile');
    expect(JSON.stringify(result)).not.toContain(privateAnswer);
    await expect(pool.query('UPDATE call_escrows SET last_error = $2 WHERE call_id = $1', [call.callId, 'https://secret.invalid/PRIVATE']))
      .rejects.toMatchObject({ code: '23514' });
    await pool.query('UPDATE call_escrows SET last_error = $2 WHERE call_id = $1', [call.callId, 'UNRECOGNIZED_SECRET_ERROR']);
    const sanitized = await calls.getCall(call.callId);
    expect(sanitized.payment).not.toHaveProperty('error');
    expect(JSON.stringify(sanitized)).not.toContain('secret.invalid');
    expect(JSON.stringify(sanitized)).not.toContain('UNRECOGNIZED_SECRET_ERROR');
  });
  it('moves a failed dispatch to refunding rather than rolling back a verified deposit', async () => {
    const call = await create();
    gateway.state = { status: 'open' };
    messenger.fail = true;
    await payments.confirmDeposit(call.callId, 'deposit');
    expect((await row(call.callId)).status).toBe('refunding');
    expect(messenger.deliveries).toHaveLength(0);
  });

  it('reconciles a finalized settlement after the database transaction rolls back', async () => {
    const call = await funded();
    await reply(call.callId);
    await payments.advance(call.callId);
    move(1001);
    await pool.query(`CREATE FUNCTION fail_test_release() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Simulated database failure'; END $$;
      CREATE TRIGGER fail_test_release BEFORE UPDATE ON messages FOR EACH ROW
      WHEN (NEW.release_status = 'released') EXECUTE FUNCTION fail_test_release();`);
    try {
      await expect(payments.advance(call.callId)).rejects.toThrow(
        'Simulated database failure',
      );
      expect((await pool.query('SELECT * FROM payouts')).rows).toHaveLength(0);
      expect((await calls.getCall(call.callId)).messages).toEqual([]);
      expect((await row(call.callId)).status).toBe('settling');
      expect(messenger.notices).toEqual([]);
    } finally {
      await pool.query(
        'DROP TRIGGER fail_test_release ON messages; DROP FUNCTION fail_test_release();',
      );
    }
    const restarted = createTestPaymentService(
      pool,
      messenger,
      config,
      gateway,
      () => now,
    );
    await restarted.advance(call.callId);
    expect(gateway.settlements).toBe(1);
    expect((await row(call.callId)).status).toBe('settled');
    expect((await pool.query('SELECT * FROM payouts')).rows).toHaveLength(1);
    expect(messenger.notices).toHaveLength(1);
  });
  it('preserves refund eligibility when the gateway fails and reconciles a later refund', async () => {
    const call = await funded();
    move(config.responseTimeoutMs * 2 + 1);
    // No safe response window remains for a delayed retry.
    move(config.settleGraceMs);
    await payments.retryDispatch(call.callId, 1);
    expect((await row(call.callId)).status).toBe('refunding');
    gateway.failRefund = true;
    await payments.advance(call.callId);
    move(1001);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('refunding');
    expect((await row(call.callId)).last_error).toBe('REFUND_FAILED');
    expect(JSON.stringify(await row(call.callId))).not.toContain(
      'provider credential',
    );
    gateway.state = {
      status: 'refunded',
      finalized: true,
      signature: 'buyer-refund',
    };
    move(1001);
    await payments.advance(call.callId);
    expect((await row(call.callId)).status).toBe('refunded');
  });
  it('makes one decision when a late reply races with last-window expiry', async () => {
    const call = await funded();
    move(config.responseTimeoutMs + 1);
    await payments.retryDispatch(call.callId, 1);
    move(config.responseTimeoutMs + 1);
    await Promise.all([
      reply(call.callId),
      payments.retryDispatch(call.callId, 2),
    ]);
    await payments.retryDispatch(call.callId, 2);
    expect((await row(call.callId)).status).toBe('refunding');
    expect(
      (await pool.query("SELECT * FROM messages WHERE author = 'expert'")).rows,
    ).toHaveLength(0);
    expect(gateway.settlements).toBe(0);
  });
  it('rejects HTTP MCP creation without the buyer signer', async () => {
    const client = new Client({ name: 'payment-test', version: '1' });
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${url}/mcp`)) as Transport,
      );
      const result = await client.callTool({
        name: 'ask_expert',
        arguments: { question: 'Q', topic: 'Research' },
      });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result)).toContain('buyer signer');
      expect(JSON.stringify(result)).toContain('PAYMENT_SIGNER_UNAVAILABLE');
    } finally {
      await client.close();
    }
  });
});


describe('privacy M5 per-expert round billing', () => {
  let update = 900000;
  async function charge(value: 'on' | 'off' | 'default', replyTo?: number) {
    const id = ++update;
    const response = await app.inject({ method: 'POST', url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': secret },
      payload: { update_id: id, message: { message_id: id, from: { id: 12345 },
        chat: { id: 12345, type: 'private' }, text: `/charge ${value}`,
        ...(replyTo === undefined ? {} : { reply_to_message: { message_id: replyTo } }) } } });
    expect(response.statusCode).toBe(200);
  }
  async function settle(callId: string, prompt = 100) {
    expect(await reply(callId, now, prompt, ++update)).toBe('accepted');
    await payments.advance(callId); move(1001); await payments.advance(callId);
    expect((await payments.getSummary(callId)).status).toBe('settled');
    gateway.state = { status: 'absent' };
  }
  async function freeInitial() {
    await charge('off');
    return calls.createCall({ expertId, question: 'Free question?', topic: 'Research' });
  }
  async function financialCounts() {
    return (await pool.query<{ escrows: number; budgets: number; payouts: number; dispatches: number }>(`SELECT
      (SELECT count(*)::int FROM call_escrows) escrows,
      (SELECT count(*)::int FROM budget_rounds) budgets,
      (SELECT count(*)::int FROM payouts) payouts,
      (SELECT count(*)::int FROM payment_dispatches d JOIN call_escrows e ON e.escrow_address=d.escrow_address) dispatches`)).rows[0];
  }

  it('serves a free expert without a wallet or financial arguments and never touches the gateway or budget', async () => {
    await charge('off');
    await pool.query('UPDATE experts SET wallet_address=NULL WHERE id=$1', [expertId]);
    const before = await payments.consultations.get(sessionId);
    const derive = vi.spyOn(gateway, 'deriveEscrow');
    const read = vi.spyOn(gateway, 'read');
    gateway.failRead = true;
    const response = await app.inject({ method: 'POST', url: '/calls', payload: {
      expertId, question: 'Free question?', topic: 'Research',
      buyerWallet: '11111111111111111111111111111115', sessionId: randomUUID(), requestId: randomUUID(),
    } });
    expect(response.statusCode).toBe(201);
    const call = response.json<{ callId: string }>();
    expect(response.json()).toMatchObject({ billing: 'free', status: 'open', expert: { identity: 'hidden' } });
    expect(response.json()).not.toHaveProperty('payment');
    move(10 * config.responseTimeoutMs);
    await payments.runBatch();
    expect(messenger.deliveries).toHaveLength(1);
    expect(messenger.deliveries[0]!.content).toContain('This question is unpaid, according to your settings.');
    expect(messenger.deliveries[0]!.content).not.toMatch(/deadline|fee|amount|round \d/i);
    expect(await reply(call.callId, now, 100, ++update)).toBe('accepted');
    expect((await pool.query("SELECT release_status FROM messages WHERE author='expert'")).rows).toEqual([{ release_status: 'not_required' }]);
    expect((await calls.getCall(call.callId)).messages).toMatchObject([{ billing: 'free', content: privateAnswer }]);
    expect(await financialCounts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
    expect((await pool.query<{ n: number }>('SELECT count(*)::int n FROM budget_accounts')).rows[0]!.n).toBe(1);
    expect(await payments.consultations.get(sessionId)).toEqual(before);
    expect(derive).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
  });

  it.each(['initial', 'followup'])('preserves the maximum rendered free %s within the Telegram limit', async operation => {
    await charge('off');
    const content = 'Q'.repeat(4096 - freeQuestionEnvelope('').length);
    if (operation === 'initial') {
      expect(await calls.createCall({ expertId, topic: 'Research', question: content })).toMatchObject({ billing: 'free' });
    } else {
      const call = await freeInitial();
      expect(await reply(call.callId, now, 100, ++update)).toBe('accepted');
      expect(await calls.addUserMessage(call.callId, content)).toMatchObject({ billing: 'free' });
    }
    expect(messenger.deliveries.at(-1)!.content).toBe(freeQuestionEnvelope(content));
    expect(messenger.deliveries.at(-1)!.content.length).toBeLessThanOrEqual(4096);
    expect(await financialCounts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
  });

  it('requires wallet, request and session only when a paid expert is selected', async () => {
    const terms = { expertId, question: 'Paid?', topic: 'Research' };
    await expect(calls.createCall(terms)).rejects.toMatchObject({ code: 'BUYER_WALLET_INVALID' });
    await expect(calls.createCall({ ...terms, buyerWallet: buyer })).rejects.toMatchObject({ code: 'REQUEST_ID_REQUIRED' });
    await expect(calls.createCall({ ...terms, buyerWallet: buyer, requestId: randomUUID() })).rejects.toMatchObject({ code: 'SESSION_REQUIRED' });
    await pool.query('UPDATE experts SET wallet_address=NULL WHERE id=$1', [expertId]);
    await expect(create()).rejects.toMatchObject({ code: 'EXPERT_WALLET_MISSING' });
    expect(await financialCounts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
  });

  it('rejects topic routing with mixed billing and allows explicit selection without spending', async () => {
    const second = (await pool.query<{ id: string }>(`INSERT INTO experts(name,specialty,telegram_user_id,charges)
      VALUES('Another private name','Research',67890,false) RETURNING id`)).rows[0]!.id;
    const response = await app.inject({ method: 'POST', url: '/calls', payload: { question: 'Choose?', topic: 'research' } });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'EXPERT_SELECTION_REQUIRED' } });
    expect(response.body).not.toMatch(/Paid expert|Another private name|12345|67890/);
    expect((await pool.query<{ n: number }>('SELECT count(*)::int n FROM calls')).rows[0]!.n).toBe(0);
    expect(await calls.createCall({ expertId: second, question: 'Choose free', topic: 'Research' })).toMatchObject({ billing: 'free' });
  });

  it('routes a homogeneous topic and excludes experts with pending calls from the mixed-mode check', async () => {
    await create();
    await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,charges)
      VALUES('Free expert','Research',67890,false)`);
    expect(await calls.createCall({ question: 'Available free?', topic: 'research' })).toMatchObject({ billing: 'free' });
  });

  it('routes concurrent homogeneous requests to separate available experts', async () => {
    await charge('off');
    await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,charges) VALUES('Second free expert','Research',67890,false)`);
    const results = await Promise.all([
      calls.createCall({ question: 'First free?', topic: 'Research' }),
      calls.createCall({ question: 'Second free?', topic: 'Research' }),
    ]);
    expect(new Set(results.map(call => call.expert.id)).size).toBe(2);
    expect(results.every(call => call.billing === 'free')).toBe(true);
    expect(await financialCounts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
  });

  it('keeps paid/free/paid messages, receipts and authorization separate with exactly two escrows', async () => {
    const call = await funded();
    await settle(call.callId);
    await charge('off', 100);
    const beforeFree = await payments.consultations.get(sessionId);
    const free = await calls.addUserMessage(call.callId, 'Unpaid follow-up?');
    expect(free).toMatchObject({ status: 'open', billing: 'free' }); expect(free).not.toHaveProperty('payment');
    expect((await calls.getCall(call.callId))).toMatchObject({ billing: 'free', messages: [{ billing: 'paid', round: 1 }] });
    expect(await reply(call.callId, now, 101, ++update)).toBe('accepted');
    expect(await payments.consultations.get(sessionId)).toEqual(beforeFree);
    await charge('on', 101);
    const paid = await calls.addUserMessage(call.callId, 'Paid again?', buyer, { sessionId, requestId: randomUUID() });
    expect(paid).toMatchObject({ billing: 'paid', payment: { round: 2 } });
    expect(paid.payment!.escrow).not.toBe(call.payment!.escrow);
    gateway.state = { status: 'open' }; await payments.confirmDeposit(call.callId, 'second-deposit');
    expect(await reply(call.callId, now, 102, ++update)).toBe('accepted');
    const held = await calls.getCall(call.callId);
    expect(held.messages).toMatchObject([{ billing: 'free', replyTo: { messageId: free.messageId } }]);
    expect(held.messages[0]).not.toHaveProperty('round');
    expect((await pool.query("SELECT release_status FROM messages WHERE reply_to_message_id=$1 AND author='expert'", [paid.messageId])).rows).toEqual([{ release_status: 'held' }]);
    await calls.stopResponses(call.callId); // Accepted before stop still settles.
    await payments.advance(call.callId); move(1001); await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).messages).toMatchObject([{ billing: 'paid', round: 2, replyTo: { messageId: paid.messageId } }]);
    expect((await calls.getCall(call.callId)).messages).toEqual([]);
    expect(await financialCounts()).toEqual({ escrows: 2, budgets: 2, payouts: 2, dispatches: 2 });
    expect((await payments.consultations.get(sessionId)).spentAmount).toBe('12');
  });

  it('stops the pending free question after a paid round without changing its settlement', async () => {
    const call = await funded(); await settle(call.callId); await charge('off');
    await calls.addUserMessage(call.callId, 'Free follow-up?');
    const before = await payments.consultations.get(sessionId);
    expect(await calls.stopResponses(call.callId)).toMatchObject({ status: 'closed', billing: 'free' });
    expect(await calls.stopResponses(call.callId)).not.toHaveProperty('payment');
    expect(await reply(call.callId, now, 101, ++update)).toBe('ignored_closed_call');
    expect((await payments.getSummary(call.callId)).status).toBe('settled');
    expect((await calls.getCall(call.callId)).messages).toMatchObject([{ billing: 'paid', round: 1 }]);
    expect(await payments.consultations.get(sessionId)).toEqual(before);
    expect(messenger.notices.filter(text => text.includes('Answers are no longer accepted for this call.'))).toHaveLength(1);
  });

  it('does not let ending the old paid session stop a subsequent free question', async () => {
    const call = await funded(); await settle(call.callId); await charge('off');
    await calls.addUserMessage(call.callId, 'Free follow-up?');
    await payments.endSession(sessionId);
    expect(await reply(call.callId, now, 101, ++update)).toBe('accepted');
    expect((await calls.getCall(call.callId)).messages.map(message => message.billing)).toEqual(['paid', 'free']);
  });

  it('supports a free initial question followed by the first paid escrow and restores the answered call on expiry', async () => {
    const call = await freeInitial(); expect(await reply(call.callId, now, 100, ++update)).toBe('accepted');
    await charge('on');
    const paid = await calls.addUserMessage(call.callId, 'First paid?', buyer, { sessionId, requestId: randomUUID() });
    expect(paid.payment!.round).toBe(1);
    expect(await calls.stopResponses(call.callId)).toMatchObject({ status: 'answered', billing: 'paid', payment: { round: 1, status: 'unfunded_expired' } });
    await payments.advance(call.callId);
    await charge('off');
    expect(await calls.addUserMessage(call.callId, 'Free again?')).toMatchObject({ status: 'open', billing: 'free' });
  });

  it('uses call overrides for future quotes and returns to the global value with default', async () => {
    const call = await freeInitial(); await charge('on');
    await charge('off', 100);
    expect(await reply(call.callId, now, 100, ++update)).toBe('accepted');
    expect(await calls.addUserMessage(call.callId, 'Override free?')).toMatchObject({ billing: 'free' });
    expect(await reply(call.callId, now, 101, ++update)).toBe('accepted');
    await charge('default', 100);
    expect(await calls.addUserMessage(call.callId, 'Global paid?', buyer, { sessionId, requestId: randomUUID() })).toMatchObject({ billing: 'paid', payment: { round: 1 } });
  });

  it('replays a paid quote after charging is disabled and rejects changed replay terms', async () => {
    const requestId = randomUUID();
    const terms = { expertId, question: 'Immutable?', topic: 'Research', buyerWallet: buyer, sessionId, requestId };
    const first = await calls.createCall(terms); await charge('off');
    expect(await new CallService(pool, messenger, payments).createCall(terms)).toEqual(first);
    await expect(calls.createCall({ ...terms, question: 'Changed?' })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect((await pool.query<{ n: number }>('SELECT count(*)::int n FROM call_escrows')).rows[0]!.n).toBe(1);
  });

  it('serializes a quote racing /charge off and leaves the next round free', async () => {
    const blocker = await pool.connect();
    await blocker.query('BEGIN');
    const pid = (await blocker.query<{ pid: number }>('SELECT pg_backend_pid() pid')).rows[0]!.pid;
    await blocker.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [expertId]);
    let pendingCall: ReturnType<typeof create> | undefined;
    let pendingChange: ReturnType<typeof charge> | undefined;
    try {
      pendingCall = create();
      await vi.waitFor(async () => {
        expect((await pool.query<{ n: number }>('SELECT count(*)::int n FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))', [pid])).rows[0]!.n).toBeGreaterThan(0);
      });
      pendingChange = charge('off');
      await blocker.query('COMMIT');
      const call = await pendingCall; await pendingChange;
      expect(call).toMatchObject({ billing: 'paid', status: 'awaiting_deposit' });
      gateway.state = { status: 'open' }; await payments.confirmDeposit(call.callId, 'race-deposit');
      await settle(call.callId);
      expect(await calls.addUserMessage(call.callId, 'Now free?')).toMatchObject({ billing: 'free' });
      expect((await payments.getSummary(call.callId)).fundAmount).toBe('5');
    } finally {
      await blocker.query('ROLLBACK'); blocker.release();
      await Promise.allSettled([pendingCall, pendingChange]);
    }
  });

  it('exposes free creation, follow-up and billing in both MCP mirrors when payments are enabled', async () => {
    await charge('off');
    const client = new Client({ name: 'free-billing-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`));
    try {
      await client.connect(transport as Transport);
      const created = await client.callTool({ name: 'ask_expert', arguments: { question: 'Free through MCP?', topic: 'Research', expertId } });
      expect(created.isError).not.toBe(true);
      const call = created.structuredContent as { callId: string; billing: string };
      expect(call.billing).toBe('free');
      expect(JSON.stringify(created.content)).toContain('free');
      expect(await reply(call.callId, now, 100, ++update)).toBe('accepted');
      const answers = await client.callTool({ name: 'get_answer', arguments: { callId: call.callId } });
      expect(answers.structuredContent).toMatchObject({ billing: 'free', messages: [{ billing: 'free', content: privateAnswer }] });
      const followup = await client.callTool({ name: 'send_followup', arguments: { callId: call.callId, message: 'Still free?' } });
      expect(followup.isError).not.toBe(true);
      expect(followup.structuredContent).toMatchObject({ billing: 'free', status: 'open' });
      expect(JSON.stringify(followup.content)).toContain('free');
      expect(await financialCounts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
    } finally { await client.close(); }
  });

  it('treats all experts and new rounds as free when payments are disabled, keeping preferences saved', async () => {
    await app.close(); app = buildApp({ privacy: syntheticPrivacy, pool, telegram: { messenger, webhookSecret: secret } });
    const disabled = new CallService(pool, messenger, undefined, undefined, syntheticPrivacy);
    await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,charges) VALUES('Free expert','Research',67890,false)`);
    const context = await disabled.getConsultationContext();
    expect(context.experts.every(expert => expert.billing.mode === 'free' && expert.billing.reason === 'payments_disabled' && expert.identity === 'hidden')).toBe(true);
    const call = await disabled.createCall({ question: 'All free?', topic: 'Research' });
    expect(call).toMatchObject({ status: 'open', billing: 'free', expert: { identity: 'hidden' } });
    expect((await pool.query<{ charges: boolean }>('SELECT charges FROM experts WHERE id=$1', [expertId])).rows[0]!.charges).toBe(true);
    expect(await financialCounts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
  });
});
