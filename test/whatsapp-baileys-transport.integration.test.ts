import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, open, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { proto, type WASocket, type BaileysEventMap } from '@whiskeysockets/baileys';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { ChannelSendError, type ChannelSend } from '../src/channels/transport.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages, normalizeBaileysStatuses } from '../src/whatsapp/baileys/events.js';
import { BaileysRuntime, startBaileysRuntime } from '../src/whatsapp/baileys/runtime.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { PrivacyService } from '../src/interactions/privacy.js';
import { ChannelIdentityService } from '../src/channels/identities.js';
import { runBaileysVerification } from '../scripts/whatsapp-baileys-verify.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) throw new Error('Dedicated TEST_DATABASE_URL ending in _test required');
const binding = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const chat = '771@lid';
const messageId = () => `AHB${randomUUID().replaceAll('-', '').toUpperCase()}`;
let pool: DatabasePool, inbox: WhatsAppInbox;
const running: BaileysRuntime[] = [];
beforeAll(async () => { pool = createPool(databaseUrl); await runMigrations(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE experts,telegram_updates,channel_inbox_events,whatsapp_service_windows,baileys_accounts CASCADE');
  await withTransaction(pool, c => bindBaileysAccount(c, binding, binding.accountJid));
  inbox = new WhatsAppInbox(pool, binding.namespace, binding);
});
afterEach(async () => { await Promise.all(running.splice(0).map(r => r.stop())); });
afterAll(async () => { await pool?.end(); });
async function identity(jid = chat) {
  const expert = (await pool.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel)
    VALUES('Synthetic Specialist','Research',false,'whatsapp') RETURNING id`)).rows[0]!.id;
  return (await pool.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,
    invitation_consent_at,consent_version) VALUES($1,'whatsapp',$2,$3,now(),'synthetic-v1') RETURNING id`, [expert, binding.namespace, jid])).rows[0]!.id;
}
const terms = (identityId: string, sourceKey = randomUUID(), purpose: 'question' | 'notice' = 'question') => ({
  identityId, operationKey: randomUUID(), sourceKey, purpose, content: 'Synthetic approved text',
});
async function drain(worker = inbox) {
  for (let i = 0; i < 100; i++) if (!await worker.processOne()) return;
  throw new Error('Inbox did not drain');
}
const incoming = (id: string, replyTo?: string, jid = chat): BaileysEventMap['messages.upsert'] => ({ type: 'notify', messages: [{
  key: { id, fromMe: false, remoteJid: jid }, messageTimestamp: Math.floor(Date.now() / 1000),
  message: replyTo ? { extendedTextMessage: { text: 'Synthetic answer', contextInfo: { stanzaId: replyTo, participant: binding.accountJid, remoteJid: jid } } }
    : { conversation: 'Synthetic loose text' },
}] });
const status = (id: string, code = proto.WebMessageInfo.Status.READ, jid = chat) => normalizeBaileysStatuses(binding, binding.accountJid, [{
  key: { id, fromMe: true, remoteJid: jid }, update: { status: code },
}]);
const outboxWith = (send = vi.fn((input: ChannelSend) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! }))) => {
  const transport = { prepareMessageId: messageId, send };
  return { send, transport, outbox: new ChannelOutbox(pool, transport, syntheticPrivacy, async () => {}, binding) };
};
async function runtime(authorize?: ConstructorParameters<typeof ChannelOutbox>[3], selfLid?: string) {
  const ev = new EventEmitter();
  const socket = { ev, user: { id: binding.accountJid, ...(selfLid ? { lid: selfLid } : {}) }, end: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn((jid: string, _content: unknown, options: { messageId: string }) => Promise.resolve({ key: { id: options.messageId, fromMe: true, remoteJid: jid } })) };
  const emit = vi.fn();
  const value = new BaileysRuntime(pool, binding, () => Promise.resolve({ socket: socket as unknown as WASocket, saveCreds: async () => {} }), syntheticPrivacy, emit, authorize);
  running.push(value); await value.start(); ev.emit('connection.update', { connection: 'open' });
  await vi.waitFor(() => expect(value.session.status().connection).toBe('connected'));
  return { value, socket, ev, emit };
}

