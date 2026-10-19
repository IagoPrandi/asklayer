import { syntheticPrivacy } from './helpers/privacy.js';
import { randomUUID } from 'node:crypto';
import { beforeAll, beforeEach, afterAll, describe, it, expect, vi } from 'vitest';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { IdentityWindowService } from '../src/identity-windows/service.js';
import type { IdentityWindowGateway } from '../src/identity-windows/gateway.js';
import type { ObservedIdentityPayment } from '../src/preferences/domain.js';
import { identityRequest, type PaymentRequestRow } from '../src/preferences/service.js';
import { buildApp } from '../src/app.js';
import type { PaymentEvent } from '../src/payments/telemetry.js';
import { loadConfig } from '../src/config.js';

const db = process.env.TEST_DATABASE_URL;
if (!db || !new URL(db).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must name a _test database');
const wallet = '11111111111111111111111111111112';
const mint = '11111111111111111111111111111113';
const destinationOwner = '11111111111111111111111111111114';
let pool: DatabasePool;
let now: Date;
let service: IdentityWindowService;
let expertId: string;
let gateway: TestGateway;
let events: PaymentEvent[];
const notices: string[] = [];
let updateId = 70000;
const messenger = { sendMessage: vi.fn(() => Promise.resolve(1)), sendNotice: vi.fn((_user: string, text: string) => { notices.push(text); return Promise.resolve(); }) };
const config = { price: 1000000n, periodSeconds: 86400, requestTtlSeconds: 600, publicUrl: 'https://payments.example' };

class TestGateway implements IdentityWindowGateway {
  payments = new Map<string, ObservedIdentityPayment>();
  expired = false;
  fail = false;
  builds = 0;
  failSimulation = false;
  async terms() { await Promise.resolve(); return { mint, destinationOwner }; }
  async build() {
    await Promise.resolve();
    if (this.failSimulation) throw new Error('Simulation failure with secret');
    return { transaction: `wire-${++this.builds}`, blockhash: 'hash', lastValidBlockHeight: '100' };
  }
  async isBlockhashExpired() { await Promise.resolve(); return this.expired; }
  async findByReference(reference: string) {
    await Promise.resolve();
    if (this.fail) throw new Error('RPC credential secret');
    const payment = this.payments.get(reference);
    return payment ? { status: 'found' as const, payment, blockhashExpired: this.expired } : { status: 'absent' as const, blockhashExpired: this.expired };
  }
}

beforeAll(async () => { pool = createPool(db); await runMigrations(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE telegram_updates,telegram_notices,messages,calls,experts CASCADE');
  now = new Date('2026-10-04T12:00:00Z'); notices.length = 0; events = []; gateway = new TestGateway();
  service = new IdentityWindowService(pool, messenger, config, gateway, event => events.push(event), () => now);
  expertId = (await pool.query<{ id: string }>("INSERT INTO experts (name,specialty,telegram_user_id,wallet_address) VALUES ('Protected Name','Research',12345,$1) RETURNING id", [wallet])).rows[0]!.id;
});
afterAll(async () => { await pool?.end(); });
async function unlock(id = ++updateId) { return service.unlock({ updateId: id, telegramUserId: '12345', valid: true, reply: false }); }
async function requestRow() { return (await pool.query<PaymentRequestRow>('SELECT * FROM expert_identity_payment_requests WHERE expert_id=$1 ORDER BY created_at DESC', [expertId])).rows[0]!; }
function payment(request: PaymentRequestRow): ObservedIdentityPayment {
  return { signature: `signature-${request.id}`, finalized: true, succeeded: true, feePayer: wallet, unexpectedInstructions: 0,
    transfers: [{ sourceOwner: wallet, destinationOwner, mint, amount: BigInt(request.amount) }] };
}

describe('identity window purchase lifecycle', () => {
  it('validates identity configuration at startup and remains unavailable when disabled', async () => {
    expect(() => loadConfig({ DATABASE_URL: db, PAYMENTS_ENABLED: 'false', IDENTITY_WINDOW_PRICE: '-1' })).not.toThrow();
    const disabled = new IdentityWindowService(pool, messenger);
    await disabled.unlock({ updateId: ++updateId, telegramUserId: '12345', valid: true, reply: false });
    expect(notices.at(-1)).toContain('payments are disabled');
    expect((await pool.query('SELECT 1 FROM expert_identity_payment_requests')).rowCount).toBe(0);
  });
  it('copies platform terms, reuses pending requests and delivers one transaction across concurrent POSTs/restarts', async () => {
    await Promise.all([unlock(), unlock()]);
    const row = await requestRow();
    expect(row).toMatchObject({ payer_wallet: wallet, mint, amount: '1000000', destination_owner: destinationOwner, period_seconds: 86400, status: 'pending' });
    const results = await Promise.all([service.transaction(row.id, wallet), service.transaction(row.id, wallet)]);
    expect(results[0]).toEqual(results[1]);
    expect((await pool.query('SELECT 1 FROM expert_identity_payment_requests')).rowCount).toBe(1);
    const restarted = new IdentityWindowService(pool, messenger, { ...config, price: 2n }, gateway, undefined, () => now);
    expect(await restarted.transaction(row.id, wallet)).toEqual(results[0]);
    const replay = ++updateId; await unlock(replay); await unlock(replay);
    expect((await pool.query('SELECT 1 FROM telegram_notices WHERE telegram_update_id=$1', [replay])).rowCount).toBe(1);
    expect(notices.join('\n')).toMatch(/registered name.*registered contact/);
    expect(notices.join('\n')).toContain('network fee in SOL');
    expect(notices.join('\n')).toContain('solana:https://payments.example');
  });
  it('expires an unissued request, refuses an expired blockhash and never regenerates its message', async () => {
    await unlock(); const first = await requestRow();
    now = new Date(now.getTime()+601000);
    expect(await service.confirm(first.id)).toEqual({ status: 'expired' });
    await unlock(); const next = await requestRow();
    expect(next.id).not.toBe(first.id);
    await service.transaction(next.id, wallet);
    const built = gateway.builds; gateway.expired = true;
    await expect(service.transaction(next.id, wallet)).rejects.toMatchObject({ code: 'IDENTITY_PAYMENT_REQUEST_UNAVAILABLE' });
    expect(gateway.builds).toBe(built);
    expect((await requestRow()).tx_message).not.toBeNull();
  });
  it('extends the active window without restoring identity choices, including notices and committed metrics', async () => {
    await unlock(); let row = await requestRow();
    await service.transaction(row.id, wallet); gateway.payments.set(row.reference, payment(row));
    const first = await service.confirm(row.id);
    await service.preferences.apply({ updateId: ++updateId, telegramUserId: '12345' }, { setting: 'identity', value: 'hidden' });
    now = new Date(now.getTime()+1000);
    await unlock(); row = await requestRow();
    await service.transaction(row.id, wallet); gateway.payments.set(row.reference, payment(row));
    const renewed = await service.confirm(row.id);
    if (first.status !== 'credited' || renewed.status !== 'credited') throw new Error('Expected both purchases to be credited');
    expect(renewed.windowExpiresAt.getTime()-first.windowExpiresAt.getTime()).toBe(86400000);
    expect((await pool.query('SELECT identity_disclosure FROM experts WHERE id=$1', [expertId])).rows[0]).toEqual({ identity_disclosure: 'hidden' });
    await service.runBatch();
    expect(notices.some(text => text.includes('was extended. Identity visible to agents: hidden'))).toBe(true);
    expect(events.filter(event => event.stage === 'identity_window_extended')).toHaveLength(1);
  });
  it('requires loopback and the webhook secret to configure runtime ingress', async () => {
    const app = buildApp({ privacy: syntheticPrivacy, pool, identityWindows: service, telegram: { messenger, webhookSecret: 'test-secret' } });
    try {
      const payload = { origin: 'https://new-payments.example' };
      expect((await app.inject({ method: 'PUT', url: '/internal/identity-window-ingress', payload })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url: '/internal/identity-window-ingress', payload,
        headers: { 'x-telegram-bot-api-secret-token': 'test-secret' }, remoteAddress: '192.0.2.1' })).statusCode).toBe(403);
      expect((await app.inject({ method: 'PUT', url: '/internal/identity-window-ingress', payload,
        headers: { 'x-telegram-bot-api-secret-token': 'test-secret' } })).statusCode).toBe(200);
      await unlock();
      expect(notices.at(-1)).toContain('solana:https://new-payments.example');
    } finally { await app.close(); }
  });
  it('retains a credited window after uncertain Telegram delivery without replaying the notice', async () => {
    await unlock(); const row = await requestRow(); await service.transaction(row.id, wallet);
    gateway.payments.set(row.reference, payment(row));
    const failNotice = vi.fn(() => Promise.reject(new Error('Private Telegram failure')));
    const restarted = new IdentityWindowService(pool, { ...messenger, sendNotice: failNotice }, config, gateway);
    await expect(restarted.runBatch()).rejects.toMatchObject({ code: 'TELEGRAM_NOTICE_UNCERTAIN' });
    expect((await requestRow()).status).toBe('credited');
    expect((await pool.query('SELECT status,last_error FROM telegram_notices WHERE identity_payment_request_id=$1', [row.id])).rows[0])
      .toEqual({ status: 'uncertain', last_error: 'TELEGRAM_NOTICE_UNCERTAIN' });
    await restarted.runBatch();
    expect(failNotice).toHaveBeenCalledTimes(1);
  });
  it('confirms a late finalized payment after the request TTL, once across concurrent workers, then expires and notifies once', async () => {
    await unlock(); const row = await requestRow(); await service.transaction(row.id, wallet);
    now = new Date(now.getTime() + 601000); gateway.expired = true; gateway.payments.set(row.reference, payment(row));
    const outcomes = await Promise.all([service.confirm(row.id), service.confirm(row.id)]);
    expect(outcomes.every(outcome => outcome.status === 'credited')).toBe(true);
    expect((await pool.query("SELECT 1 FROM expert_preference_events WHERE new_value='started'")).rowCount).toBe(1);
    await service.runBatch();
    expect(notices.filter(text => text.includes('was started'))).toHaveLength(1);
    now = new Date(now.getTime()+86400000);
    await Promise.all([service.runBatch(), service.runBatch()]);
    expect((await pool.query('SELECT identity_disclosure,identity_window_id FROM experts WHERE id=$1', [expertId])).rows[0])
      .toEqual({ identity_disclosure: 'hidden', identity_window_id: null });
    expect(notices.filter(text => text.includes('window ended'))).toHaveLength(1);
    expect((await pool.query("SELECT 1 FROM expert_preference_events WHERE new_value='expired'")).rowCount).toBe(1);
  });
  it('keeps abandoned transactions pending past TTL until finalized absence beyond blockhash lifetime; RPC failure never expires or opens', async () => {
    await unlock(); const row = await requestRow(); await service.transaction(row.id, wallet);
    now = new Date(now.getTime()+601000);
    expect(await service.confirm(row.id)).toEqual({ status: 'pending' });
    gateway.expired = true; gateway.fail = true;
    await expect(service.confirm(row.id)).rejects.toThrow('could not be verified');
    expect((await requestRow()).status).toBe('pending');
    gateway.fail = false;
    expect(await service.confirm(row.id)).toEqual({ status: 'expired' });
    expect((await pool.query('SELECT 1 FROM expert_identity_windows')).rowCount).toBe(0);
  });
  it('wallet refusal, simulation failure, missing submission and unfinalized transactions never grant a window', async () => {
    await unlock(); const row = await requestRow();
    gateway.failSimulation = true;
    await expect(service.transaction(row.id, wallet)).rejects.toThrow('Simulation');
    expect((await requestRow()).tx_message).toBeNull();
    gateway.failSimulation = false; await service.transaction(row.id, wallet);
    expect(await service.confirm(row.id)).toEqual({ status: 'pending' }); // Wallet refuses, or does not submit.
    gateway.payments.set(row.reference, { ...payment(row), finalized: false });
    expect(await service.confirm(row.id)).toEqual({ status: 'pending' });
    gateway.payments.set(row.reference, { ...payment(row), succeeded: false });
    expect(await service.confirm(row.id)).toEqual({ status: 'rejected', code: 'TRANSACTION_FAILED' });
    expect((await pool.query('SELECT 1 FROM expert_identity_windows')).rowCount).toBe(0);
    expect(identityRequest(await requestRow()).txMessage).toBeTruthy();
    gateway.expired = true;
    expect(await service.confirm(row.id)).toEqual({ status: 'expired' });
  });
  it('uses uniform errors, strict payloads, CORS and rate limits without exposing protected fields', async () => {
    const logs: string[] = [];
    const app = buildApp({ privacy: syntheticPrivacy, pool, identityWindows: service, logger: { level: 'info', redact: [], stream: { write(line) { logs.push(line); } } } });
    try {
      await unlock(); const row = await requestRow(); const url = `/identity-windows/pay/${row.id}`;
      expect((await app.inject({ url })).json()).toEqual({ label: 'AskHuman identity window', icon: `https://payments.example${url}?icon=1` });
      const icon = await app.inject({ url: `${url}?icon=1` });
      expect(icon.headers['content-type']).toContain('image/svg+xml');
      expect(icon.body).toContain('<svg');
      expect((await app.inject({ method: 'OPTIONS', url })).headers['access-control-allow-origin']).toBe('*');
      for (const payload of [{ account: wallet, amount: 1 }, { account: wallet, signature: 'manual' }])
        expect((await app.inject({ method: 'POST', url, payload })).statusCode).toBe(400);
      const wrong = await app.inject({ method: 'POST', url, payload: { account: mint } });
      const unknown = await app.inject({ url: `/identity-windows/pay/${randomUUID()}` });
      expect(wrong.json()).toEqual(unknown.json());
      const delivered = await app.inject({ method: 'POST', url, payload: { account: wallet } });
      expect(delivered.statusCode).toBe(200);
      gateway.payments.set(row.reference, payment(await requestRow())); await service.confirm(row.id);
      expect((await app.inject({ url })).json()).toEqual(unknown.json());
      expect(logs.join('')).not.toMatch(/Protected Name|RPC credential|Simulation failure/);
      for (let i = 0; i < 121; i++) await app.inject({ url });
      expect((await app.inject({ url })).statusCode).toBe(429);
    } finally { await app.close(); }
  });
  it('rejects global purchases via Reply, groups and unknown senders; replay does not send twice', async () => {
    const app = buildApp({ privacy: syntheticPrivacy, pool, identityWindows: service, telegram: { messenger, webhookSecret: 'test-webhook-secret' } });
    const send = (type: string, id: number, reply = false) => app.inject({ method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': 'test-webhook-secret' },
      payload: { update_id: ++updateId, message: { message_id: 1, from: { id }, chat: { id, type }, text: '/unlock', ...(reply ? { reply_to_message: { message_id: 9 } } : {}) } } });
    try {
      await send('group', 12345); await send('private', 98765); await send('private', 12345, true);
      expect((await pool.query('SELECT 1 FROM expert_identity_payment_requests')).rowCount).toBe(0);
      expect(notices.at(-1)).toContain('global');
      await send('private', 12345);
      expect((await pool.query('SELECT 1 FROM expert_identity_payment_requests')).rowCount).toBe(1);
    } finally { await app.close(); }
  });
  it('serves a protected browser checkout, preserves wallet JSON and shows credited/expired states without private identity', async () => {
    await unlock(); const row = await requestRow();
    const app = buildApp({ privacy: syntheticPrivacy, pool, identityWindows: service });
    const page = `/identity-windows/checkout/${row.id}`;
    try {
      const html = await app.inject({ url: page });
      expect(html.statusCode).toBe(200); expect(html.headers['content-type']).toContain('text/html');
      expect(html.body).toContain('Connect Phantom'); expect(html.body).not.toContain('Protected Name');
      expect(html.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(html.headers['referrer-policy']).toBe('no-referrer');
      const status = await app.inject({ url: page + '/status' });
      expect(status.json()).toMatchObject({ payerWallet: wallet, amount: '1000000', cluster: 'devnet', status: 'pending', canPay: true });
      expect(status.body).not.toMatch(/Protected Name|telegram_user_id|contact|tx_message/);
      const redirect = await app.inject({ url: `/identity-windows/pay/${row.id}`, headers: { accept: 'text/html,application/xhtml+xml' } });
      expect(redirect.statusCode).toBe(302); expect(redirect.headers.location).toBe(page);
      expect((await app.inject({ url: `/identity-windows/pay/${row.id}`, headers: { accept: 'application/json' } })).json()).toHaveProperty('label');
      expect((await app.inject({ url: page + '?icon=1' })).statusCode).toBe(400);
      expect((await app.inject({ url: '/identity-windows/checkout/not-a-uuid' })).statusCode).toBe(404);
      await service.transaction(row.id, wallet); gateway.payments.set(row.reference, payment(row)); await service.confirm(row.id);
      expect((await app.inject({ url: page + '/status' })).json()).toMatchObject({ status: 'credited', canPay: false, signature: `signature-${row.id}` });
      now = new Date(now.getTime()+1000); await unlock(); const next = await requestRow(); now = new Date(now.getTime()+601000);
      expect(await service.checkout(next.id)).toMatchObject({ status: 'expired', canPay: false });
      expect(notices.join('\n')).toContain('Pay with Phantom in your browser: https://payments.example/identity-windows/checkout/');
    } finally { await app.close(); }
  });
  it('does not offer a Devnet browser checkout for localnet requests', async () => {
    await unlock(); const row = await requestRow();
    const local = new IdentityWindowService(pool, messenger, { ...config, cluster: 'localnet' }, gateway);
    await expect(local.checkout(row.id)).rejects.toMatchObject({ code: 'IDENTITY_CHECKOUT_DEVNET_ONLY' });
  });
});
