import { createHash } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { beforeAll, beforeEach, afterAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { CallService } from '../src/services/call-service.js';
import { PaymentService, type RoundRow } from '../src/payments/service.js';
import type {
  PaymentGateway,
  PaymentObservation,
  PaymentQuote,
} from '../src/payments/gateway.js';
import type { PaymentConfig } from '../src/payments/config.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import type { ExpertMessenger } from '../src/telegram/client.js';

const buyer = '11111111111111111111111111111112';
const expertWallet = '11111111111111111111111111111113';
const secret = 'payment_webhook_secret_123';
const config: PaymentConfig = {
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
        createHash('sha256').update(quote.callId).digest(),
      ),
    );
  }
  async read(): Promise<PaymentObservation> {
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
  async sendMessage(_user: string, content: string): Promise<number> {
    await Promise.resolve();
    if (this.fail) throw new Error('Telegram send failed');
    const id = 100 + this.deliveries.length;
    this.deliveries.push({ id, content });
    return id;
  }
  async sendNotice(_user: string, content: string): Promise<void> {
    await Promise.resolve();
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
    'TRUNCATE telegram_updates, telegram_messages, messages, calls, experts CASCADE',
  );
  now = new Date('2026-10-02T12:00:00Z');
  gateway = new FakePaymentGateway();
  messenger = new FakeMessenger();
  payments = new PaymentService(pool, messenger, config, gateway, () => now);
  calls = new CallService(pool, messenger, payments);
  app = buildApp({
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
    buyerWallet: buyer,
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
async function row(callId: string) {
  return (
    await pool.query<RoundRow & { last_error: string | null }>(
      'SELECT * FROM call_escrows WHERE call_id = $1',
      [callId],
    )
  ).rows[0]!;
}

describe('off-chain payment domain', () => {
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
        buyerWallet: buyer,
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
    const restarted = new PaymentService(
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
    const disabled = new CallService(pool, messenger);
    expect((await disabled.getCall(call.callId)).messages).toEqual([]);
    await expect(
      disabled.addUserMessage(call.callId, 'Follow up'),
    ).rejects.toMatchObject({ code: 'PAID_FOLLOWUP_UNAVAILABLE' });
    expect(
      await disabled.recordTelegramReply({
        updateId: 2,
        telegramUserId: '12345',
        replyToMessageId: 100,
        content: 'Other',
      }),
    ).toBe('ignored_payment_round');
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
    } finally {
      await pool.query(
        'DROP TRIGGER fail_test_release ON messages; DROP FUNCTION fail_test_release();',
      );
    }
    const restarted = new PaymentService(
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
