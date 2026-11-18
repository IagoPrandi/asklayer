import { automaticSpecialist } from './helpers/specialist-session.js';
import { createHmac, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ChannelIdentityService } from '../src/channels/identities.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import type { WhatsAppConfig } from '../src/whatsapp/config.js';
import { WhatsAppSendError } from '../src/whatsapp/client.js';
import { PrivacyService } from '../src/interactions/privacy.js';
import { syntheticPrivacy } from './helpers/privacy.js';
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
    throw new Error('A dedicated TEST_DATABASE_URL ending in _test is required');
const config: WhatsAppConfig = { graphApiVersion: 'v25.0', accessToken: 'synthetic-token', appSecret: 'synthetic-app-secret-only',
    verifyToken: 'synthetic-verify-token-only', wabaId: '100001', phoneNumberId: '200001' };
const source = { channel: 'telegram' as const, businessAccountId: 'legacy', externalUserId: '12345' };
const destination = { channel: 'whatsapp' as const, businessAccountId: '200001', externalUserId: '55000000001' };
let pool: DatabasePool, app: FastifyInstance, inbox: WhatsAppInbox, identities: ChannelIdentityService;
beforeAll(async () => {
    pool = createPool(databaseUrl);
    await runMigrations(pool);
    app = buildApp({ pool, whatsapp: config, processWhatsAppInbox: false, privacy: syntheticPrivacy });
    await app.ready();
    inbox = new WhatsAppInbox(pool, config.phoneNumberId);
    identities = new ChannelIdentityService(pool);
});
beforeEach(async () => { await pool.query('TRUNCATE experts,telegram_updates,whatsapp_service_windows,channel_inbox_events CASCADE'); });
afterAll(async () => { await app?.close(); await pool?.end(); });
const payload = (messages: unknown[] = [], statuses: unknown[] = []) => ({ object: 'whatsapp_business_account', entry: [{ id: '100001', changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '200001' }, messages, statuses } }] }] });
const text = (id: string, content = 'Synthetic text', timestamp = Math.floor(Date.now() / 1000)) => ({ id, from: '55000000001', timestamp: String(timestamp), type: 'text', text: { body: content } });
async function post(value: unknown, secret = config.appSecret) {
    const raw = JSON.stringify(value);
    return app.inject({ method: 'POST', url: '/whatsapp/webhook', headers: { 'content-type': 'application/json',
            'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }, payload: raw });
}
async function expert(telegram: string | null = '12345') {
    return (await pool.query<{
        id: string;
    }>(`INSERT INTO experts(name,specialty,telegram_user_id,charges,preferred_channel,education,email,phone,profile_updated_at)
    VALUES('Synthetic Specialist','Research',$1,false,$2,'Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`, [telegram, telegram ? 'telegram' : 'whatsapp'])).rows[0]!.id;
}
async function whatsappIdentity() {
    const id = await expert(null);
    const identity = (await pool.query<{
        id: string;
    }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp','200001','55000000001',now(),'synthetic-v1') RETURNING id`, [id])).rows[0]!.id;
    await pool.query(`INSERT INTO whatsapp_service_windows VALUES('200001','55000000001',now()-interval '1 minute')`);
    return identity;
}
async function drain() { for (let i = 0; i < 100; i++)
    if (!await inbox.processOne())
        return; throw new Error('Inbox did not drain'); }
describe('M1 channel identity migration and linking', () => {
    it('backfills historical Telegram identities, calls and exact prompt mappings without modifying legacy records', async () => {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('CREATE SCHEMA wa_upgrade_fixture');
            await client.query('SET LOCAL search_path=wa_upgrade_fixture,public');
            await client.query(`CREATE TABLE experts(id uuid PRIMARY KEY,name text,specialty text,telegram_user_id bigint NOT NULL UNIQUE);
        CREATE TABLE calls(id uuid PRIMARY KEY,expert_id uuid,UNIQUE(id,expert_id));
        CREATE TABLE messages(id uuid PRIMARY KEY,call_id uuid,UNIQUE(id,call_id));
        CREATE TABLE telegram_messages(expert_id uuid,telegram_message_id bigint,call_id uuid,source_message_id uuid);`);
            const e = randomUUID(), c = randomUUID(), m = randomUUID();
            await client.query(`INSERT INTO experts VALUES($1,'Synthetic','Research',12345)`, [e]);
            await client.query('INSERT INTO calls VALUES($1,$2)', [c, e]);
            await client.query('INSERT INTO messages VALUES($1,$2)', [m, c]);
            await client.query('INSERT INTO telegram_messages VALUES($1,42,$2,$3)', [e, c, m]);
            await client.query('INSERT INTO telegram_messages VALUES($1,43,$2,$3)', [e, c, m]);
            await client.query(await readFile(new URL('../src/db/migrations/020_expert_channels.up.sql', import.meta.url), 'utf8'));
            expect((await client.query('SELECT external_message_id,source_message_id FROM channel_message_mappings ORDER BY external_message_id')).rows)
                .toEqual([{ external_message_id: '42', source_message_id: m }, { external_message_id: '43', source_message_id: m }]);
            expect((await client.query<{
                channel_identity_id: string;
            }>('SELECT channel_identity_id FROM calls')).rows[0]!.channel_identity_id).toBeTruthy();
            expect((await client.query('SELECT telegram_user_id::text FROM experts')).rows).toEqual([{ telegram_user_id: '12345' }]);
        }
        finally {
            await client.query('ROLLBACK');
            client.release();
        }
    });
    it('supports WhatsApp-only storage and keeps unfinished channel workflows unavailable to consultations', async () => {
        const id = await expert(null);
        const response = await app.inject({ method: 'POST', url: '/calls', payload: { expertId: id, topic: 'Research', question: 'Synthetic question?' } });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toMatchObject({ error: { code: 'EXPERT_CHANNEL_UNAVAILABLE' } });
        expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
        const context = await app.inject({ method: 'GET', url: '/consultation-context' });
        expect(context.statusCode).toBe(200);
        expect(context.body).not.toContain('55000000001');
    });
    it('requires source, destination and fresh source confirmation; stores only hashes and preserves account settings', async () => {
        const id = await expert();
        const challenge = await identities.beginLink(source);
        const stored = JSON.stringify((await pool.query('SELECT * FROM channel_link_challenges')).rows);
        expect(stored).not.toContain(challenge.code);
        await expect(identities.confirmLink(source, challenge.challengeId, 'unreviewed')).rejects.toMatchObject({ code: 'CHANNEL_LINK_INVALID' });
        expect((await post(payload([text('wamid.link', `LINK ${challenge.code}`)]))).statusCode).toBe(200);
        expect(JSON.stringify((await pool.query('SELECT * FROM channel_inbox_events')).rows)).not.toContain(challenge.code);
        await drain();
        await expect(identities.confirmLink({ ...source, externalUserId: '99999' }, challenge.challengeId, 'unreviewed')).rejects.toMatchObject({ code: 'CHANNEL_IDENTITY_NOT_FOUND' });
        await expect(identities.confirmLink(source, challenge.challengeId, 'unreviewed')).rejects.toMatchObject({ code: 'CHANNEL_LINK_REVIEW_REQUIRED' });
        const review = await identities.reviewLink(source, challenge.challengeId);
        expect(review.maskedDestination).toBe('••••0001');
        const linked = await identities.confirmLink(source, challenge.challengeId, review.confirmationDigest);
        expect(linked.identityId).toBeTruthy();
        expect((await pool.query('SELECT id,charges,preferred_channel FROM experts')).rows).toEqual([{ id, charges: false, preferred_channel: 'telegram' }]);
        expect((await pool.query<{
            invitation_consent_at: Date | null;
        }>(`SELECT invitation_consent_at FROM expert_channel_identities WHERE channel='whatsapp'`)).rows[0]!.invitation_consent_at).toBeNull();
        await expect(identities.confirmLink(source, challenge.challengeId, review.confirmationDigest)).rejects.toMatchObject({ code: 'CHANNEL_LINK_INVALID' });
        expect(await withTransaction(pool, c => identities.claimLink(c, destination, challenge.code))).toBe('rejected');
    });
    it('rejects expired/revoked challenges and occupied destinations without merging accounts', async () => {
        await expert();
        const old = await identities.beginLink(source);
        const fresh = await identities.beginLink(source);
        expect(await withTransaction(pool, c => identities.claimLink(c, destination, old.code))).toBe('rejected');
        await pool.query(`UPDATE channel_link_challenges SET expires_at=now()-interval '1 second' WHERE id=$1`, [fresh.challengeId]);
        expect(await withTransaction(pool, c => identities.claimLink(c, destination, fresh.code))).toBe('rejected');
        await whatsappIdentity();
        const occupied = await identities.beginLink(source);
        expect(await withTransaction(pool, c => identities.claimLink(c, destination, occupied.code))).toBe('rejected');
        expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(2);
    });
    it('pins Telegram consultations and keeps their follow-ups on the original identity after a preference change', async () => {
        const id = await expert();
        let next = 41;
        const send = vi.fn(() => Promise.resolve(++next));
        const messenger={sendMessage:send,sendNotice:()=>Promise.resolve()};
        const install=automaticSpecialist(pool,messenger);
        const telegramApp = buildApp({ pool, privacy: syntheticPrivacy, telegram: { messenger, webhookSecret: 'synthetic-telegram-secret' } });
        install(telegramApp);
        try {
            const response = await telegramApp.inject({ method: 'POST', url: '/calls', payload: { expertId: id, topic: 'Research', question: 'Synthetic question?' } });
            expect(response.statusCode).toBe(201);
            const callId = response.json<{
                callId: string;
            }>().callId;
            expect((await pool.query('SELECT 1 FROM channel_message_mappings WHERE call_id=$1 AND external_message_id=$2', [callId, '42'])).rowCount).toBe(1);
            const wa = (await pool.query<{
                id: string;
            }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
        VALUES($1,'whatsapp','200001','55000000001') RETURNING id`, [id])).rows[0]!.id;
            await expect(pool.query('UPDATE calls SET channel_identity_id=$2 WHERE id=$1', [callId, wa])).rejects.toThrow('immutable');
            await expect(pool.query("UPDATE expert_channel_identities SET external_user_id='99999' WHERE expert_id=$1", [id])).rejects.toThrow('immutable');
            await pool.query("UPDATE experts SET preferred_channel='whatsapp' WHERE id=$1", [id]);
            expect((await telegramApp.inject({ method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': 'synthetic-telegram-secret' },
                payload: { update_id: 1, message: { message_id: 10, from: { id: 12345 }, text: 'Synthetic answer', reply_to_message: { message_id: 42 } } } })).statusCode).toBe(200);
            expect((await telegramApp.inject({ method: 'POST', url: `/calls/${callId}/messages`, payload: { message: 'Synthetic follow-up?' } })).statusCode).toBe(201);
            expect(send).toHaveBeenCalledTimes(2);
            expect(send.mock.calls.map(c => c.length)).toEqual([2, 2]);
        }
        finally {
            await telegramApp.close();
        }
    });
});
describe('M2 signed durable webhook', () => {
    it('verifies GET and authenticates exact raw bytes before parsing JSON', async () => {
        expect((await app.inject({ url: `/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${config.verifyToken}&hub.challenge=12345` })).body).toBe('12345');
        expect((await app.inject({ url: '/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=12345' })).statusCode).toBe(403);
        expect((await app.inject({ method: 'POST', url: '/whatsapp/webhook', headers: { 'content-type': 'application/json' }, payload: '{bad' })).statusCode).toBe(401);
        expect((await post(payload([text('wamid.one')]), 'wrong-secret')).statusCode).toBe(401);
        expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
        const raw = '{bad';
        expect((await app.inject({ method: 'POST', url: '/whatsapp/webhook', headers: { 'content-type': 'application/json',
                'x-hub-signature-256': `sha256=${createHmac('sha256', config.appSecret).update(raw).digest('hex')}` }, payload: raw })).statusCode).toBe(400);
    });
    it('persists every batched event atomically, deduplicates concurrent deliveries and survives a new worker instance', async () => {
        const batch = payload([text('wamid.a'), text('wamid.b')], [{ id: 'wamid.out', recipient_id: '55000000001', timestamp: String(Math.floor(Date.now() / 1000)), status: 'read' }]);
        const responses = await Promise.all([post(batch), post(batch)]);
        expect(responses.map(r => r.statusCode)).toEqual([200, 200]);
        expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(3);
        inbox = new WhatsAppInbox(pool, config.phoneNumberId);
        await drain();
        expect((await pool.query("SELECT 1 FROM channel_inbox_events WHERE state='needs_reconciliation'")).rowCount).toBe(3);
        expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
    });
    it('rejects a foreign account or number anywhere in a batch before any persistence', async () => {
        const batch = payload([text('wamid.a')]);
        batch.entry.push({ ...batch.entry[0]!, id: 'foreign' });
        expect((await post(batch)).statusCode).toBe(403);
        const foreign = payload([text('wamid.b')]);
        foreign.entry[0]!.changes[0]!.value.metadata.phone_number_id = '999';
        expect((await post(foreign)).statusCode).toBe(403);
        expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
    });
    it('accepts bounded batches above the API default body limit and rejects oversized bodies before persistence', async () => {
        expect((await post(payload(Array.from({ length: 8 }, (_, i) => text(`wamid.bounded-${i}`, 'x'.repeat(4000)))))).statusCode).toBe(200);
        expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(8);
        expect((await post(payload(Array.from({ length: 70 }, (_, i) => text(`wamid.excessive-${i}`, 'x'.repeat(4000)))))).statusCode).toBe(413);
        expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(8);
    });
    it('does not acknowledge a database failure; a later retry persists the event', async () => {
        const broken = vi.spyOn(pool, 'connect').mockRejectedValueOnce(new Error('synthetic DB outage'));
        try {
            expect((await post(payload([text('wamid.retry')]))).statusCode).toBe(500);
        }
        finally {
            broken.mockRestore();
        }
        expect((await post(payload([text('wamid.retry')]))).statusCode).toBe(200);
        expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(1);
    });
    it('quarantines unsupported media without retaining its body; old/duplicate messages cannot prolong the window', async () => {
        const now = Math.floor(Date.now() / 1000);
        expect((await post(payload([{ id: 'wamid.image', type: 'image', image: { id: 'private-media' }, from: '55000000001', timestamp: String(now) }, text('wamid.new', 'Synthetic', now - 60)]))).json()).toMatchObject({ unsupported: 1 });
        await drain();
        const first = (await pool.query<{
            last_message_at: Date;
        }>('SELECT last_message_at FROM whatsapp_service_windows')).rows[0]!.last_message_at;
        await post(payload([text('wamid.old', 'Synthetic', now - 3600), text('wamid.new', 'Synthetic', now - 60)]));
        await drain();
        expect((await pool.query<{
            last_message_at: Date;
        }>('SELECT last_message_at FROM whatsapp_service_windows')).rows[0]!.last_message_at).toEqual(first);
        expect(JSON.stringify((await pool.query('SELECT * FROM channel_inbox_events')).rows)).not.toContain('private-media');
    });
    it('runs signed HTTP ingestion and the actual background worker without logging private URLs, signatures or content', async () => {
        const logs: string[] = [];
        const serving = buildApp({ pool, whatsapp: config, logger: { level: 'info', redact: [], stream: { write(line) { logs.push(line); } } } });
        try {
            const url = await serving.listen({ host: '127.0.0.1', port: 0 });
            const verification = await fetch(`${url}/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${config.verifyToken}&hub.challenge=12345`);
            expect(await verification.text()).toBe('12345');
            const raw = JSON.stringify(payload([text('wamid.http', 'private-synthetic-message')]));
            const signature = `sha256=${createHmac('sha256', config.appSecret).update(raw).digest('hex')}`;
            expect((await fetch(`${url}/whatsapp/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature }, body: raw })).status).toBe(200);
            await vi.waitFor(async () => expect((await pool.query("SELECT 1 FROM channel_inbox_events WHERE state='needs_reconciliation'")).rowCount).toBe(1), { timeout: 5000, interval: 100 });
            const output = logs.join('');
            for (const value of [config.verifyToken, config.appSecret, signature, '55000000001', 'private-synthetic-message'])
                expect(output).not.toContain(value);
        }
        finally {
            await serving.close();
        }
    });
});
describe('M2 outbox claims, uncertainty and status evidence', () => {
    it('sends once under concurrent claims and prevents bypass with another request ID', async () => {
        const identity = await whatsappIdentity();
        const send = vi.fn(() => Promise.resolve({ state: 'accepted' as const, externalMessageId: 'wamid.out' }));
        const outbox = new ChannelOutbox(pool, { send }, syntheticPrivacy, async () => { });
        const terms = { identityId: identity, operationKey: 'operation-one', sourceKey: 'question-one', purpose: 'question' as const, content: 'Synthetic question. Use Reply on this question to submit your answer.' };
        const { outboxId } = await outbox.enqueueText(terms);
        expect(await outbox.enqueueText({ ...terms, operationKey: 'operation-two' })).toEqual({ outboxId });
        await Promise.all([outbox.dispatchOne(outboxId), outbox.dispatchOne(outboxId)]);
        expect(send).toHaveBeenCalledTimes(1);
        await expect(outbox.enqueueText({ ...terms, content: 'Changed question' })).rejects.toMatchObject({ code: 'CHANNEL_OPERATION_CONFLICT' });
        expect((await pool.query('SELECT state,provider_status FROM channel_outbox')).rows).toEqual([{ state: 'accepted', provider_status: null }]);
    });
    it('reinspects the exact bound envelope and blocks missing review, opt-out and a closed service window before sending', async () => {
        const identity = await whatsappIdentity();
        const send = vi.fn();
        const terms = { identityId: identity, operationKey: 'one', sourceKey: 'one', purpose: 'notice' as const, content: 'Synthetic notice' };
        const unavailable = new ChannelOutbox(pool, { send }, new PrivacyService(), async () => { });
        await expect(unavailable.enqueueText(terms)).rejects.toMatchObject({ code: 'PRIVACY_CHECK_UNAVAILABLE' });
        const outbox = new ChannelOutbox(pool, { send }, syntheticPrivacy, async () => { });
        const { outboxId } = await outbox.enqueueText(terms);
        const noReviewer = new ChannelOutbox(pool, { send }, new PrivacyService(), async () => { });
        await expect(noReviewer.dispatchOne(outboxId)).rejects.toMatchObject({ code: 'PRIVACY_CHECK_UNAVAILABLE' });
        await pool.query('UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE id=$1', [identity]);
        await expect(outbox.dispatchOne(outboxId)).rejects.toMatchObject({ code: 'WHATSAPP_NOT_READY' });
        await pool.query(`UPDATE expert_channel_identities SET invitation_consent_at=now(),consent_version='synthetic-v1' WHERE id=$1`, [identity]);
        await pool.query(`UPDATE whatsapp_service_windows SET last_message_at=now()-interval '25 hours'`);
        await expect(outbox.dispatchOne(outboxId)).rejects.toMatchObject({ code: 'WHATSAPP_NOT_READY' });
        expect(send).not.toHaveBeenCalled();
    });
    it('leaves timeouts and interrupted sends uncertain across restarts and never resends them', async () => {
        const identity = await whatsappIdentity();
        const send = vi.fn(() => Promise.reject(new WhatsAppSendError('delivery_unknown')));
        const outbox = new ChannelOutbox(pool, { send }, syntheticPrivacy, async () => { });
        const terms = { identityId: identity, operationKey: 'one', sourceKey: 'one', purpose: 'question' as const, content: 'Synthetic question?' };
        const { outboxId } = await outbox.enqueueText(terms);
        await outbox.dispatchOne(outboxId);
        const restarted = new ChannelOutbox(pool, { send }, syntheticPrivacy, async () => { });
        await restarted.dispatchOne(outboxId);
        expect(send).toHaveBeenCalledTimes(1);
        const other = await outbox.enqueueText({ ...terms, operationKey: 'two', sourceKey: 'two' });
        await pool.query(`UPDATE channel_outbox SET state='sending',claimed_at=now()-interval '1 minute',claim_token=$2 WHERE id=$1`, [other.outboxId, randomUUID()]);
        await restarted.recoverInterrupted();
        await restarted.dispatchOne(other.outboxId);
        expect(send).toHaveBeenCalledTimes(1);
        expect((await pool.query("SELECT 1 FROM channel_outbox WHERE state='delivery_unknown'")).rowCount).toBe(2);
    });
    it('requeues early evidence after mapping, preserves read against sent and retains contradictory failures', async () => {
        const identity = await whatsappIdentity();
        const now = Math.floor(Date.now() / 1000);
        await post(payload([], [{ id: 'wamid.out', recipient_id: '55000000001', timestamp: String(now), status: 'read' }]));
        await drain();
        const outbox = new ChannelOutbox(pool, { send: () => Promise.resolve({ state: 'accepted', externalMessageId: 'wamid.out' }) }, syntheticPrivacy, async () => { });
        const { outboxId } = await outbox.enqueueText({ identityId: identity, operationKey: 'one', sourceKey: 'one', purpose: 'notice', content: 'Synthetic notice' });
        await outbox.dispatchOne(outboxId);
        await drain();
        await post(payload([], ['sent', 'failed'].map((status, i) => ({ id: 'wamid.out', recipient_id: '55000000001', timestamp: String(now - i - 1), status }))));
        await drain();
        expect((await pool.query('SELECT state,provider_status,provider_failed FROM channel_outbox')).rows).toEqual([{ state: 'accepted', provider_status: 'read', provider_failed: true }]);
        expect((await pool.query('SELECT 1 FROM channel_delivery_evidence')).rowCount).toBe(3);
        expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
    });
    it('rolls back failed domain processing and retries the durable event exactly once', async () => {
        const identity = await whatsappIdentity();
        const outbox = new ChannelOutbox(pool, { send: () => Promise.resolve({ state: 'accepted', externalMessageId: 'wamid.out' }) }, syntheticPrivacy, async () => { });
        const { outboxId } = await outbox.enqueueText({ identityId: identity, operationKey: 'one', sourceKey: 'one', purpose: 'notice', content: 'Synthetic notice' });
        await outbox.dispatchOne(outboxId);
        await post(payload([], [{ id: 'wamid.out', recipient_id: '55000000001', timestamp: String(Math.floor(Date.now() / 1000)), status: 'delivered' }]));
        await pool.query(`CREATE FUNCTION synthetic_delivery_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic domain failure'; END $$;
      CREATE TRIGGER synthetic_delivery_failure BEFORE INSERT ON channel_delivery_evidence FOR EACH ROW EXECUTE FUNCTION synthetic_delivery_failure();`);
        try {
            await expect(inbox.processOne()).rejects.toThrow('synthetic domain failure');
            expect((await pool.query('SELECT 1 FROM channel_delivery_evidence')).rowCount).toBe(0);
            expect((await pool.query('SELECT state,attempts FROM channel_inbox_events')).rows).toEqual([{ state: 'pending', attempts: 1 }]);
        }
        finally {
            await pool.query('DROP TRIGGER synthetic_delivery_failure ON channel_delivery_evidence; DROP FUNCTION synthetic_delivery_failure();');
        }
        await drain();
        expect((await pool.query('SELECT 1 FROM channel_delivery_evidence')).rowCount).toBe(1);
        expect((await pool.query('SELECT state,attempts FROM channel_inbox_events')).rows).toEqual([{ state: 'processed', attempts: 2 }]);
    });
});
