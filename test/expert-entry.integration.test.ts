import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { CallService } from '../src/services/call-service.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { digest } from '../src/interactions/privacy.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { MAX_EXPERT_ANSWER_CHARACTERS, MAX_EXPERT_MESSAGE_CHARACTERS } from '../src/channels/expert-text-limits.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppControlNotices } from '../src/whatsapp/control-notices.js';
import type { ChannelSend } from '../src/channels/transport.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('An isolated loopback TEST_DATABASE_URL ending in _test is required');
let pool: DatabasePool;
beforeAll(async () => { pool = createPool(url); await runMigrations(pool); });
afterAll(async () => { await pool?.end(); });

describe('Specialist entry without loss on WhatsApp', () => {
  const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
  const user = '15550000002@s.whatsapp.net', token = 'synthetic_entry_owner_token_0123456789012345678901';
  const messenger = { sendMessage: vi.fn(() => Promise.resolve(1)), sendNotice: vi.fn(() => Promise.resolve()) };
  const transport = { prepareMessageId: () => randomUUID(), send: vi.fn((input: ChannelSend) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! })) };
  let invitations: WhatsAppInvitationService, workflow: WhatsAppConsultationService, outbox: ChannelOutbox, inbox: WhatsAppInbox, controls: WhatsAppControlNotices, calls: CallService;
  let expertId: string, investigationId: string, identityId: string;

  async function setup(language: 'en' | 'pt-BR' = 'en') {
    await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts,investigations,budget_accounts,telegram_updates CASCADE');
    await withTransaction(pool, client => bindBaileysAccount(client, account, account.accountJid));
    expertId = (await pool.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at,interaction_language)
      VALUES('Synthetic Specialist','Research',false,'whatsapp','Synthetic education','specialist@example.test','+15550000010',clock_timestamp(),$1) RETURNING id`, [language])).rows[0]!.id;
    identityId = (await pool.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4) RETURNING id`, [expertId, account.namespace, user, WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
    const event = (await pool.query<{ id: string }>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
      VALUES($1,'consent','text','consent',$2,'processed',clock_timestamp()) RETURNING id`, [account.namespace, user])).rows[0]!.id;
    await pool.query("INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,'opt_in',$3)", [identityId, event, WHATSAPP_CONSENT_VERSION]);
    investigationId = (await pool.query<{ id: string }>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
      VALUES($1,$2,'synthetic','Compare methods','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`, [digest(token), randomUUID()])).rows[0]!.id;
    invitations = new WhatsAppInvitationService(pool, syntheticPrivacy, () => ({ outbox, account }));
    workflow = new WhatsAppConsultationService(pool, account, invitations, () => outbox, syntheticPrivacy);
    outbox = new ChannelOutbox(pool, transport, syntheticPrivacy, (client, key, terms) => key.startsWith('whatsapp-invitation:') ? invitations.authorize(client, key, terms) : workflow.authorize(client, key, terms),
      account, (client, key) => workflow.claimed(client, key), (client, key) => workflow.lockOutput(client, key));
    inbox = new WhatsAppInbox(pool, account.namespace, account, new WhatsAppParticipationService(pool, account, invitations, workflow));
    controls = new WhatsAppControlNotices(pool, account, transport);
    calls = new CallService(pool, messenger, undefined, undefined, syntheticPrivacy, () => workflow);
  }
  beforeEach(async () => { transport.send.mockClear(); await setup(); }, 30000);

  const message = (body: Record<string, unknown>, id = randomUUID(), sender = user) => ({ type: 'notify' as const, messages: [{ key: { id, fromMe: false, remoteJid: sender },
    messageTimestamp: Math.floor(Date.now() / 1000), message: body }] } as Parameters<typeof normalizeBaileysMessages>[2]);
  async function receive(body: Record<string, unknown>, id = randomUUID(), sender = user) {
    const result = await inbox.persist(normalizeBaileysMessages(account, account.accountJid, message(body, id, sender)));
    for (let i = 0; i < 20; i++) if (!await inbox.processOne()) return result;
    throw new Error('Inbox did not drain');
  }
  async function open() {
    await invitations.create(investigationId, { requestId: randomUUID(), expertId, investigationVersion: 1, summary: 'Compare research methods', question: 'Which method should we compare?' }, token);
    await outbox.dispatchNext();
    await receive({ conversation: 'ACCEPT' });
    const call = await calls.createCall({ investigationId, accessToken: token, requestId: randomUUID(), expertId, question: 'Which method should we compare?', topic: 'Research' });
    await outbox.dispatchNext();
    return call;
  }
  const draft = async () => (await pool.query<{ content: string }>('SELECT content FROM expert_answer_drafts')).rows[0]?.content;
  const refusals = async () => (await pool.query<{ reason: string; kind: string; state: string; content: string | null; external_user_id: string }>(
    "SELECT reason,kind,state,content,external_user_id FROM channel_inbox_events WHERE reason IN ('text_too_long','unsupported_message') ORDER BY received_at")).rows;
  const notices = async () => (await pool.query<{ content: string; input_event_id: string }>(
    `SELECT n.content,n.input_event_id FROM whatsapp_control_notices n JOIN channel_inbox_events e ON e.id=n.input_event_id
      WHERE e.reason IN ('text_too_long','unsupported_message') ORDER BY n.created_at`)).rows;
  const scalar = async (query: string) => Number((await pool.query<{ n: string }>(query)).rows[0]!.n);

  it('criterion 1: a message up to the limit reaches the inbox and is processed like any other', async () => {
    await open();
    for (const length of [20_000, MAX_EXPERT_MESSAGE_CHARACTERS]) {
      const content = 'a'.repeat(length - 1) + String(length % 10);
      await receive({ conversation: content });
      const row = (await pool.query<{ state: string; content: string | null; kind: string }>("SELECT state,content,kind FROM channel_inbox_events WHERE kind='text' AND reason='participation_processed' AND provider_timestamp IS NOT NULL ORDER BY received_at DESC LIMIT 1")).rows[0]!;
      expect(row).toMatchObject({ kind: 'text', state: 'processed' });
      expect(await draft()).toBe(content);
      await receive({ conversation: 'NO' }); // each size starts a new answer; M27.3 adds the following messages together
    }
    expect(await refusals()).toEqual([]);
  });

  it('criterion 2: a message above the limit, from a specialist in a live session, is answered with the reason and no content is stored', async () => {
    await open();
    await receive({ conversation: 'My answer so far' });
    const control = (await notices()).length;
    const long = 'private-' + 'z'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS);
    const id = randomUUID();
    const result = await receive({ extendedTextMessage: { text: long } }, id);
    expect(result).toMatchObject({ received: 1, ignored: 0 });
    expect(await refusals()).toEqual([{ reason: 'text_too_long', kind: 'unsupported', state: 'unsupported', content: null, external_user_id: user }]);
    const sent = await notices();
    expect(sent).toHaveLength(control + 1);
    expect(sent.at(-1)!.content).toBe('Your message has 65,544 characters, above the limit of 65,536 per message. It was not received; please send it in smaller parts, which are added together into the same answer (up to 200,000 characters in total).');
    expect(await draft()).toBe('My answer so far');
    // Nothing of the content is kept anywhere, and a repeated provider event does not produce a second notice.
    expect(await scalar("SELECT count(*) n FROM channel_inbox_events WHERE content LIKE '%zzzz%' OR content LIKE '%private-%'")).toBe(0);
    expect(await scalar("SELECT count(*) n FROM whatsapp_control_notices WHERE content LIKE '%zzzz%' OR content LIKE '%private-%'")).toBe(0);
    const repeat = await receive({ extendedTextMessage: { text: long } }, id);
    expect(repeat).toMatchObject({ received: 0, duplicates: 1 });
    expect(await notices()).toHaveLength(control + 1);
    while (await controls.dispatchNext()) { /* the notice is a real control notice and is delivered */ }
    expect(transport.send.mock.calls.some(([input]) => input.content.includes('above the limit of 65,536'))).toBe(true);
    expect(await draft()).toBe('My answer so far');
  });

  it('answers a long message in Brazilian Portuguese when that is the specialist language', async () => {
    await setup('pt-BR');
    await open();
    await receive({ conversation: 'y'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS + 1) });
    expect((await notices()).map(n => n.content)).toEqual(['Sua mensagem tem 65.537 caracteres, acima do limite de 65.536 por mensagem. Ela não foi recebida; envie em partes menores, que serão somadas na mesma resposta (até 200.000 caracteres no total).']);
  });

  it('criterion 3: an unsupported message type from a specialist in a live session is answered, with at most one notice per event', async () => {
    await open();
    const id = randomUUID();
    await receive({ imageMessage: { caption: 'private caption' } }, id);
    await receive({ imageMessage: { caption: 'private caption' } }, id);
    await receive({ audioMessage: {} });
    expect(await refusals()).toEqual([
      expect.objectContaining({ reason: 'unsupported_message', kind: 'unsupported', content: null }),
      expect.objectContaining({ reason: 'unsupported_message', kind: 'unsupported', content: null })]);
    const sent = await notices();
    expect(sent.map(n => n.content)).toEqual(Array(2).fill('I only accept text messages. Your message was not received; please send your answer as text.'));
    expect(new Set(sent.map(n => n.input_event_id)).size).toBe(2);
    expect(await scalar("SELECT count(*) n FROM whatsapp_control_notices WHERE content LIKE '%private caption%'")).toBe(0);
  });

  it('criterion 3: without a live session, without consent or from a stranger the refusal stays ignored and is not imported', async () => {
    const heard = async () => await scalar("SELECT count(*) n FROM channel_inbox_events WHERE reason IN ('text_too_long','unsupported_message')")
      + await scalar('SELECT count(*) n FROM whatsapp_control_notices WHERE content IS NOT NULL AND (content LIKE \'%limit of%\' OR content LIKE \'%only accept text%\')');
    const attempts = async () => [await receive({ conversation: 'q'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS + 1) }), await receive({ videoMessage: {} }),
      await receive({ videoMessage: {} }, randomUUID(), '15550000099@s.whatsapp.net')];
    // Active identity with consent but no session.
    for (const result of await attempts()) expect(result).toMatchObject({ received: 0, ignored: 1 });
    expect(await heard()).toBe(0);
    // A closed session is not a live one.
    const call = await open();
    const pending = (await pool.query<{ pending_message_id: string }>('SELECT pending_message_id FROM calls WHERE id=$1', [call.callId])).rows[0]!.pending_message_id;
    await pool.query("UPDATE calls SET status='closed',pending_message_id=NULL WHERE id=$1", [call.callId]);
    for (const result of await attempts()) expect(result).toMatchObject({ received: 0, ignored: 1 });
    expect(await heard()).toBe(0);
    // A pending invitation is not a session yet (the specialist has not accepted).
    await pool.query("UPDATE calls SET status='open',pending_message_id=$2,invitation_pending=true WHERE id=$1", [call.callId, pending]);
    for (const result of await attempts()) expect(result).toMatchObject({ received: 0, ignored: 1 });
    expect(await heard()).toBe(0);
    await pool.query('UPDATE calls SET invitation_pending=false WHERE id=$1', [call.callId]);
    // A live session of a specialist who withdrew consent.
    await pool.query("UPDATE calls SET status='open',pending_message_id=$2 WHERE id=$1", [call.callId, pending]);
    await pool.query('UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE id=$1', [identityId]);
    for (const result of await attempts()) expect(result).toMatchObject({ received: 0, ignored: 1 });
    expect(await heard()).toBe(0);
  });

  it('criterion 4: no unsupported event is stored anonymously because of size or type', async () => {
    await open();
    await receive({ conversation: 'x'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS + 1) });
    await receive({ stickerMessage: {} });
    expect(await scalar("SELECT count(*) n FROM channel_inbox_events WHERE kind='unsupported' AND external_user_id IS NULL AND reason IN ('text_too_long','unsupported_message','unsupported_text')")).toBe(0);
    expect((await refusals()).map(r => r.reason)).toEqual(['text_too_long', 'unsupported_message']);
  });
});