describe('Baileys M2 durable inbox and exact provenance', () => {
  it('admits a linking capability through the actual socket ingress and worker without enrolling personal traffic', async () => {
    await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,charges)
      VALUES('Synthetic Specialist','Research',12345,false)`);
    const identities = new ChannelIdentityService(pool);
    const pending = await identities.beginLink({ channel: 'telegram', businessAccountId: 'legacy', externalUserId: '12345' });
    const { value, ev, socket } = await runtime();
    const link = incoming('authenticated-link');
    link.messages[0]!.message = { conversation: `LINK ${pending.code}` };
    ev.emit('messages.upsert', link);
    ev.emit('messages.upsert', incoming('private-unconsented'));
    await value.session.flushIngress();
    await vi.waitFor(async () => {
      expect((await pool.query('SELECT state,reason,content FROM channel_inbox_events')).rows)
        .toEqual([{ state: 'processed', reason: 'link_claimed', content: null }]);
    }, { timeout: 5000 });
    expect((await pool.query('SELECT state,destination_user_id FROM channel_link_challenges')).rows)
      .toEqual([{ state: 'claimed', destination_user_id: chat }]);
    expect((await pool.query("SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'")).rowCount).toBe(0);
    expect(socket.sendMessage).not.toHaveBeenCalled();
  });
  it('persists once before processing, survives a new worker and excludes personal/history traffic', async () => {
    await identity();
    const events = normalizeBaileysMessages(binding, binding.accountJid, incoming('one'));
    await Promise.all([inbox.persist(events), inbox.persist(events)]);
    await inbox.persist(normalizeBaileysMessages(binding, binding.accountJid, incoming('personal', undefined, '991@lid')));
    const history = incoming('old'); history.type = 'append';
    await inbox.persist(normalizeBaileysMessages(binding, binding.accountJid, history));
    expect((await pool.query('SELECT state,attempts FROM channel_inbox_events')).rows).toEqual([{ state: 'pending', attempts: 0 }]);
    await drain(new WhatsAppInbox(pool, binding.namespace, binding));
    expect((await pool.query('SELECT state,reason FROM channel_inbox_events')).rows).toEqual([{ state: 'needs_reconciliation', reason: 'channel_workflow_not_enabled' }]);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM whatsapp_service_windows')).rowCount).toBe(0);
  });
  it('binds Reply only to the exact question/account/chat and leaves notices and loose text non-answerable', async () => {
    const id = await identity(); await identity('772@lid');
    const { outbox } = outboxWith();
    const question = await outbox.enqueueText(terms(id)); await outbox.dispatchOne(question.outboxId);
    const notice = await outbox.enqueueText(terms(id, randomUUID(), 'notice')); await outbox.dispatchOne(notice.outboxId);
    const rows = (await pool.query<{ id: string; external_message_id: string }>('SELECT id,external_message_id FROM channel_outbox')).rows;
    const q = rows.find(r => r.id === question.outboxId)!, n = rows.find(r => r.id === notice.outboxId)!;
    for (const value of [incoming('reply', q.external_message_id), incoming('notice', n.external_message_id), incoming('loose'),
      incoming('foreign-chat', q.external_message_id, '772@lid'), incoming('unknown', messageId())]) {
      await inbox.persist(normalizeBaileysMessages(binding, binding.accountJid, value));
    }
    await drain();
    expect((await pool.query('SELECT external_message_id,reply_outbox_id FROM channel_inbox_events WHERE reply_outbox_id IS NOT NULL')).rows)
      .toEqual([{ external_message_id: 'reply', reply_outbox_id: question.outboxId }]);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
  });
  it('keeps early status and Reply events for exact reconciliation when mapping appears', async () => {
    const id = await identity(), planned = messageId();
    await inbox.persist(status(planned));
    await inbox.persist(normalizeBaileysMessages(binding, binding.accountJid, incoming('early-reply', planned)));
    await drain();
    expect((await pool.query("SELECT 1 FROM channel_inbox_events WHERE state='needs_reconciliation'")).rowCount).toBe(2);
    const { send } = outboxWith();
    const outbox = new ChannelOutbox(pool, { send, prepareMessageId: () => planned }, syntheticPrivacy, async () => {}, binding);
    const queued = await outbox.enqueueText(terms(id)); await outbox.dispatchOne(queued.outboxId);
    await inbox.reconcile(); await drain();
    expect((await pool.query('SELECT provider_status FROM channel_outbox')).rows).toEqual([{ provider_status: 'read' }]);
    expect((await pool.query('SELECT reply_outbox_id FROM channel_inbox_events WHERE kind=\'text\'')).rows).toEqual([{ reply_outbox_id: queued.outboxId }]);
    expect((await pool.query(`SELECT d.provider_timestamp,d.observed_at=e.received_at AS observed
      FROM channel_delivery_evidence d JOIN channel_inbox_events e ON e.id=d.event_id`)).rows)
      .toEqual([{ provider_timestamp: null, observed: true }]);
  });
  it('rolls back domain evidence after a crash and processes a durable duplicate once on restart', async () => {
    const { outbox } = outboxWith(); const queued = await outbox.enqueueText(terms(await identity()));
    await outbox.dispatchOne(queued.outboxId);
    const id = (await pool.query<{ external_message_id: string }>('SELECT external_message_id FROM channel_outbox')).rows[0]!.external_message_id;
    const events = status(id); await inbox.persist(events);
    await pool.query(`CREATE FUNCTION synthetic_baileys_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic failure'; END $$;
      CREATE TRIGGER synthetic_baileys_failure BEFORE INSERT ON channel_delivery_evidence FOR EACH ROW EXECUTE FUNCTION synthetic_baileys_failure()`);
    try { await expect(inbox.processOne()).rejects.toThrow('synthetic failure'); }
    finally { await pool.query('DROP TRIGGER synthetic_baileys_failure ON channel_delivery_evidence; DROP FUNCTION synthetic_baileys_failure()'); }
    expect((await pool.query('SELECT 1 FROM channel_delivery_evidence')).rowCount).toBe(0);
    await inbox.persist(events); await drain(new WhatsAppInbox(pool, binding.namespace, binding));
    expect((await pool.query('SELECT attempts,state FROM channel_inbox_events')).rows).toEqual([{ attempts: 2, state: 'processed' }]);
    expect((await pool.query('SELECT 1 FROM channel_delivery_evidence')).rowCount).toBe(1);
  });
});

describe('Baileys M2 outbox claims and uncertainty', () => {
  it('commits the ID before network I/O, claims once concurrently and has no Cloud service-window dependency', async () => {
    const id = await identity();
    const send = vi.fn(async (input: ChannelSend) => {
      expect((await pool.query('SELECT state,external_message_id FROM channel_outbox')).rows)
        .toEqual([{ state: 'sending', external_message_id: input.externalMessageId }]);
      return { state: 'accepted' as const, externalMessageId: input.externalMessageId! };
    });
    const { outbox } = outboxWith(send), input = terms(id);
    const queued = await outbox.enqueueText(input);
    await Promise.all([outbox.dispatchOne(queued.outboxId), outbox.dispatchOne(queued.outboxId)]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await outbox.enqueueText({ ...input, operationKey: randomUUID() })).toEqual(queued);
    await expect(outbox.enqueueText({ ...input, content: 'Changed' })).rejects.toMatchObject({ code: 'CHANNEL_OPERATION_CONFLICT' });
    expect((await pool.query('SELECT state,provider_status FROM channel_outbox')).rows).toEqual([{ state: 'accepted', provider_status: null }]);
  });
  it('revalidates consent, authorization, account and privacy without falling back to Cloud or Telegram', async () => {
    const id = await identity(), { outbox, transport, send } = outboxWith();
    const queued = await outbox.enqueueText(terms(id));
    await expect(new ChannelOutbox(pool, transport, new PrivacyService(), async () => {}, binding).dispatchOne(queued.outboxId))
      .rejects.toMatchObject({ code: 'PRIVACY_CHECK_UNAVAILABLE' });
    await expect(new ChannelOutbox(pool, transport, syntheticPrivacy, () => Promise.reject(new Error('domain revoked')), binding).dispatchOne(queued.outboxId))
      .rejects.toThrow('domain revoked');
    await expect(new ChannelOutbox(pool, transport, syntheticPrivacy, async () => {}).dispatchOne(queued.outboxId)).rejects.toMatchObject({ code: 'WHATSAPP_NOT_READY' });
    await pool.query('UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE id=$1', [id]);
    await expect(outbox.dispatchOne(queued.outboxId)).rejects.toMatchObject({ code: 'WHATSAPP_NOT_READY' });
    expect(send).not.toHaveBeenCalled();
  });
  it('preserves uncertain IDs across restart and reconciles late receipts without resending', async () => {
    const send = vi.fn(() => Promise.reject(new ChannelSendError('delivery_unknown')));
    const { outbox, transport } = outboxWith(send);
    const queued = await outbox.enqueueText(terms(await identity())); await outbox.dispatchOne(queued.outboxId);
    const row = (await pool.query<{ external_message_id: string; state: string }>('SELECT external_message_id,state FROM channel_outbox')).rows[0]!;
    expect(row.state).toBe('delivery_unknown'); expect(row.external_message_id).toMatch(/^AHB/);
    const restarted = new ChannelOutbox(pool, transport, syntheticPrivacy, async () => {}, binding);
    await restarted.recoverInterrupted(); await restarted.dispatchOne(queued.outboxId);
    await inbox.persist(status(row.external_message_id)); await drain();
    expect(send).toHaveBeenCalledTimes(1);
    expect((await pool.query('SELECT state,provider_status FROM channel_outbox')).rows).toEqual([{ state: 'delivery_unknown', provider_status: 'read' }]);
  });
  it('recovers stale claims only in the selected namespace and preserves distinct delivery facts', async () => {
    const { outbox, send } = outboxWith(); const queued = await outbox.enqueueText(terms(await identity()));
    const planned = messageId();
    await pool.query(`UPDATE channel_outbox SET state='sending',external_message_id=$2,claimed_at=now()-interval '1 minute',claim_token=$3 WHERE id=$1`, [queued.outboxId, planned, randomUUID()]);
    const cloud = new ChannelOutbox(pool, { send }, syntheticPrivacy, async () => {});
    await cloud.recoverInterrupted(); expect((await pool.query('SELECT state FROM channel_outbox')).rows[0]).toEqual({ state: 'sending' });
    await outbox.recoverInterrupted(); await outbox.dispatchOne(queued.outboxId); expect(send).not.toHaveBeenCalled();
    for (const code of [proto.WebMessageInfo.Status.READ, proto.WebMessageInfo.Status.DELIVERY_ACK, proto.WebMessageInfo.Status.SERVER_ACK, proto.WebMessageInfo.Status.ERROR])
      await inbox.persist(status(planned, code));
    await inbox.persist(status(planned, proto.WebMessageInfo.Status.READ, '772@lid')); await drain();
    expect((await pool.query('SELECT state,provider_status,provider_failed FROM channel_outbox')).rows)
      .toEqual([{ state: 'delivery_unknown', provider_status: 'read', provider_failed: true }]);
    expect((await pool.query('SELECT 1 FROM channel_delivery_evidence')).rowCount).toBe(4);
  });
});

describe('Baileys M2 real worker lifecycle with simulated authenticated sockets', () => {
  it('uses only the self LID captured from the authenticated socket for quoted authors and keeps the exact output mapping', async () => {
    const id = await identity();
    const { value, socket, ev } = await runtime(async () => {}, '9001@lid');
    const queued = await value.outbox.enqueueText(terms(id));
    await vi.waitFor(() => expect(socket.sendMessage).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const key = (await pool.query<{ external_message_id: string }>('SELECT external_message_id FROM channel_outbox WHERE id=$1', [queued.outboxId])).rows[0]!.external_message_id;
    const reply = incoming('real-style-lid-reply', key);
    reply.messages[0]!.message!.extendedTextMessage!.contextInfo!.participant = '9001@lid';
    ev.emit('messages.upsert', reply); await value.session.flushIngress();
    await vi.waitFor(async () => expect((await pool.query('SELECT reply_outbox_id FROM channel_inbox_events WHERE external_message_id=$1', ['real-style-lid-reply'])).rows)
      .toEqual([{ reply_outbox_id: queued.outboxId }]), { timeout: 5000 });
    socket.user.lid = '9002@lid';
    const changed = incoming('unverified-lid-reply', key);
    changed.messages[0]!.message!.extendedTextMessage!.contextInfo!.participant = '9002@lid';
    ev.emit('messages.upsert', changed); await value.session.flushIngress();
    expect((await pool.query("SELECT 1 FROM channel_inbox_events WHERE reason='invalid_reply_context'")).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
  });
  it('runs socket → durable inbox → worker and dispatches after gates without logging content', async () => {
    const id = await identity(); const { value, socket, ev, emit } = await runtime(async () => {});
    ev.emit('messages.upsert', incoming('runtime-in'));
    await value.session.flushIngress();
    expect((await pool.query('SELECT state FROM channel_inbox_events')).rows).toEqual([{ state: 'pending' }]);
    const queued = await value.outbox.enqueueText(terms(id));
    await vi.waitFor(async () => expect((await pool.query('SELECT state FROM channel_outbox WHERE id=$1', [queued.outboxId])).rows[0]).toEqual({ state: 'accepted' }), { timeout: 5000 });
    const externalId = socket.sendMessage.mock.calls[0]![2].messageId;
    ev.emit('messages.update', [{ key: { id: externalId, fromMe: true, remoteJid: chat }, update: { status: proto.WebMessageInfo.Status.READ } }]);
    await vi.waitFor(async () => expect((await pool.query('SELECT provider_status FROM channel_outbox')).rows[0]).toEqual({ provider_status: 'read' }), { timeout: 5000 });
    expect(JSON.stringify(emit.mock.calls)).not.toMatch(/Synthetic|771@lid|55000000001|AHB/);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
    await value.stop(); ev.emit('messages.upsert', incoming('after-stop')); await value.session.flushIngress();
    expect((await pool.query('SELECT 1 FROM channel_inbox_events WHERE external_message_id=\'after-stop\'')).rowCount).toBe(0);
  });
  it('keeps main-runtime authorization fail-closed until M3/M4 supply domain gates', async () => {
    const { value, socket } = await runtime();
    await expect(value.outbox.enqueueText(terms(await identity()))).rejects.toThrow('BAILEYS_DOMAIN_WORKFLOW_NOT_ENABLED');
    expect(socket.sendMessage).not.toHaveBeenCalled();
  });
  it('closes on persistence failure instead of acknowledging, losing errors or sending a response', async () => {
    await identity(); const { value, socket, ev, emit } = await runtime();
    const broken = vi.spyOn(value.inbox, 'persist').mockRejectedValueOnce(new Error('Private database details'));
    try { ev.emit('messages.upsert', incoming('db-failed')); await value.session.flushIngress(); }
    finally { broken.mockRestore(); }
    expect(value.session.status()).toMatchObject({ connection: 'error', error: 'BAILEYS_INBOX_PERSIST_FAILED' });
    expect(socket.end).toHaveBeenCalled(); expect(socket.sendMessage).not.toHaveBeenCalled();
    expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
    expect(JSON.stringify(emit.mock.calls)).not.toContain('Private database details');
  });
  it('rejects account changes on a live socket before persisting any incoming content', async () => {
    await identity(); const { value, socket, ev } = await runtime(); socket.user.id = '991@lid';
    ev.emit('messages.upsert', incoming('foreign-account')); await value.session.flushIngress();
    expect(value.session.status().connection).toBe('error');
    expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
  });
  it('drains an in-flight dispatcher send before closing the socket and leaves no second claim', async () => {
    const id = await identity(); const { value, socket } = await runtime(async () => {});
    let accept!: () => void;
    socket.sendMessage.mockImplementationOnce((jid, _content, options) => new Promise(resolve => {
      accept = () => resolve({ key: { id: options.messageId, fromMe: true, remoteJid: jid } });
    }));
    await value.outbox.enqueueText(terms(id));
    await vi.waitFor(() => expect(socket.sendMessage).toHaveBeenCalledTimes(1), { timeout: 5000 });
    const stopped = value.stop(); expect(socket.end).not.toHaveBeenCalled(); accept(); await stopped;
    expect((await pool.query('SELECT state FROM channel_outbox')).rows).toEqual([{ state: 'accepted' }]);
    expect(socket.end).toHaveBeenCalledTimes(1); expect(socket.sendMessage).toHaveBeenCalledTimes(1);
  });
  it('refuses an occupied M0 lock and refuses unpaired startup without opening a socket', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'askhuman-baileys-runtime-'));
    const lockPath = join(dir, 'askhuman-session.lock'); const lock = await open(lockPath, 'wx');
    try {
      await expect(startBaileysRuntime(pool, { provider: 'baileys', authDir: dir }, syntheticPrivacy, () => {})).rejects.toThrow('BAILEYS_SESSION_LOCK_UNAVAILABLE');
      await lock.close(); await rm(lockPath);
      await writeFile(join(dir, 'askhuman-account.json'), JSON.stringify(binding));
      await expect(startBaileysRuntime(pool, { provider: 'baileys', authDir: dir }, syntheticPrivacy, () => {})).rejects.toThrow('BAILEYS_PAIRING_REQUIRED');
      await expect(readFile(lockPath)).rejects.toMatchObject({ code: 'ENOENT' });
      expect(JSON.parse(await readFile(join(dir, 'askhuman-account.json'), 'utf8'))).toEqual(binding);
    } finally { await lock.close(); await rm(dir, { recursive: true, force: true }); }
  });
  it('preflights the real verification launcher without a socket and rejects an unpaired lifecycle check', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'askhuman-baileys-verify-'));
    const output = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    try {
      await writeFile(join(dir, 'askhuman-account.json'), JSON.stringify(binding));
      const env = { WHATSAPP_BAILEYS_AUTH_DIR: dir, WHATSAPP_BAILEYS_TEST_DATABASE_URL: databaseUrl };
      await runBaileysVerification(['--check'], env);
      expect(output).toHaveBeenCalledWith(expect.stringContaining('"socketStarted":false'));
      await expect(runBaileysVerification([], env)).rejects.toThrow('BAILEYS_PAIRING_REQUIRED');
      await expect(readFile(join(dir, 'askhuman-session.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect(JSON.parse(await readFile(join(dir, 'askhuman-account.json'), 'utf8'))).toEqual(binding);
    } finally { output.mockRestore(); await rm(dir, { recursive: true, force: true }); }
  });
  it('enforces database session ownership even when the same account file is copied', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'askhuman-baileys-owner-'));
    const owner = await pool.connect();
    try {
      await writeFile(join(dir, 'askhuman-account.json'), JSON.stringify(binding));
      await owner.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [binding.namespace]);
      await expect(startBaileysRuntime(pool, { provider: 'baileys', authDir: dir }, syntheticPrivacy, () => {})).rejects.toThrow('BAILEYS_ACCOUNT_RUNTIME_LOCKED');
      await expect(readFile(join(dir, 'askhuman-session.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      await owner.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [binding.namespace]); owner.release();
      await rm(dir, { recursive: true, force: true });
    }
  });
  it('round-trips additive migration 023 when empty and refuses to discard transport evidence', async () => {
    const down = await readFile(new URL('../src/db/migrations/023_baileys_transport.down.sql', import.meta.url), 'utf8');
    const up = await readFile(new URL('../src/db/migrations/023_baileys_transport.up.sql', import.meta.url), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN'); await client.query(down);
      const legacyExpert = (await client.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges)
        VALUES('Synthetic Legacy Specialist','Research',false) RETURNING id`)).rows[0]!.id;
      const legacyIdentity = (await client.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
        VALUES($1,'whatsapp','200001','55000000002') RETURNING id`, [legacyExpert])).rows[0]!.id;
      const legacyOutbox = (await client.query<{ id: string }>(`INSERT INTO channel_outbox(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy)
        VALUES($1,'legacy-operation','legacy-source','notice','Synthetic legacy notice','synthetic-digest',$2,'synthetic-v1') RETURNING id`, [legacyIdentity, randomUUID()])).rows[0]!.id;
      const legacyEvent = (await client.query<{ id: string }>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,received_at)
        VALUES('200001','legacy-status','status','2026-10-20T12:00:00.123456Z') RETURNING id`)).rows[0]!.id;
      await client.query(`INSERT INTO channel_delivery_evidence(event_id,outbox_id,status,provider_timestamp)
        VALUES($1,$2,'read','2026-10-20T11:59:00Z')`, [legacyEvent, legacyOutbox]);
      await client.query(up);
      expect((await client.query(`SELECT d.observed_at=e.received_at AS exact_observation
        FROM channel_delivery_evidence d JOIN channel_inbox_events e ON e.id=d.event_id`)).rows).toEqual([{ exact_observation: true }]);
      await client.query('ROLLBACK');
      await identity(); await inbox.persist(normalizeBaileysMessages(binding, binding.accountJid, incoming('retained')));
      await client.query('BEGIN'); await expect(client.query(down)).rejects.toThrow('Retain Baileys transport evidence');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
