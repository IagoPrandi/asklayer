import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ChannelIdentityService } from '../src/channels/identities.js';
import { telegramCallDestination, telegramExpertDestination } from '../src/channels/legacy-telegram.js';
import { baileysAddress, bindBaileysAccount, type BaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { buildApp } from '../src/app.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { TelegramChannelLinkService } from '../src/telegram/channel-link.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) throw new Error('A dedicated TEST_DATABASE_URL ending in _test is required');
const binding: BaileysAccount = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const source = { channel: 'telegram' as const, businessAccountId: 'legacy', externalUserId: '12345' };
const destination = baileysAddress(binding, binding.accountJid, '771@lid');
let pool: DatabasePool, identities: ChannelIdentityService;
beforeAll(async () => { pool = createPool(databaseUrl); await runMigrations(pool); identities = new ChannelIdentityService(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE experts,telegram_updates,channel_inbox_events,whatsapp_service_windows,baileys_accounts CASCADE');
  await withTransaction(pool, c => bindBaileysAccount(c, binding, binding.accountJid));
});
afterAll(async () => { await pool?.end(); });

async function expert(telegram: string | null = '12345') {
  return (await pool.query<{ id: string }>(`INSERT INTO experts(name,specialty,telegram_user_id,charges,preferred_channel,education,email,phone,profile_updated_at)
    VALUES('Synthetic Specialist','Research',$1,false,$2,'Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`, [telegram, telegram ? 'telegram' : 'whatsapp'])).rows[0]!.id;
}
async function link(address = destination, options: { replaceIdentityId?: string } = {}) {
  const challenge = await identities.beginLink(source, options);
  expect(await withTransaction(pool, c => identities.claimLink(c, address, challenge.code))).toBe('claimed');
  const review = await identities.reviewLink(source, challenge.challengeId);
  return { challenge, review, confirm: () => identities.confirmLink(source, challenge.challengeId, review.confirmationDigest) };
}
async function call(expertId: string, identityId?: string) {
  return withTransaction(pool, async client => {
    const id = randomUUID(), messageId = randomUUID();
    await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE',[expertId]);
    let investigationId:string|null=null, invitationId:string|null=null;
    const wa=identityId && (await client.query<{business_account_id:string;external_user_id:string}>("SELECT business_account_id,external_user_id FROM expert_channel_identities WHERE id=$1 AND channel='whatsapp'",[identityId])).rows[0];
    if (wa) {
      // Historical-call fixture now includes M4's mandatory consumed invitation provenance.
      investigationId=randomUUID(); invitationId=randomUUID();const eventId=randomUUID(),consentId=randomUUID(),inspectionId=randomUUID();
      await client.query(`INSERT INTO investigations(id,owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
        VALUES($1,'synthetic',$2,'synthetic','Synthetic identity test','{}','active',10,clock_timestamp()+interval '1 hour')`,[investigationId,randomUUID()]);
      await client.query(`INSERT INTO channel_inbox_events(id,business_account_id,event_key,kind,external_message_id,external_user_id,state)
        VALUES($1,$2,$3,'text',$3,$4,'processed')`,[eventId,wa.business_account_id,randomUUID(),wa.external_user_id]);
      await client.query(`INSERT INTO whatsapp_participation_events(id,identity_id,input_event_id,kind,policy) VALUES($1,$2,$3,'opt_in','whatsapp-participation-1')`,[consentId,identityId,eventId]);
      await client.query(`INSERT INTO privacy_inspections(id,policy,digest,purpose,investigation_id) VALUES($1,'consultation-1','synthetic','identity-fixture',$2)`,[inspectionId,investigationId]);
      await client.query(`INSERT INTO whatsapp_invitations(id,investigation_id,request_id,input_digest,identity_id,expert_id,investigation_version,question,question_digest,inspection_id,consent_event_id,state,expires_at,accepted_event_id,accepted_at)
        VALUES($1,$2,$3,'synthetic',$4,$5,1,'Synthetic question?','synthetic',$6,$7,'consumed',clock_timestamp()+interval '1 hour',$8,clock_timestamp())`,[invitationId,investigationId,randomUUID(),identityId,expertId,inspectionId,consentId,eventId]);
    }
    await client.query(`INSERT INTO calls(id,expert_id,original_question,topic,channel_identity_id,original_message_id,pending_message_id,investigation_id,whatsapp_invitation_id)
      VALUES($1,$2,'Synthetic question?','Research',$3,$4,$4,$5,$6)`, [id, expertId, identityId ?? null, messageId,investigationId,invitationId]);
    await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Synthetic question?')", [messageId, id]);
    return id;
  });
}

describe('Authenticated Telegram origin and durable Baileys LINK journey', () => {
  const sendNotice = vi.fn(() => Promise.resolve());
  const messenger = { sendMessage: vi.fn(() => Promise.resolve(1)), sendNotice };
  const event = (code: string, id = randomUUID(), jid = destination.externalUserId) =>
    normalizeBaileysMessages(binding, binding.accountJid, { type: 'notify', messages: [{
      key: { id, remoteJid: jid, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000),
      message: { conversation: `LINK ${code}` },
    }] });
  const command = (updateId: number, text: string, overrides = {}) => ({
    updateId, text, telegramUserId: source.externalUserId, privateChat: true, reply: false, ...overrides,
  });
  beforeEach(() => { sendNotice.mockClear(); });

  it('runs source start/review/confirmation through the authenticated webhook and a durable unknown-sender claim', async () => {
    const expertId = await expert();
    const app = buildApp({ pool, privacy: syntheticPrivacy, telegram: { messenger, webhookSecret: 'synthetic-link-secret' } });
    const post = (updateId: number, text: string, secret = 'synthetic-link-secret', user = 12345, chat = user) =>
      app.inject({ method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': secret },
        payload: { update_id: updateId, message: { message_id: updateId, from: { id: user }, chat: { id: chat, type: 'private' }, text } } });
    try {
      expect((await post(1, '/link', 'wrong')).statusCode).toBe(401);
      expect((await post(1, '/link', undefined, 12345, 54321)).statusCode).toBe(200);
      expect(sendNotice).not.toHaveBeenCalled();
      expect((await post(2, '/link')).statusCode).toBe(200);
      const start = sendNotice.mock.calls.at(-1) as unknown as [string, string];
      const code = /LINK ([A-Za-z0-9_-]{32})/.exec(start[1])![1]!;
      const reference = /\/link_review ([a-f0-9-]{36})/.exec(start[1])![1]!;
      const inbox = new WhatsAppInbox(pool, binding.namespace, binding);
      const inbound = event(code);
      expect(await inbox.persist(inbound)).toMatchObject({ received: 1, ignored: 0 });
      const stored = (await pool.query<{ content: string | null; link_code_hash: string; state: string }>(
        'SELECT content,link_code_hash,state FROM channel_inbox_events')).rows;
      expect(stored).toHaveLength(1);
      expect(stored[0]!.content).toBeNull();
      expect(stored[0]!.state).toBe('pending');
      expect(stored[0]!.link_code_hash).toMatch(/^[a-f0-9]{64}$/);
      // New process/worker sees only the durable event, without the raw code.
      expect(await new WhatsAppInbox(pool, binding.namespace, binding).processOne()).toBe(true);
      expect((await pool.query('SELECT state,reason FROM channel_inbox_events')).rows)
        .toEqual([{ state: 'processed', reason: 'link_claimed' }]);
      expect((await pool.query("SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'")).rowCount).toBe(0);
      expect((await post(3, `/link_review ${reference}`)).statusCode).toBe(200);
      const reviewed = (sendNotice.mock.calls.at(-1) as unknown as [string, string])[1];
      const confirmation = /\/link_confirm [a-f0-9-]{36} [a-f0-9]{64}/.exec(reviewed)![0];
      expect((await post(4, confirmation)).statusCode).toBe(200);
      const count = sendNotice.mock.calls.length;
      await post(4, confirmation); await inbox.persist(inbound); await inbox.processOne();
      expect(sendNotice).toHaveBeenCalledTimes(count);
      expect((await pool.query(`SELECT expert_id,business_account_id,external_user_id,invitation_consent_at,consent_version
        FROM expert_channel_identities WHERE channel='whatsapp'`)).rows).toEqual([{
        expert_id: expertId, business_account_id: binding.namespace, external_user_id: destination.externalUserId,
        invitation_consent_at: null, consent_version: null,
      }]);
      expect((await pool.query('SELECT state,attempts FROM channel_link_challenges')).rows).toEqual([{ state: 'consumed', attempts: 1 }]);
      expect((await pool.query('SELECT preferred_channel,charges FROM experts')).rows).toEqual([{ preferred_channel: 'telegram', charges: false }]);
      expect((await pool.query('SELECT 1 FROM telegram_notices')).rowCount).toBe(0);
      expect((await pool.query('SELECT 1 FROM whatsapp_service_windows')).rowCount).toBe(0);
      expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
    } finally { await app.close(); }
  });

  it('drops ordinary personal text, unknown/expired codes and Reply-wrapped capabilities before persistence', async () => {
    await expert();
    const pending = await identities.beginLink(source);
    const inbox = new WhatsAppInbox(pool, binding.namespace, binding);
    const reply = event(pending.code); reply[0]!.replyTo = 'unrelated';
    const ordinary = event(pending.code); ordinary[0]!.content = 'Private personal conversation';
    const invalid = event('A'.repeat(32));
    for (const batch of [reply, ordinary, invalid]) expect(await inbox.persist(batch)).toMatchObject({ received: 0, ignored: 1 });
    await pool.query("UPDATE channel_link_challenges SET expires_at=now()-interval '1 second'");
    expect(await inbox.persist(event(pending.code))).toMatchObject({ received: 0, ignored: 1 });
    expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
  });

  it('revalidates expiry and replacement of a code after durable admission and before claiming', async () => {
    await expert(); const pending = await identities.beginLink(source);
    const inbox = new WhatsAppInbox(pool, binding.namespace, binding);
    await inbox.persist(event(pending.code));
    await identities.beginLink(source);
    await inbox.processOne();
    expect((await pool.query('SELECT reason FROM channel_inbox_events')).rows).toEqual([{ reason: 'link_rejected' }]);
    expect((await pool.query("SELECT 1 FROM channel_link_challenges WHERE state='claimed'")).rowCount).toBe(0);
  });

  it('keeps destination ownership, source review and confirmation digest enforced through phone commands', async () => {
    await expert(); await expert('54321');
    const service = new TelegramChannelLinkService(pool, messenger);
    const pending = await identities.beginLink(source);
    const inbox = new WhatsAppInbox(pool, binding.namespace, binding);
    await inbox.persist(event(pending.code)); await inbox.processOne();
    await service.handle(command(1, `/link_review ${pending.challengeId}`, { telegramUserId: '54321' }));
    expect((sendNotice.mock.calls.at(-1) as unknown as [string, string])[1]).toContain('unavailable or expired');
    await service.handle(command(2, `/link_confirm ${pending.challengeId} ${'0'.repeat(64)}`));
    expect((await pool.query("SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'")).rowCount).toBe(0);
    expect((await pool.query('SELECT state FROM channel_link_challenges')).rows).toEqual([{ state: 'claimed' }]);
    await inbox.persist(event(pending.code, randomUUID(), '772@lid')); await inbox.processOne();
    expect((await pool.query('SELECT destination_user_id FROM channel_link_challenges')).rows)
      .toEqual([{ destination_user_id: destination.externalUserId }]);
  });

  it('does not regenerate or resend a capability on duplicate delivery, even after a failed source send', async () => {
    await expert();
    const uncertain = vi.fn(() => Promise.reject(new Error('Synthetic send uncertainty')));
    const service = new TelegramChannelLinkService(pool, { ...messenger, sendNotice: uncertain });
    await expect(service.handle(command(1, '/link'))).rejects.toMatchObject({ code: 'TELEGRAM_NOTICE_UNCERTAIN' });
    expect(await service.handle(command(1, '/link'))).toBe(true);
    expect(uncertain).toHaveBeenCalledTimes(1);
    expect((await pool.query('SELECT 1 FROM channel_link_challenges')).rowCount).toBe(1);
    const recovered = new TelegramChannelLinkService(pool, messenger);
    await recovered.handle(command(2, '/link'));
    expect((await pool.query('SELECT state FROM channel_link_challenges ORDER BY created_at')).rows)
      .toEqual([{ state: 'revoked' }, { state: 'pending' }]);
  });
  it('reports a committed link after an uncertain confirmation notice without repeating the identity mutation', async () => {
    await expert();
    const { challenge, review } = await link();
    const failed = new TelegramChannelLinkService(pool, { ...messenger,
      sendNotice: () => Promise.reject(new Error('Synthetic uncertain confirmation')) });
    await expect(failed.handle(command(1, `/link_confirm ${challenge.challengeId} ${review.confirmationDigest}`)))
      .rejects.toMatchObject({ code: 'TELEGRAM_NOTICE_UNCERTAIN' });
    const recovered = new TelegramChannelLinkService(pool, messenger);
    await recovered.handle(command(2, '/link_status'));
    const content = (sendNotice.mock.calls.at(-1) as unknown as [string, string])[1];
    expect(content).toBe('Linked WhatsApp destination: ••••771.');
    expect(content).not.toContain(destination.externalUserId);
    expect((await pool.query('SELECT 1 FROM channel_identity_events')).rowCount).toBe(1);
    expect((await pool.query('SELECT state FROM channel_link_challenges')).rows).toEqual([{ state: 'consumed' }]);
  });
});

describe('Baileys M1 shared identity contracts', () => {
  it('pins the account, refuses unbound sessions and never identifies a LID using a phone or Cloud ID', async () => {
    await withTransaction(pool, c => bindBaileysAccount(c, binding, '55000000001:9@s.whatsapp.net'));
    await expect(withTransaction(pool, c => bindBaileysAccount(c, { ...binding, accountJid: '55000000002@s.whatsapp.net' }, '55000000002@s.whatsapp.net'))).rejects.toThrow('BAILEYS_ACCOUNT_CHANGED');
    await expect(pool.query("UPDATE baileys_accounts SET account_jid='99@lid'")).rejects.toThrow('immutable');
    const id = await expert();
    const pending = await identities.beginLink(source);
    for (const invalid of [
      { ...destination, businessAccountId: `baileys:${randomUUID()}` },
      { ...destination, externalUserId: '771' }, { ...destination, externalUserId: '771:1@lid' },
      { ...destination, externalUserId: '771@g.us' }, { ...destination, businessAccountId: '200001' },
    ]) expect(await withTransaction(pool, c => identities.claimLink(c, invalid, pending.code))).toBe('rejected');
    const linked = await (await link()).confirm();
    expect((await pool.query('SELECT external_user_id FROM expert_channel_identities WHERE id=$1', [linked.identityId])).rows).toEqual([{ external_user_id: '771@lid' }]);
    await expect(identities.beginLink({ ...destination, externalUserId: '771@s.whatsapp.net' })).rejects.toMatchObject({ code: 'CHANNEL_IDENTITY_NOT_FOUND' });
    expect((await pool.query('SELECT id,telegram_user_id::text FROM experts')).rows).toEqual([{ id, telegram_user_id: '12345' }]);
  });
  it('requires both authenticated sides and confirmation; preserves alias, wallet, preferences and consent', async () => {
    const id = await expert();
    await pool.query(`UPDATE experts SET wallet_address='11111111111111111111111111111113',charges=true,
      contact='synthetic@example.net' WHERE id=$1`, [id]);
    const existingCall = await call(id);
    const originalDestination = (await pool.query<{ channel_identity_id: string }>('SELECT channel_identity_id FROM calls WHERE id=$1', [existingCall])).rows[0]!.channel_identity_id;
    const before: unknown = (await pool.query('SELECT * FROM experts WHERE id=$1', [id])).rows[0];
    const pending = await link();
    await expect(identities.confirmLink(source, pending.challenge.challengeId, 'unreviewed')).rejects.toMatchObject({ code: 'CHANNEL_LINK_REVIEW_REQUIRED' });
    await expect(identities.confirmLink({ ...source, externalUserId: '999' }, pending.challenge.challengeId, pending.review.confirmationDigest)).rejects.toMatchObject({ code: 'CHANNEL_IDENTITY_NOT_FOUND' });
    const linked = await pending.confirm();
    expect((await pool.query('SELECT * FROM experts WHERE id=$1', [id])).rows[0]).toEqual(before);
    expect((await pool.query<{ channel_identity_id: string }>('SELECT channel_identity_id FROM calls WHERE id=$1', [existingCall])).rows[0]!.channel_identity_id).toBe(originalDestination);
    expect((await pool.query('SELECT invitation_consent_at,consent_version FROM expert_channel_identities WHERE id=$1', [linked.identityId])).rows[0]).toEqual({ invitation_consent_at: null, consent_version: null });
    await expect(pending.confirm()).rejects.toMatchObject({ code: 'CHANNEL_LINK_INVALID' });
    expect(JSON.stringify((await pool.query('SELECT * FROM channel_link_challenges')).rows)).not.toContain(pending.challenge.code);
    await expect(pool.query("UPDATE channel_identity_events SET kind='preferred'")).rejects.toThrow('append-only');
  });
  it('links a WhatsApp-only expert to a real authenticated Telegram ID without creating another expert', async () => {
    const id = await expert(null);
    await expect(withTransaction(pool, c => telegramExpertDestination(c, id))).rejects.toMatchObject({ code: 'EXPERT_CHANNEL_UNAVAILABLE' });
    await pool.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
      VALUES($1,'whatsapp',$2,$3)`, [id, destination.businessAccountId, destination.externalUserId]);
    const challenge = await identities.beginLink(destination);
    expect(await withTransaction(pool, c => identities.claimLink(c, source, challenge.code))).toBe('claimed');
    const review = await identities.reviewLink(destination, challenge.challengeId);
    expect(review.channel).toBe('telegram');
    await identities.confirmLink(destination, challenge.challengeId, review.confirmationDigest);
    expect((await pool.query('SELECT id,telegram_user_id::text,preferred_channel FROM experts')).rows).toEqual([{ id, telegram_user_id: '12345', preferred_channel: 'whatsapp' }]);
    expect((await pool.query('SELECT 1 FROM expert_channel_identities WHERE expert_id=$1', [id])).rowCount).toBe(2);
  });
  it('changes future routing only, keeps Telegram follow-up destinations and blocks unavailable channels without side effects', async () => {
    const id = await expert();
    await expect(identities.setPreference(source, 'whatsapp')).rejects.toMatchObject({ code: 'CHANNEL_IDENTITY_NOT_FOUND' });
    await (await link()).confirm(); const callId = await call(id);
    await identities.setPreference(source, 'whatsapp');
    expect(await telegramCallDestination(pool, callId)).toBe('12345');
    expect(await withTransaction(pool, c => telegramExpertDestination(c, id))).toBe('12345');
    const send = vi.fn(); const app = buildApp({ pool, privacy: syntheticPrivacy, telegram: { messenger: { sendMessage: send, sendNotice: send }, webhookSecret: 'synthetic-secret' } });
    try {
      const response = await app.inject({ method: 'POST', url: '/calls', payload: { expertId: id, question: 'New question?', topic: 'Research' } });
      expect(response.statusCode).toBe(503); expect(send).not.toHaveBeenCalled();
      expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(1);
      expect((await pool.query('SELECT 1 FROM call_escrows')).rowCount).toBe(0);
      const context = await app.inject({ url: '/consultation-context' });
      for (const privateValue of [destination.businessAccountId, destination.externalUserId, binding.accountJid, 'telegram_user_id']) expect(context.body).not.toContain(privateValue);
    } finally { await app.close(); }
  });
  it('serializes concurrent open calls across channels and never dispatches a pinned WhatsApp call through Telegram', async () => {
    const id = await expert(); const wa = (await (await link()).confirm()).identityId;
    const results = await Promise.allSettled([call(id), call(id, wa)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
    await pool.query("UPDATE calls SET status='closed',pending_message_id=NULL");
    const waCall = await call(id, wa);
    await expect(telegramCallDestination(pool, waCall)).rejects.toMatchObject({ code: 'EXPERT_CHANNEL_UNAVAILABLE' });
    await expect(pool.query(`INSERT INTO telegram_messages(telegram_message_id,call_id,expert_id,source_message_id)
      SELECT 42,id,expert_id,original_message_id FROM calls WHERE id=$1`, [waCall])).rejects.toThrow('pinned Telegram identity');
    await expect(pool.query('UPDATE calls SET channel_identity_id=NULL WHERE id=$1', [waCall])).rejects.toThrow('immutable');
  });
  it('requires an explicit replacement review, blocks it during live work and keeps historical destinations', async () => {
    const id = await expert(); const wa = (await (await link()).confirm()).identityId;
    const callId = await call(id, wa);
    const replacement = await link({ ...destination, externalUserId: '882@s.whatsapp.net' }, { replaceIdentityId: wa });
    expect(replacement.review.replacing).toBe(true);
    await expect(replacement.confirm()).rejects.toMatchObject({ code: 'CHANNEL_IDENTITY_IN_USE' });
    await pool.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE id=$1", [callId]);
    await pool.query(`INSERT INTO channel_outbox(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy)
      VALUES($1,'synthetic-operation','synthetic-source','notice','Synthetic notice','digest',$2,'synthetic-policy')`, [wa, randomUUID()]);
    const next = await replacement.confirm();
    expect(next.identityId).not.toBe(wa);
    expect((await pool.query<{ channel_identity_id: string }>('SELECT channel_identity_id FROM calls WHERE id=$1', [callId])).rows[0]!.channel_identity_id).toBe(wa);
    expect((await pool.query<{ active: boolean }>('SELECT active FROM expert_channel_identities WHERE id=$1', [wa])).rows[0]!.active).toBe(false);
    expect((await pool.query<{ state: string }>('SELECT state FROM channel_outbox')).rows[0]!.state).toBe('cancelled');
    await expect(identities.beginLink(destination)).rejects.toMatchObject({ code: 'CHANNEL_IDENTITY_NOT_FOUND' });
    await expect(call(id, wa)).rejects.toThrow('unavailable');
  });
  it('does not merge an occupied destination and enforces expiry, attempt limits and concurrent confirmation', async () => {
    await expert(); const pending = await link();
    const results = await Promise.allSettled([pending.confirm(), pending.confirm()]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    const otherSource = { ...source, externalUserId: '67890' }; await expert('67890');
    const occupied = await identities.beginLink(otherSource);
    expect(await withTransaction(pool, c => identities.claimLink(c, destination, occupied.code))).toBe('rejected');
    const attempts = await identities.beginLink(otherSource);
    const newDestination = { ...destination, externalUserId: '991@lid' };
    for (let i = 0; i < 5; i++) expect(await withTransaction(pool, c => identities.claimLink(c, newDestination, attempts.code))).toBe('claimed');
    expect(await withTransaction(pool, c => identities.claimLink(c, newDestination, attempts.code))).toBe('rejected');
    await pool.query("UPDATE channel_link_challenges SET expires_at=now()-interval '1 second' WHERE id=$1", [attempts.challengeId]);
    await expect(identities.reviewLink(otherSource, attempts.challengeId)).rejects.toMatchObject({ code: 'CHANNEL_LINK_INVALID' });
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(2);
  });
  it('serializes identity replacement against a concurrent consultation creation', async () => {
    const id = await expert(); const wa = (await (await link()).confirm()).identityId;
    const replacement = await link({ ...destination, externalUserId: '883@lid' }, { replaceIdentityId: wa });
    const results = await Promise.allSettled([call(id, wa), replacement.confirm()]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter(r => r.status === 'rejected')).toHaveLength(1);
    const open = (await pool.query('SELECT 1 FROM calls WHERE channel_identity_id=$1', [wa])).rowCount;
    const active = (await pool.query<{ active: boolean }>('SELECT active FROM expert_channel_identities WHERE id=$1', [wa])).rows[0]!.active;
    expect(Boolean(open)).toBe(active);
  });
  it('requires reconciliation of sending/unknown work before replacement, including across service restarts', async () => {
    await expert(); const wa = (await (await link()).confirm()).identityId;
    const replacement = await link({ ...destination, externalUserId: '884@lid' }, { replaceIdentityId: wa });
    await pool.query(`INSERT INTO channel_outbox(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy,state)
      VALUES($1,'uncertain-operation','uncertain-source','notice','Synthetic notice','digest',$2,'synthetic-policy','sending')`, [wa, randomUUID()]);
    await expect(replacement.confirm()).rejects.toMatchObject({ code: 'CHANNEL_SEND_RECONCILIATION_REQUIRED' });
    await pool.query("UPDATE channel_outbox SET state='delivery_unknown'");
    const restarted = new ChannelIdentityService(pool);
    await expect(restarted.confirmLink(source, replacement.challenge.challengeId, replacement.review.confirmationDigest)).rejects.toMatchObject({ code: 'CHANNEL_SEND_RECONCILIATION_REQUIRED' });
    await pool.query("UPDATE channel_outbox SET state='failed'");
    await replacement.confirm();
    expect((await pool.query<{ active: boolean }>('SELECT active FROM expert_channel_identities WHERE id=$1', [wa])).rows[0]!.active).toBe(false);
  });
  it('round-trips additive migration 022 on an empty schema and refuses to discard existing bindings', async () => {
    const client = await pool.connect();
    const down = await readFile(new URL('../src/db/migrations/022_baileys_identity.down.sql', import.meta.url), 'utf8');
    const up = await readFile(new URL('../src/db/migrations/022_baileys_identity.up.sql', import.meta.url), 'utf8');
    try {
      await client.query('BEGIN');
      await expect(client.query(down)).rejects.toThrow('explicit reconciliation');
      await client.query('ROLLBACK'); await client.query('BEGIN');
      await client.query('TRUNCATE baileys_accounts CASCADE');
      await client.query(await readFile(new URL('../src/db/migrations/025_whatsapp_consultations.down.sql', import.meta.url), 'utf8'));
      await client.query(await readFile(new URL('../src/db/migrations/024_whatsapp_onboarding.down.sql', import.meta.url), 'utf8'));
      await client.query(down); await client.query(up);
      expect((await client.query('SELECT 1 FROM baileys_accounts')).rowCount).toBe(0);
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  it('upgrades existing 020/021 Telegram data without changing experts, calls or exact prompt mappings', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN'); await client.query('TRUNCATE baileys_accounts CASCADE');
      await client.query(await readFile(new URL('../src/db/migrations/025_whatsapp_consultations.down.sql', import.meta.url), 'utf8'));
      await client.query(await readFile(new URL('../src/db/migrations/024_whatsapp_onboarding.down.sql', import.meta.url), 'utf8'));
      await client.query(await readFile(new URL('../src/db/migrations/022_baileys_identity.down.sql', import.meta.url), 'utf8'));
      const expertId = randomUUID(), callId = randomUUID(), messageId = randomUUID();
      await client.query("INSERT INTO experts(id,name,specialty,telegram_user_id,charges) VALUES($1,'Synthetic legacy expert','Research',12345,false)", [expertId]);
      await client.query(`INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id)
        VALUES($1,$2,'Legacy question?','Research',$3,$3)`, [callId, expertId, messageId]);
      await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Legacy question?')", [messageId, callId]);
      await client.query('INSERT INTO telegram_messages(telegram_message_id,call_id,expert_id,source_message_id) VALUES(42,$1,$2,$3)', [callId, expertId, messageId]);
      await client.query('SET CONSTRAINTS ALL IMMEDIATE');
      const tables = ['experts','calls','messages','telegram_messages','expert_channel_identities','channel_message_mappings'];
      const before: unknown[] = [];
      for (const table of tables) before.push((await client.query(`SELECT * FROM ${table}`)).rows);
      await client.query(await readFile(new URL('../src/db/migrations/022_baileys_identity.up.sql', import.meta.url), 'utf8'));
      for (let index = 0; index < tables.length; index++) expect((await client.query(`SELECT * FROM ${tables[index]}`)).rows).toEqual(before[index]);
      expect(await telegramCallDestination(client, callId)).toBe('12345');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