describe('Migration 043 (limits of the specialist entry)', () => {
  const scratchName = 'askhuman_e27_m272_migration_test';
  const scratchUrl = (() => { const u = new URL(url); u.pathname = `/${scratchName}`; return u.toString(); })();
  const sql = (name: string) => readFile(new URL(`../src/db/migrations/${name}`, import.meta.url), 'utf8');
  let admin: DatabasePool, scratch: DatabasePool;
  beforeAll(async () => {
    admin = createPool(url);
    await admin.query(`DROP DATABASE IF EXISTS ${scratchName}`);
    await admin.query(`CREATE DATABASE ${scratchName}`);
    scratch = createPool(scratchUrl);
    await runMigrations(scratch);
  }, 60000);
  afterAll(async () => { await scratch?.end(); await admin?.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`); await admin?.end(); }, 60000);
  const count = async (table: string) => Number((await scratch.query<{ n: string }>(`SELECT count(*) n FROM ${table}`)).rows[0]!.n);
  async function seed(inboxLength: number, answerLength: number) {
    const call = randomUUID(), question = randomUUID(), answer = randomUUID(), account = `baileys:${randomUUID()}`;
    const client = await scratch.connect();
    try {
      await client.query('BEGIN');
      const expert = (await client.query<{ id: string }>("INSERT INTO experts(name,specialty,telegram_user_id) VALUES('Existing','Logistics',$1) RETURNING id", [Math.floor(Math.random() * 1e9)])).rows[0]!;
      await client.query('INSERT INTO baileys_accounts(namespace,account_jid) VALUES($1,$2)', [account, `${Math.floor(Math.random() * 1e10)}@s.whatsapp.net`]);
      const identity = (await client.query<{ id: string }>("INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id) VALUES($1,'whatsapp',$2,'1@s.whatsapp.net') RETURNING id", [expert.id, account])).rows[0]!.id;
      await client.query("INSERT INTO channel_inbox_events(business_account_id,event_key,kind,state,content) VALUES('x',$1,'text','processed',$2)", [randomUUID(), 'i'.repeat(inboxLength)]);
      await client.query("INSERT INTO calls(id,expert_id,original_question,topic,original_message_id,pending_message_id) VALUES($1,$2,'Test question','Logistics',$3,$3)", [call, expert.id, question]);
      await client.query("INSERT INTO messages(id,call_id,author,content) VALUES($1,$2,'user','Test question')", [question, call]);
      await client.query("INSERT INTO messages(id,call_id,author,content,reply_to_message_id) VALUES($1,$2,'expert',$3,$4)", [answer, call, 'a'.repeat(answerLength), question]);
      await client.query("INSERT INTO expert_answer_drafts(call_id,question_id,identity_id,content,review_key) VALUES($1,$2,$3,$4,'k')", [call, question, identity, 'd'.repeat(answerLength)]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }

  it('criterion 5: applies and reverts without losing rows, enforcing the old and new limits on each side', async () => {
    const up = await sql('043_expert_entry_limits.up.sql'), down = await sql('043_expert_entry_limits.down.sql');
    const tables = ['channel_inbox_events', 'messages', 'expert_answer_drafts'];
    // State before 043 (what the deployed worker sees): rows within the old limits, longer ones refused.
    await scratch.query(down);
    await seed(4096, 4000);
    await expect(seed(4097, 100)).rejects.toThrow();
    await expect(seed(10, 4001)).rejects.toThrow();
    const before = await Promise.all(tables.map(count));
    // Apply: no row is rewritten and no row is lost.
    await scratch.query(up);
    expect(await Promise.all(tables.map(count))).toEqual(before);
    // New limits: exact boundaries (the constants are the ones the migration repeats).
    await seed(MAX_EXPERT_MESSAGE_CHARACTERS, MAX_EXPERT_ANSWER_CHARACTERS);
    await expect(seed(MAX_EXPERT_MESSAGE_CHARACTERS + 1, 100)).rejects.toThrow();
    await expect(seed(10, MAX_EXPERT_ANSWER_CHARACTERS + 1)).rejects.toThrow();
    await expect(scratch.query("INSERT INTO messages(call_id,author,content) SELECT call_id,'user',$1 FROM messages LIMIT 1", ['u'.repeat(4001)])).rejects.toThrow();
    const wide = await Promise.all(tables.map(count));
    // Reverting while a longer row exists is refused whole, so nothing is lost or half done.
    await expect(scratch.query(down)).rejects.toThrow('MIGRATION_043_DOWN_ROWS_TOO_LONG');
    expect(await Promise.all(tables.map(count))).toEqual(wide);
    // Once the long rows are deliberately gone the revert applies and every remaining row survives.
    await scratch.query('DELETE FROM channel_inbox_events WHERE length(content)>4096');
    await scratch.query('DELETE FROM expert_answer_drafts WHERE length(content)>4000');
    await scratch.query('DELETE FROM messages WHERE char_length(content)>4000');
    // (the long seed's short question stays, so messages hold one more row than before.)
    const trimmed = [before[0]!, before[1]! + 1, before[2]!];
    expect(await Promise.all(tables.map(count))).toEqual(trimmed);
    await scratch.query(down);
    expect(await Promise.all(tables.map(count))).toEqual(trimmed);
    await expect(seed(4097, 100)).rejects.toThrow();
    await scratch.query(up);
    expect(await Promise.all(tables.map(count))).toEqual(trimmed);
  }, 60000);
});
