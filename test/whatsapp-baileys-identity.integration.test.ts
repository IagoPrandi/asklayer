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

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) throw new Error('A dedicated TEST_DATABASE_URL ending in _test is required');
const binding: BaileysAccount = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const source = { channel: 'telegram' as const, businessAccountId: 'legacy', externalUserId: '12345' };
const destination = baileysAddress(binding, binding.accountJid, '771@lid');
let pool: DatabasePool, identities: ChannelIdentityService;
beforeAll(async () => { pool = createPool(databaseUrl); await runMigrations(pool); identities = new ChannelIdentityService(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE experts,telegram_updates,channel_inbox_events,baileys_accounts CASCADE');
  await withTransaction(pool, c => bindBaileysAccount(c, binding, binding.accountJid));
});
afterAll(async () => { await pool?.end(); });

async function expert(telegram: string | null = '12345') {
  return (await pool.query<{ id: string }>(`INSERT INTO experts(name,specialty,telegram_user_id,charges,preferred_channel)
    VALUES('Synthetic Specialist','Research',$1,false,$2) RETURNING id`, [telegram, telegram ? 'telegram' : 'whatsapp'])).rows[0]!.id;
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
    await client.query(`INSERT INTO calls(id,expert_id,original_question,topic,channel_identity_id,original_message_id,pending_message_id)
      VALUES($1,$2,'Synthetic question?','Research',$3,$4,$4)`, [id, expertId, identityId ?? null, messageId]);
    await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Synthetic question?')", [messageId, id]);
    return id;
  });
}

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
      await client.query(down); await client.query(up);
      expect((await client.query('SELECT 1 FROM baileys_accounts')).rowCount).toBe(0);
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
  it('upgrades existing 020/021 Telegram data without changing experts, calls or exact prompt mappings', async () => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN'); await client.query('TRUNCATE baileys_accounts CASCADE');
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
