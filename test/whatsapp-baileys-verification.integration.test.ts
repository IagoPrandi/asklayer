import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { proto } from '@whiskeysockets/baileys';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { normalizeBaileysMessages, normalizeBaileysStatuses } from '../src/whatsapp/baileys/events.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { BaileysSession } from '../src/whatsapp/baileys/session.js';
import { BaileysTransportVerification, OperatorReviewedVerificationPrivacy, VERIFICATION_TEXT } from '../scripts/lib/baileys-transport-verification.js';
import { buildTransportVerificationPanel } from '../scripts/whatsapp-baileys-transport-test.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test')) throw new Error('Dedicated test database required');
const binding = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const chat = '771@lid';
let pool: DatabasePool, service: BaileysTransportVerification, inbox: WhatsAppInbox;
beforeAll(async () => { pool = createPool(url); await runMigrations(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts CASCADE');
  await withTransaction(pool, c => bindBaileysAccount(c, binding, binding.accountJid));
  service = new BaileysTransportVerification(pool, binding); await service.initialize();
  inbox = new WhatsAppInbox(pool, binding.namespace, binding, service);
});
afterAll(async () => { await pool.end(); });
const event = (content: string, jid = chat, replyTo?: string) => normalizeBaileysMessages(binding, binding.accountJid, {
  type: 'notify', messages: [{ key: { id: randomUUID(), remoteJid: jid, fromMe: false }, messageTimestamp: Math.floor(Date.now()/1000),
    message: replyTo ? { extendedTextMessage: { text: content, contextInfo: { stanzaId: replyTo, participant: binding.accountJid, remoteJid: jid } } }
      : { conversation: content } }],
});
async function drain() { for (let i=0;i<20;i++) if (!await inbox.processOne()) return; throw new Error('Inbox failed to drain'); }
async function claim() { const run = await service.begin(); await inbox.persist(event(run.message)); await drain(); return run; }
async function confirmed() { const run = await claim(); await service.confirm(run.runId); return run; }
function outbox() {
  const send = vi.fn((input: { externalMessageId?: string }) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! }));
  return { send, value: new ChannelOutbox(pool, { prepareMessageId: () => `AHB${randomUUID().replaceAll('-','').toUpperCase()}`, send },
    new OperatorReviewedVerificationPrivacy(service), service.authorize, binding) };
}

