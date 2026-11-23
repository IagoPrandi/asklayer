import { automaticSpecialist } from './helpers/specialist-session.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import type { IdentityWindowGateway } from '../src/identity-windows/gateway.js';
import { IdentityWindowService } from '../src/identity-windows/service.js';
import type { ObservedIdentityPayment } from '../src/preferences/domain.js';
import type { PaymentRequestRow } from '../src/preferences/service.js';

const db = process.env.TEST_DATABASE_URL;
if (!db || !new URL(db).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must name a _test database');
const wallet = '11111111111111111111111111111112';
const mint = '11111111111111111111111111111113';
const destinationOwner = '11111111111111111111111111111114';
const userId = 710001;
const secret = 'test-preference-webhook';
const privateName = 'Protected Specialist Name';
const privateContact = 'private-person@example.com';
let pool: DatabasePool;
let app: FastifyInstance;
let windows: IdentityWindowService;
let gateway: TestIdentityGateway;
let expertId: string;
let now: Date;
let updateId = 810000;
let logs: string[];
let deliveries: { user: string; content: string; messageId?: number }[];
let nextMessageId: number;
let failNotice: boolean;
let noticeAttempts: number;

// Test chain observations exercise the real credit service; no live transaction is sent.
class TestIdentityGateway implements IdentityWindowGateway {
  readonly payments = new Map<string, ObservedIdentityPayment>();
  async terms() { await Promise.resolve(); return { mint, destinationOwner }; }
  async build() { await Promise.resolve(); return { transaction: 'test-wire', blockhash: 'test-blockhash', lastValidBlockHeight: '100' }; }
  async isBlockhashExpired() { await Promise.resolve(); return false; }
  async findByReference(reference: string) {
    await Promise.resolve();
    const payment = this.payments.get(reference);
    return payment ? { status: 'found' as const, payment } : { status: 'absent' as const };
  }
}

const messenger = {
  async sendMessage(user: string, content: string) {
    await Promise.resolve();
    const messageId = nextMessageId++;
    deliveries.push({ user, content, messageId });
    return messageId;
  },
  async sendNotice(user: string, content: string) {
    await Promise.resolve();
    noticeAttempts++;
    if (failNotice) throw new Error(`${privateName}: ${privateContact}`);
    deliveries.push({ user, content });
  },
};

beforeAll(async () => { pool = createPool(db); await runMigrations(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE telegram_updates, telegram_notices, telegram_messages, messages, calls, experts CASCADE');
  now = new Date('2026-10-04T12:00:00Z');
  deliveries = []; logs = []; nextMessageId = 100; failNotice = false; noticeAttempts = 0;
  gateway = new TestIdentityGateway();
  windows = new IdentityWindowService(pool, messenger, {
    price: 1000000n, periodSeconds: 86400, requestTtlSeconds: 600, publicUrl: 'https://payments.example',
  }, gateway, undefined, () => now);
  app = makeApp(windows);
  expertId = (await pool.query<{ id: string }>(
    'INSERT INTO experts (name,specialty,telegram_user_id,wallet_address) VALUES ($1,$2,$3,$4) RETURNING id',
    [privateName, 'Research', userId, wallet])).rows[0]!.id;
});
afterEach(async () => { vi.restoreAllMocks(); await app.close(); });
afterAll(async () => { await pool?.end(); });

function makeApp(identityWindows?: IdentityWindowService) {
  const install=automaticSpecialist(pool,messenger);
  const instance=buildApp({ privacy: syntheticPrivacy, pool, telegram: { messenger, webhookSecret: secret },
    ...(identityWindows ? { identityWindows } : {}), clock: () => now,
    logger: { level: 'info', redact: [], stream: { write(line) { logs.push(line); } } } });
  install(instance);return instance;
}

function send(text: string, options: { reply?: number; user?: number; update?: number;
  chatType?: string; chatId?: number; secret?: string } = {}) {
  const sender = options.user ?? userId;
  const id = options.update ?? ++updateId;
  return app.inject({ method: 'POST', url: '/telegram/webhook',
    headers: { 'x-telegram-bot-api-secret-token': options.secret ?? secret },
    payload: { update_id: id, message: { message_id: id, from: { id: sender },
      chat: { id: options.chatId ?? sender, type: options.chatType ?? 'private' }, text,
      ...(options.reply !== undefined ? { reply_to_message: { message_id: options.reply } } : {}) } } });
}

interface ExpertState { identity_disclosure: string; charges: boolean; contact: string | null }
interface CallState { identity_override: string | null; charges_override: boolean | null }
interface AuditEvent { setting: string; new_value: string; call_id: string | null }
async function row() { return (await pool.query<ExpertState>(
  'SELECT identity_disclosure,charges,contact FROM experts WHERE id=$1', [expertId])).rows[0]!; }
async function audit() { return (await pool.query<AuditEvent>(
  'SELECT setting,new_value,call_id FROM expert_preference_events WHERE expert_id=$1 ORDER BY id', [expertId])).rows; }
function lastNotice() { return deliveries.filter(item => item.messageId === undefined).at(-1)!.content; }
async function buyWindow() {
  await send('/unlock');
  const request = (await pool.query<PaymentRequestRow>(
    "SELECT * FROM expert_identity_payment_requests WHERE expert_id=$1 AND status='pending'", [expertId])).rows[0]!;
  gateway.payments.set(request.reference, { signature: `test-signature-${request.id}`, finalized: true, succeeded: true,
    feePayer: wallet, unexpectedInstructions: 0,
    transfers: [{ sourceOwner: wallet, destinationOwner, mint, amount: BigInt(request.amount) }] });
  expect((await windows.confirm(request.id)).status).toBe('credited');
  await windows.notices.flush();
}
async function createCall(id = expertId) {
  const response = await app.inject({ method: 'POST', url: '/calls',
    payload: { expertId: id, topic: 'Research', question: 'How should I assess this proposal?' } });
  expect(response.statusCode).toBe(201);
  return { callId: response.json<{ callId: string }>().callId,
    prompt: deliveries.filter(item => item.messageId !== undefined).at(-1)!.messageId! };
}

describe('Telegram specialist preference commands', () => {
  it('reports locked defaults, masked contact, wallet and effective charging without a window', async () => {
    await send(`/contact ${privateContact}`);
    await send('/settings');
    expect(lastNotice()).toContain('alias and specialty only');
    expect(lastNotice()).toContain('Identity source: locked');
    expect(lastNotice()).toContain('Contact: *** (registered; masked)');
    expect(lastNotice()).not.toContain(privateContact);
    expect(lastNotice()).toContain(wallet);
    expect(lastNotice()).toContain('Global charging preference: on');
    expect(lastNotice()).toContain('Effective charging: on');
    expect((await row()).identity_disclosure).toBe('hidden');
    expect(JSON.stringify(await audit())).not.toContain(privateContact);
  });

  it('refuses identity changes before payment, allows repeated changes, and enforces exact expiration without a worker', async () => {
    await send('/identity name');
    expect(lastNotice()).toBe('Identity controls are locked. Unlock them with /unlock.');
    expect(await audit()).toHaveLength(0);
    await buyWindow();
    for (const value of ['hidden', 'name', 'name_and_contact', 'hidden', 'name']) {
      expect((await send(`/identity ${value}`)).statusCode).toBe(200);
      expect((await row()).identity_disclosure).toBe(value);
      expect(lastNotice()).toContain('Your window ends at 2026-10-05T12:00:00.000Z UTC');
    }
    // With no contact the effective disclosure is downgraded, without changing the choice.
    await send('/identity name_and_contact');
    expect(lastNotice()).toContain('name only. Your contact stays hidden');
    now = new Date('2026-10-05T12:00:00Z');
    await send('/identity name');
    expect(lastNotice()).toContain('Identity controls are locked');
    expect((await row()).identity_disclosure).toBe('hidden');
    await send('/settings');
    expect(lastNotice()).toContain('Identity source: locked');
    expect((await audit()).filter(event => event.new_value === 'expired')).toHaveLength(1);
  });

  it('reveals contact only with consent and confirms removal immediately', async () => {
    await send(`/contact ${privateContact}`);
    await buyWindow();
    const call = await createCall();
    const getExpert = async () => (await app.inject({ method: 'GET', url: `/calls/${call.callId}` })).json<{ expert: { name?: string; contact?: string; identity: string } }>().expert;
    expect(await getExpert()).toMatchObject({ name: privateName, contact: privateContact, identity: 'name_and_contact' });
    await send('/identity hidden');
    expect(await getExpert()).toMatchObject({ identity: 'hidden' });
    expect(await getExpert()).not.toHaveProperty('name');
    await send('/identity name_and_contact');
    await send('/contact clear');
    expect((await row()).contact).toBeNull();
    expect(lastNotice()).toContain('Contact cleared');
    expect(lastNotice()).toContain('name only. Your contact stays hidden');
    expect(await getExpert()).not.toHaveProperty('contact');
    expect(JSON.stringify(await audit())).not.toContain(privateContact);
  });

  it.each(['person@example.net', 'https://example.org/contact', '@research_contact'])('accepts the restricted contact %s', async contact => {
    await send(`/contact ${contact}`);
    expect((await row()).contact).toBe(contact);
    expect(lastNotice()).toContain('Contact saved');
    expect((await audit()).at(-1)).toMatchObject({ setting: 'contact', new_value: 'set' });
  });

  it.each(['free text', 'person@example.com\n', 'one@example.com\ntwo@example.com', '@handle\u0000', '@handle\u200b',
    'http://example.com', 'https://user:password@example.com', `https://example.com/${'x'.repeat(200)}`])(
    'rejects invalid contact input %j without changing stored contact', async contact => {
      await send(`/contact ${privateContact}`);
      const before = await audit();
      await send(`/contact ${contact}`);
      expect(lastNotice()).toContain('Invalid contact');
      expect((await row()).contact).toBe(privateContact);
      expect(await audit()).toEqual(before);
    });

  it('resolves Reply settings, keeps overrides separate, and restores global values with default', async () => {
    await buyWindow();
    const first = await createCall();
    await send('/identity hidden', { reply: first.prompt });
    await send('/charge off', { reply: first.prompt });
    expect((await row()).identity_disclosure).toBe('name');
    expect((await row()).charges).toBe(true);
    await send('/settings', { reply: first.prompt });
    expect(lastNotice()).toContain('Identity source: call');
    expect(lastNotice()).toContain('Charging source: call');
    expect(lastNotice()).toContain('Call charging preference: off');
    expect(lastNotice()).toContain('whichever comes first');
    await send('/identity default', { reply: first.prompt });
    await send('/charge default', { reply: first.prompt });
    const call = (await pool.query<CallState>('SELECT identity_override,charges_override FROM calls WHERE id=$1', [first.callId])).rows[0]!;
    expect(call.identity_override).toBeNull(); expect(call.charges_override).toBeNull();
    expect(lastNotice()).toContain('override removed');
    expect(lastNotice()).toContain('Charging source: global');
    expect((await audit()).filter(event => event.call_id === first.callId)).toHaveLength(4);
    expect((await pool.query("SELECT * FROM messages WHERE author='expert'")).rowCount).toBe(0);
  });

  it('recognizes original, follow-up and persisted paid reminder mappings even after a newer prompt', async () => {
    const first = await createCall();
    await send('An ordinary answer.', { reply: first.prompt });
    const followup = await app.inject({ method: 'POST', url: `/calls/${first.callId}/messages`, payload: { message: 'And what comes next?' } });
    expect(followup.statusCode).toBe(201);
    const nextPrompt = deliveries.filter(item => item.messageId !== undefined).at(-1)!.messageId!;
    // Persist a paid reminder delivery fixture with the same schema used by the dispatcher.
    const source = (await pool.query<{ original_message_id: string }>('SELECT original_message_id FROM calls WHERE id=$1', [first.callId])).rows[0]!.original_message_id;
    const escrowId = (await pool.query<{ id: string }>(
      `INSERT INTO call_escrows(call_id,round,question_message_id,buyer_wallet,expert_wallet,escrow_address,
        fund_amount,fee_amount,deadline_at,deposit_expires_at,max_dispatch_attempts,status)
       VALUES ($1,1,$2,$3,$3,$4,1000000,0,now()+interval '10 minutes',now()+interval '1 minute',2,'settled') RETURNING id`,
      [first.callId, source, wallet, randomUUID()])).rows[0]!.id;
    const reminder = nextMessageId++;
    await pool.query(`INSERT INTO telegram_messages(telegram_message_id,call_id,expert_id,source_message_id,escrow_id,dispatch_attempt)
      VALUES ($1,$2,$3,$4,$5,2)`, [reminder, first.callId, expertId, source, escrowId]);
    for (const prompt of [first.prompt, nextPrompt, reminder]) {
      await send('/charge off', { reply: prompt });
      expect(lastNotice()).toContain('for this call');
      await send('/charge default', { reply: prompt });
      expect(lastNotice()).toContain('override removed');
    }
    expect((await pool.query("SELECT * FROM messages WHERE author='expert'")).rowCount).toBe(1);
  });

  it('rejects another specialist or unknown Reply uniformly without leaking or changing calls', async () => {
    const other = (await pool.query<{ id: string }>(
      "INSERT INTO experts(name,specialty,telegram_user_id) VALUES ('Other Secret','Research',710002) RETURNING id")).rows[0]!.id;
    const call = await createCall(other);
    for (const command of ['/settings', '/identity hidden', '/charge off']) {
      await send(command, { reply: call.prompt });
      const foreign = lastNotice();
      await send(command, { reply: 999999 });
      expect(lastNotice()).toBe(foreign);
      expect(foreign).not.toContain(call.callId);
      expect(foreign).not.toContain('Other Secret');
    }
    expect((await row()).charges).toBe(true);
    expect((await pool.query<CallState>('SELECT charges_override FROM calls WHERE id=$1', [call.callId])).rows[0]!.charges_override).toBeNull();
    expect(await audit()).toHaveLength(0);
  });

  it('rejects default without Reply, global-only commands with Reply, and overrides on closed calls', async () => {
    await buyWindow();
    for (const command of ['/identity default', '/charge default']) {
      await send(command); expect(lastNotice()).toContain('only as a Reply');
    }
    const call = await createCall();
    await send(`/contact ${privateContact}`, { reply: call.prompt });
    expect(lastNotice()).toContain('Contact settings are global');
    await send('/unlock', { reply: call.prompt });
    expect(lastNotice()).toContain('purchases are global');
    const stopped = await app.inject({ method: 'POST', url: `/calls/${call.callId}/stop-responses` });
    expect(stopped.statusCode).toBe(200);
    for (const command of ['/identity hidden', '/identity default', '/charge off', '/charge default']) {
      await send(command, { reply: call.prompt });
      expect(lastNotice()).toContain('This call is closed');
    }
    await send('/settings', { reply: call.prompt });
    expect(lastNotice()).toContain('overrides no longer apply');
    expect((await row()).contact).toBeNull();
  });

  it('clears identity overrides at expiry but retains charging overrides', async () => {
    await buyWindow(); const call = await createCall();
    await send('/identity hidden', { reply: call.prompt });
    await send('/charge off', { reply: call.prompt });
    now = new Date('2026-10-05T12:00:00Z');
    await send('/settings', { reply: call.prompt });
    expect(lastNotice()).toContain('Identity source: locked');
    expect(lastNotice()).toContain('Charging source: call');
    const state = (await pool.query<CallState>('SELECT identity_override, charges_override FROM calls WHERE id=$1', [call.callId])).rows[0]!;
    expect(state).toEqual({ identity_override: null, charges_override: false });
    expect(deliveries.some(item => item.content.includes('Your identity window ended'))).toBe(true);
  });

  it('requires a wallet to enable charging and preserves choices without effect when platform payments are disabled', async () => {
    await app.close(); app = makeApp();
    await pool.query('UPDATE experts SET wallet_address=NULL,charges=false WHERE id=$1', [expertId]);
    await send('/charge on');
    expect(lastNotice()).toContain('Add your wallet with /wallet');
    expect((await row()).charges).toBe(false);
    await send(`/wallet ${wallet}`);
    await send('/charge on');
    expect((await row()).charges).toBe(true);
    expect(lastNotice()).toContain('Platform payments are disabled');
    await send('/settings'); expect(lastNotice()).toContain('Global charging preference: on');
    await send('/unlock'); expect(lastNotice()).toContain('payments are disabled');
    const call = await createCall();
    await send('/charge off', { reply: call.prompt });
    await send('/settings', { reply: call.prompt });
    expect(lastNotice()).toContain('Call charging preference: off');
    expect(lastNotice()).toContain('Charging source: platform');
    expect((await pool.query('SELECT 1 FROM call_escrows')).rowCount).toBe(0);
  });

  it('keeps an already paid window usable when purchases and platform payments are disabled', async () => {
    await buyWindow();
    await app.close();
    const disabled = new IdentityWindowService(pool, messenger, undefined, undefined, undefined, () => now);
    app = makeApp(disabled);
    await send('/identity hidden');
    expect((await row()).identity_disclosure).toBe('hidden');
    await send('/identity name');
    expect((await row()).identity_disclosure).toBe('name');
    await send('/settings');
    expect(lastNotice()).toContain('Your window ends at 2026-10-05T12:00:00.000Z UTC');
    expect(lastNotice()).toContain('Platform payments are disabled');
    await send('/unlock');
    expect(lastNotice()).toContain('purchases are unavailable');
    now = new Date('2026-10-05T12:00:00Z');
    await send('/identity name');
    expect(lastNotice()).toContain('Identity controls are locked');
    expect((await row()).identity_disclosure).toBe('hidden');
  });

  it('describes new-window disclosure and renewal visibility alongside fixed purchase terms', async () => {
    await send('/unlock');
    expect(lastNotice()).toContain('no contact is registered');
    for (const term of ['1.000000 test tokens', mint, 'Duration: 86400 seconds', 'network fee in SOL',
      'solana:https://payments.example/identity-windows/pay/', 'Manual transfers do not unlock'])
      expect(lastNotice()).toContain(term);
    await send(`/contact ${privateContact}`);
    await send('/unlock');
    expect(lastNotice()).toContain('specialty and registered name and registered contact');
    await buyWindow();
    await send('/identity hidden');
    await send('/unlock');
    expect(lastNotice()).toContain('Current global visibility: hidden');
    expect(lastNotice()).toContain('Renewal adds 86400 seconds');
    expect(lastNotice()).toContain('Your current window ends at 2026-10-05T12:00:00.000Z UTC');
    expect(lastNotice()).not.toContain(privateName); expect(lastNotice()).not.toContain(privateContact);
  });

  it.each(['/settings', '/unlock', '/identity name', '/charge off', `/contact ${privateContact}`])(
    'rejects group command %s privately and deduplicates its warning', async command => {
      const update = ++updateId;
      for (let i = 0; i < 2; i++) await send(command, { chatType: 'group', chatId: -99, update });
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0]!.user).toBe(String(userId));
      expect(lastNotice()).toContain('only in your private chat');
      expect((await row()).contact).toBeNull(); expect((await row()).charges).toBe(true);
      expect((await pool.query('SELECT 1 FROM expert_identity_payment_requests')).rowCount).toBe(0);
    });

  it('requires the authenticated Telegram sender, matching private chat and webhook secret', async () => {
    for (const command of ['/settings', '/unlock', '/identity name', '/charge off', `/contact ${privateContact}`]) {
      await send(command, { user: 799999 });
      expect((await send(command, { secret: 'incorrect' })).statusCode).toBe(401);
    }
    // D-E24-12: an unknown sender is no longer invited to register on the chat; nothing is delivered and nothing is audited.
    expect(deliveries).toHaveLength(0);
    expect(await audit()).toHaveLength(0);
    await send('/charge off', { chatId: userId + 1 });
    expect(lastNotice()).toContain('only in your private chat');
    expect((await row()).charges).toBe(true);
  });

  it('does not record malformed or unknown slash commands as answers', async () => {
    const call = await createCall();
    for (const command of ['/settings extra', '/identity invalid', '/charge maybe', '/contact', '/identitty name', '/contactclear']) {
      const id = ++updateId;
      const before = noticeAttempts;
      await send(command, { reply: call.prompt, update: id });
      await send(command, { reply: call.prompt, update: id });
      expect(noticeAttempts).toBe(before + 1);
    }
    expect((await pool.query("SELECT 1 FROM messages WHERE author='expert'")).rowCount).toBe(0);
    expect((await row()).charges).toBe(true);
  });

  it('commits one audit event and one notice across concurrent delivery and replay after restart', async () => {
    const id = ++updateId;
    await Promise.all([send('/charge off', { update: id }), send('/charge off', { update: id })]);
    await app.close(); app = makeApp(windows);
    await send('/charge off', { update: id });
    expect(await audit()).toHaveLength(1);
    expect(noticeAttempts).toBe(1); expect(deliveries).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM telegram_notices WHERE telegram_update_id=$1', [id])).rowCount).toBe(1);
  });

  it('rolls back the preference, audit and update when confirmation cannot be queued', async () => {
    const id = ++updateId;
    const enqueue = vi.spyOn(windows.notices, 'enqueue').mockRejectedValueOnce(new Error(privateContact));
    expect((await send('/charge off', { update: id })).statusCode).toBe(500);
    expect((await row()).charges).toBe(true); expect(await audit()).toHaveLength(0);
    expect((await pool.query('SELECT 1 FROM telegram_updates WHERE telegram_update_id=$1', [id])).rowCount).toBe(0);
    enqueue.mockRestore();
    await send('/charge off', { update: id });
    expect((await row()).charges).toBe(false); expect(await audit()).toHaveLength(1);
    expect(logs.join('')).not.toContain(privateContact);
  });

  it('retains committed changes and explicitly records uncertain delivery without blindly replaying', async () => {
    const id = ++updateId; failNotice = true;
    const failed = await send('/charge off', { update: id });
    expect(failed.statusCode).toBe(502);
    expect(failed.json()).toMatchObject({ error: { code: 'TELEGRAM_NOTICE_UNCERTAIN' } });
    expect((await row()).charges).toBe(false); expect(await audit()).toHaveLength(1);
    failNotice = false;
    await send('/charge off', { update: id });
    expect(noticeAttempts).toBe(1);
    expect((await pool.query<{ status: string }>('SELECT status FROM telegram_notices WHERE telegram_update_id=$1', [id])).rows[0]!.status).toBe('uncertain');
    expect(logs.join('')).not.toContain(privateName); expect(logs.join('')).not.toContain(privateContact);
  });

  it('supports bot-addressed commands and logs outcomes without identity, contact or command text', async () => {
    await send(`/contact@AskHumanBot ${privateContact}`);
    await send('/charge@AskHumanBot off');
    await send('/settings@AskHumanBot');
    expect((await row()).contact).toBe(privateContact); expect((await row()).charges).toBe(false);
    expect(logs.join('')).toContain('preference_updated');
    for (const protectedValue of [privateName, privateContact, '/contact', String(userId), wallet])
      expect(logs.join('')).not.toContain(protectedValue);
    await send('Standalone answer');
    expect(lastNotice()).toContain('/settings');
  });
});