describe('Isolated real-account transport verification boundaries', () => {
  it('requires a valid capability, commits a hashed claim once and pins the first authenticated participant', async () => {
    const run = await service.begin();
    for (const value of [event('Personal message'), event(`LINK ${'A'.repeat(32)}`), event(run.message, chat, 'other')])
      expect((await inbox.persist(value)).received).toBe(0);
    const message = event(run.message);
    await Promise.all([inbox.persist(message), inbox.persist(message)]); await drain();
    await inbox.persist(event(run.message, '772@lid')); await drain();
    expect((await pool.query('SELECT content,reason FROM channel_inbox_events')).rows)
      .toEqual([{ content: null, reason: 'verification_identity_claim' }]);
    expect((await service.status())?.maskedParticipant).toBe('••••771');
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM channel_link_challenges')).rowCount).toBe(0);
  });
  it('rechecks expiry after durable admission and does not create an identity before operator confirmation', async () => {
    const run = await service.begin(); await inbox.persist(event(run.message));
    await pool.query("UPDATE askhuman_transport_verification.runs SET expires_at=now()-interval '1 second'");
    await drain(); await expect(service.confirm(run.runId)).rejects.toThrow('BAILEYS_VERIFICATION_RUN_EXPIRED');
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
  });
  it('creates only an explicitly named diagnostic fixture without Telegram IDs or a charging override', async () => {
    const run = await confirmed();
    expect((await pool.query('SELECT name,telegram_user_id,charges FROM experts')).rows)
      .toEqual([{ name: 'Transport verification fixture', telegram_user_id: null, charges: true }]);
    expect((await pool.query('SELECT external_user_id,consent_version FROM expert_channel_identities')).rows)
      .toEqual([{ external_user_id: chat, consent_version: 'transport-verification-only-1' }]);
    await expect(service.confirm(run.runId)).rejects.toThrow('BAILEYS_VERIFICATION_CLAIM_REQUIRED');
    await expect(service.begin()).rejects.toThrow('BAILEYS_VERIFICATION_ALREADY_CONFIRMED');
  });
  it('requires review of the exact envelope and never claims native-model inspection for a human-reviewed diagnostic', async () => {
    const run = await confirmed(), reviewed = await service.review(run.runId), box = outbox();
    expect(reviewed.envelope).toContain(VERIFICATION_TEXT);
    await expect(service.approve(run.runId, '0'.repeat(64))).rejects.toThrow('BAILEYS_VERIFICATION_REVIEW_CHANGED');
    expect(await service.inspectReviewedEnvelope(reviewed.envelope)).toEqual({ status: 'review_required', reasons: ['uncertain'] });
    const input = await service.approve(run.runId, reviewed.reviewDigest);
    await box.value.enqueueText(input);
    expect((await pool.query('SELECT inspection_policy FROM channel_outbox')).rows)
      .toEqual([{ inspection_policy: 'transport-verification-operator-review-1' }]);
    expect(await service.inspectReviewedEnvelope(reviewed.envelope+'changed')).toEqual({ status: 'review_required', reasons: ['uncertain'] });
  });
  it('sends once and records exact receipts and Reply without creating domain answers', async () => {
    const run = await confirmed(), reviewed = await service.review(run.runId), box = outbox();
    const input = await service.approve(run.runId, reviewed.reviewDigest);
    const queued = await box.value.enqueueText(input);
    await Promise.all([box.value.dispatchOne(queued.outboxId), box.value.dispatchOne(queued.outboxId)]);
    const mapping = (await pool.query<{ external_message_id: string }>('SELECT external_message_id FROM channel_outbox')).rows[0]!;
    const status = normalizeBaileysStatuses(binding, binding.accountJid, [{ key: { id: mapping.external_message_id, fromMe: true, remoteJid: chat },
      update: { status: proto.WebMessageInfo.Status.READ } }]);
    await inbox.persist(status); await inbox.persist(event('VERIFIED', chat, mapping.external_message_id)); await drain();
    expect(await service.status()).toMatchObject({ sendState: 'accepted', read: true, replyMapped: true, crossChannelLinkVerified: false });
    await new WhatsAppInbox(pool, binding.namespace, binding, new BaileysTransportVerification(pool, binding)).reconcile();
    await box.value.enqueueText(input); await box.value.dispatchOne(queued.outboxId);
    expect(box.send).toHaveBeenCalledTimes(1);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
  });
  it('excludes unrelated personal text even after diagnostic consent and refuses an existing identity', async () => {
    await confirmed(); expect((await inbox.persist(event('Private unrelated conversation'))).received).toBe(0);
    expect((await inbox.persist(event('VERIFIED'))).received).toBe(0);
    await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts CASCADE');
    await withTransaction(pool, c => bindBaileysAccount(c, binding, binding.accountJid));
    const run = await claim();
    const expert = (await pool.query<{id:string}>("INSERT INTO experts(name,specialty) VALUES('Existing account','Research') RETURNING id")).rows[0]!;
    await pool.query("INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id) VALUES($1,'whatsapp',$2,$3)", [expert.id,binding.namespace,chat]);
    await expect(service.confirm(run.runId)).rejects.toThrow('BAILEYS_VERIFICATION_EXISTING_IDENTITY');
  });
  it('protects the local panel origin and per-process token and exposes no general sender', async () => {
    const box = outbox();
    const session = new BaileysSession(() => Promise.reject(new Error('No socket in panel test')));
    const app = buildTransportVerificationPanel(service, {session, outbox:box.value}, 3114);
    try {
      const host = {host:'127.0.0.1:3114'};
      expect((await app.inject({url:'/status'})).statusCode).toBe(403);
      expect((await app.inject({method:'POST',url:'/begin',headers:{...host,origin:'http://127.0.0.1:3114'},payload:{}})).statusCode).toBe(403);
      const page = await app.inject({url:'/',headers:host});
      expect(page.statusCode).toBe(200); expect(page.headers['x-frame-options']).toBe('DENY');
      const token = /'x-askhuman-local-token':'([^']+)'/.exec(page.body)![1]!;
      expect((await app.inject({method:'POST',url:'/begin',headers:{...host,origin:'http://127.0.0.1:3114','x-askhuman-local-token':token},payload:{}})).statusCode).toBe(200);
      expect((await app.inject({method:'POST',url:'/send',headers:{...host,origin:'http://127.0.0.1:3114','x-askhuman-local-token':token},payload:{recipient:'arbitrary',content:'arbitrary'}})).statusCode).toBe(409);
      expect(box.send).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('executes the served browser script and generates a code on a real authenticated button request', async () => {
    const box = outbox();
    const session = new BaileysSession(() => Promise.reject(new Error('No socket in panel test')));
    vi.spyOn(session, 'status').mockReturnValue({ ...session.status(), connection: 'connected' });
    const app = buildTransportVerificationPanel(service, { session, outbox: box.value }, 3114);
    type Element = { textContent: string; disabled: boolean; onclick: (() => Promise<void>) | null };
    const elements = Object.fromEntries(['connection','error','status','begin','code','confirm','review','envelope','send']
      .map(id => [id, { textContent: '', disabled: false, onclick: null }])) as Record<string,Element>;
    try {
      const page = await app.inject({ url: '/', headers: { host: '127.0.0.1:3114' } });
      const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(page.body)![1]!;
      const fetch = async (path: string, options: { method?: string; headers?: Record<string,string>; body?: string } = {}) => {
        const response = await app.inject({ method: options.method === 'POST' ? 'POST' : 'GET', url: path,
          headers: { host: '127.0.0.1:3114', origin: 'http://127.0.0.1:3114', ...options.headers },
          ...(options.body ? { payload: options.body } : {}) });
        return { ok: response.statusCode === 200, json: () => Promise.resolve(response.json<unknown>()) };
      };
      runInNewContext(script, { document: { getElementById: (id: string) => elements[id] }, fetch, setInterval: () => 1 });
      await vi.waitFor(() => expect(elements.connection!.textContent).toBe('Connection: connected'));
      await elements.begin!.onclick!();
      expect(elements.code!.textContent).toMatch(/^LINK [A-Za-z0-9_-]{32}\nExpires: /);
      expect(elements.error!.textContent).toBe('');
      expect((await service.status())?.state).toBe('awaiting_claim');
      expect((await pool.query('SELECT 1 FROM channel_outbox')).rowCount).toBe(0);
      expect(box.send).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
});
