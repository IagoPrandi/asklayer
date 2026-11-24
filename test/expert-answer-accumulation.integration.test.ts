import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { CallService } from '../src/services/call-service.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { digest } from '../src/interactions/privacy.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { MAX_EXPERT_ANSWER_CHARACTERS, MAX_EXPERT_MESSAGE_CHARACTERS } from '../src/channels/expert-text-limits.js';
import { answerOverflowText, answerReviewText } from '../src/consultations/answer-notices.js';
import { ANSWER_PART_CHARACTERS } from '../src/consultations/answer-parts.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppControlNotices } from '../src/whatsapp/control-notices.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { listHistory, HISTORY_DEFAULTS, readHistorySession } from '../src/expert-portal/history.js';
import { sessionPage } from '../src/expert-portal/history-pages.js';
import type { ChannelSend } from '../src/channels/transport.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('An isolated loopback TEST_DATABASE_URL ending in _test is required');
let pool: DatabasePool, portal: DatabasePool;
beforeAll(async () => {
  pool = createPool(url);
  await runMigrations(pool);
  await installAccountDatabaseRoles(pool);
  const password = randomBytes(32).toString('hex');
  await pool.query(`ALTER ROLE ${PORTAL_ROLE} LOGIN PASSWORD '${password}'`);
  const connection = new URL(url); connection.username = PORTAL_ROLE; connection.password = password;
  portal = createPool(connection.toString());
  portal.on('error', () => undefined);
}, 120_000);
afterAll(async () => { await Promise.all([portal?.end(), pool?.end()]); });

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** A deterministic text with words, line breaks and emoji, so that a lost, repeated or moved stretch changes the hash. It starts and ends with a letter. */
function fill(length: number, seed: number): string {
  const units = [...'abcdefghijklmnopqrstuvwxyz0123456789 é😀', '\n'];
  let state = seed;
  const out: string[] = ['q'];
  let size = 1;
  while (size < length) {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    const unit = units[state % units.length]!;
    out.push(unit); size += unit.length;
  }
  if (size > length || /^\s$/.test(out[out.length - 1]!)) { size -= out[out.length - 1]!.length; out[out.length - 1] = 'z'; size += 1; }
  while (size < length) { out.push('z'); size += 1; }
  const text = out.join('');
  if (text.length !== length) throw new Error('FIXTURE_LENGTH');
  return text;
}

describe('M27.3 the answer accumulates, is sent once and reaches the agent in parts', () => {
  const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
  const user = '15550000002@s.whatsapp.net', token = 'synthetic_accumulation_owner_token_012345678901234567';
  const messenger = { sendMessage: vi.fn(() => Promise.resolve(1)), sendNotice: vi.fn(() => Promise.resolve()) };
  const transport = { prepareMessageId: () => randomUUID(), send: vi.fn((input: ChannelSend) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! })) };
  let invitations: WhatsAppInvitationService, workflow: WhatsAppConsultationService, outbox: ChannelOutbox, inbox: WhatsAppInbox, controls: WhatsAppControlNotices, calls: CallService;
  let expertId: string, investigationId: string, identityId: string, callId: string;

  async function setup(language: 'en' | 'pt-BR' = 'en') {
    await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts,investigations,budget_accounts,telegram_updates,"user" CASCADE');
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
  async function receive(text: string, id = randomUUID(), sender = user) {
    const result = await inbox.persist(normalizeBaileysMessages(account, account.accountJid, message({ conversation: text }, id, sender)));
    for (let i = 0; i < 20; i++) if (!await inbox.processOne()) return result;
    throw new Error('Inbox did not drain');
  }
  /** Sends the pending control notices (the review notices among them) the way the worker does. */
  const deliver = async () => { while (await controls.dispatchNext()) { /* every pending notice is claimed and sent */ } };
  /** Waits one second so that the next message is strictly after the notice just claimed (provider timestamps have a one second resolution). */
  const tick = () => new Promise(resolve => setTimeout(resolve, 1100));
  async function open() {
    await invitations.create(investigationId, { requestId: randomUUID(), expertId, investigationVersion: 1, summary: 'Compare research methods', question: 'Which method should we compare?' }, token);
    await outbox.dispatchNext();
    await receive('ACCEPT');
    const call = await calls.createCall({ investigationId, accessToken: token, requestId: randomUUID(), expertId, question: 'Which method should we compare?', topic: 'Research' });
    callId = call.callId;
    await outbox.dispatchNext();
    return call;
  }
  const draftRow = async () => (await pool.query<{ content: string; parts: number; updated_at: Date; created_at: Date }>('SELECT content,parts,updated_at,created_at FROM expert_answer_drafts')).rows[0];
  const answers = async () => (await pool.query<{ content: string; delivered_parts: number; delivered_to_agent: boolean }>("SELECT content,delivered_parts,delivered_to_agent FROM messages WHERE author='expert' ORDER BY created_at")).rows;
  const notices = async () => (await pool.query<{ state: string; content: string | null }>('SELECT state,content FROM whatsapp_control_notices ORDER BY created_at,id')).rows;
  const sentTexts = () => transport.send.mock.calls.map(([input]) => input.content);
  const reviews = (rows: { content: string | null }[]) => rows.filter(row => row.content?.startsWith('I received') || row.content?.startsWith('Recebi'));
  /** The specialist writes the messages and confirms; every review notice that is still pending is delivered before the confirmation. */
  async function writeAndSend(texts: string[]) {
    for (const text of texts) await receive(text);
    await deliver();
    await tick();
    await receive('ENVIAR');
  }

  it('criterion 1: three messages in a row, then ENVIAR, make one specialist message with the three in order', async () => {
    await open();
    const texts = ['First message of the answer', 'Second message, with more detail', 'Third and last message'];
    for (const [index, text] of texts.entries()) {
      await receive(text);
      expect(await draftRow()).toMatchObject({ parts: index + 1, content: texts.slice(0, index + 1).join('\n\n') });
    }
    expect(await answers()).toHaveLength(0);
    const draft = (await draftRow())!;
    expect(draft.updated_at.getTime()).toBeGreaterThanOrEqual(draft.created_at.getTime());
    await deliver();
    await tick();
    await receive('ENVIAR');
    const stored = await answers();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.content).toBe(texts.join('\n\n'));
    expect(await draftRow()).toBeUndefined();
    const read = await calls.getCall(callId, token);
    expect(read.messages).toHaveLength(1);
    expect(read.messages[0]!.content).toBe(texts.join('\n\n'));
    expect(read.messages[0]).not.toHaveProperty('partCount');
    expect(read.status).toBe('answered');
  }, 60_000);

  it('NO / EDITAR discards the whole accumulated draft, and what follows starts a new answer', async () => {
    await open();
    await receive('one');
    await receive('two');
    expect(await draftRow()).toMatchObject({ parts: 2 });
    await receive('EDITAR');
    expect(await draftRow()).toBeUndefined();
    await receive('a fresh start');
    expect(await draftRow()).toMatchObject({ parts: 1, content: 'a fresh start' });
    expect(await answers()).toHaveLength(0);
    expect(reviews(await notices()).map(n => n.content)).toContain(answerReviewText(1, 'a fresh start'.length, 'en'));
  }, 60_000);

  it('criterion 2: the review notice of the earlier revision that was not sent is cancelled and the new one carries the right count', async () => {
    await open();
    const base = (await notices()).length;
    await receive('first');
    await receive('second');
    await receive('third');
    const rows = (await notices()).slice(base);
    expect(rows.map(row => row.state)).toEqual(['cancelled', 'cancelled', 'pending']);
    expect(rows.map(row => row.content)).toEqual([null, null, answerReviewText(3, 'first\n\nsecond\n\nthird'.length, 'en')]);
    await deliver();
    expect(sentTexts().filter(text => text.startsWith('I received'))).toEqual([answerReviewText(3, 'first\n\nsecond\n\nthird'.length, 'en')]);
    // A notice that was already sent stays sent: only an unsent one is cancelled.
    await receive('fourth');
    const states = (await notices()).slice(base).map(row => row.state);
    expect(states).toHaveLength(4);
    expect(states[2]).not.toBe('cancelled');
    expect(states[3]).toBe('pending');
  }, 60_000);

  it('criterion 3: ENVIAR before the notice of the current revision was sent is refused, and the refusal tells the specialist to wait', async () => {
    await open();
    await receive('first');
    await deliver();
    await tick();
    await receive('second'); // a newer revision whose notice is still pending
    await receive('ENVIAR');
    expect(await answers()).toHaveLength(0);
    expect(await draftRow()).toMatchObject({ parts: 2 });
    const refusal = (await notices()).at(-1)!;
    expect(refusal.content).toBe('Wait for the confirmation prompt before confirming your answer.');
    await deliver();
    await tick();
    await receive('ENVIAR');
    expect((await answers()).map(row => row.content)).toEqual(['first\n\nsecond']);
  }, 60_000);

  it('criterion 3 in Portuguese: the refusal asks to wait and the review notice uses ENVIAR and EDITAR', async () => {
    await setup('pt-BR');
    await open();
    await receive('primeira');
    await receive('ENVIAR');
    expect(await answers()).toHaveLength(0);
    const rows = await notices();
    expect(rows.at(-1)!.content).toBe('Aguarde a solicitação de confirmação antes de confirmar sua resposta.');
    expect(reviews(rows).at(-1)!.content).toBe(answerReviewText(1, 'primeira'.length, 'pt-BR'));
    expect(reviews(rows).at(-1)!.content).toContain('Envie ENVIAR para enviar');
  }, 60_000);

  it('criterion 4 and 6: a message that would pass the total limit is not added, nothing is lost, and the notice says what fits and what to do', async () => {
    await open();
    const first = [fill(65_000, 1), fill(65_000, 2), fill(65_000, 3)];
    for (const text of first) await receive(text);
    const kept = first.join('\n\n');
    expect(await draftRow()).toMatchObject({ parts: 3 });
    expect((await draftRow())!.content).toBe(kept);
    const before = (await notices()).length, reviewsBefore = reviews(await notices()).length;
    await receive(fill(5_000, 4));
    const after = await draftRow();
    expect(after!.parts).toBe(3);
    expect(after!.content).toBe(kept);
    expect(sha(after!.content)).toBe(sha(kept));
    const rows = await notices();
    expect(rows).toHaveLength(before + 1);
    expect(reviews(rows)).toHaveLength(reviewsBefore); // the refusal is not a review, so no new ENVIAR gate is opened
    expect(rows.at(-1)!.content).toBe(answerOverflowText('en', { parts: 3, length: kept.length }, 5_000));
    expect(rows.at(-1)!.content).toContain('Up to 4,994 characters more fit');
    expect(rows.at(-1)!.content).toContain('send YES to send it as it is');
    expect(MAX_EXPERT_ANSWER_CHARACTERS - kept.length - 2).toBe(4_994);
    // What fits exactly is accepted, and the answer then holds exactly the limit.
    const last = fill(4_994, 5);
    await receive(last);
    expect(await draftRow()).toMatchObject({ parts: 4 });
    expect((await draftRow())!.content).toHaveLength(MAX_EXPERT_ANSWER_CHARACTERS);
    await receive('x');
    expect((await draftRow())!.content).toHaveLength(MAX_EXPERT_ANSWER_CHARACTERS);
    expect(await draftRow()).toMatchObject({ parts: 4 });
    await deliver();
    await tick();
    await receive('ENVIAR');
    const stored = await answers();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.content).toBe([...first, last].join('\n\n'));
  }, 120_000);

  it('criterion 4 in Portuguese: the overflow notice is in the specialist language', async () => {
    await setup('pt-BR');
    await open();
    for (const seed of [1, 2, 3]) await receive(fill(65_000, seed));
    await receive(fill(5_000, 4));
    expect((await notices()).at(-1)!.content).toBe(answerOverflowText('pt-BR', { parts: 3, length: 195_004 }, 5_000));
    expect((await notices()).at(-1)!.content).toContain('Cabem mais 4.994 caracteres.');
  }, 120_000);

  it('criterion 6: an answer above 200,000 characters is never stored, not even by the database', async () => {
    await open();
    const question = (await pool.query<{ id: string }>("SELECT id FROM messages WHERE author='user' LIMIT 1")).rows[0]!.id;
    await expect(pool.query("INSERT INTO messages(call_id,author,content,reply_to_message_id) VALUES($1,'expert',$2,$3)", [callId, 'a'.repeat(MAX_EXPERT_ANSWER_CHARACTERS + 1), question])).rejects.toMatchObject({ code: '23514' });
    await expect(pool.query("INSERT INTO expert_answer_drafts(call_id,question_id,identity_id,content,review_key) VALUES($1,$2,$3,$4,'k')", [callId, question, identityId, 'a'.repeat(MAX_EXPERT_ANSWER_CHARACTERS + 1)])).rejects.toMatchObject({ code: '23514' });
    expect(await answers()).toHaveLength(0);
  }, 60_000);

  it('ignores a long message from a specialist without a session: no draft, no notice, nothing imported', async () => {
    const result = await receive(fill(MAX_EXPERT_MESSAGE_CHARACTERS, 9));
    expect(result).toMatchObject({ received: 0 });
    await receive(fill(30_000, 10));
    expect(await draftRow()).toBeUndefined();
    expect(await notices()).toEqual([]);
    expect(Number((await pool.query<{ n: string }>('SELECT count(*) n FROM channel_inbox_events WHERE length(content) > 4096')).rows[0]!.n)).toBe(0);
  }, 60_000);

  it('criterion 7: get_answer shows activity drafting with the draft open, and never the content', async () => {
    await open();
    const idle = await calls.getCall(callId, token);
    expect(idle.expertSession).toMatchObject({ state: 'active', activity: 'idle' });
    expect(idle.expertSession).not.toHaveProperty('draftParts');
    const secrets = ['SEGREDO-ALFA-31415', 'SEGREDO-BETA-27182', 'SEGREDO-GAMA-16180'];
    for (const [index, secret] of secrets.entries()) {
      await receive(`${secret} detalhe da resposta ${'z'.repeat(40)}`);
      const drafting = await calls.getCall(callId, token);
      expect(drafting.expertSession).toMatchObject({ activity: 'drafting', draftParts: index + 1 });
      expect(drafting.messages).toEqual([]);
      const text = JSON.stringify(drafting);
      for (const earlier of secrets) { expect(text).not.toContain(earlier); expect(text).not.toContain('detalhe da resposta'); }
    }
    await deliver();
    await tick();
    await receive('ENVIAR');
    const sent = await calls.getCall(callId, token);
    expect(sent.expertSession).toMatchObject({ activity: 'idle' });
    expect(sent.expertSession).not.toHaveProperty('draftParts');
    expect(sent.messages).toHaveLength(1);
    await calls.stopResponses(callId, token);
    expect((await calls.getCall(callId, token)).expertSession).toMatchObject({ state: 'ended', activity: 'ended' });
  }, 60_000);

  it('criterion 5: an answer of 200,000 characters is whole in the portal history and reaches the agent in parts identical to the original', async () => {
    await open();
    const sizes = [65_000, 65_000, 65_000, 4_994];
    const texts = sizes.map((size, index) => fill(size, 20 + index));
    const original = texts.join('\n\n');
    expect(original).toHaveLength(MAX_EXPERT_ANSWER_CHARACTERS);
    await writeAndSend(texts);
    const stored = await answers();
    expect(stored).toHaveLength(1);
    expect(stored[0]!.content).toBe(original);

    // The portal: the account of the specialist reads the whole answer through the history function, and the page carries it whole.
    const userId = 'user-long-answer';
    const owner = await pool.connect();
    try {
      await owner.query('BEGIN');
      await owner.query('SET LOCAL session_replication_role = replica');
      await owner.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [userId, expertId]);
      await owner.query('COMMIT');
    } finally { owner.release(); }
    const started = performance.now();
    const session = await readHistorySession(portal, userId, callId);
    const readMs = performance.now() - started;
    expect(session).toBeDefined();
    expect(session!.rounds).toHaveLength(1);
    expect(session!.rounds[0]!.answer).toHaveLength(MAX_EXPERT_ANSWER_CHARACTERS);
    expect(session!.rounds[0]!.answer).toBe(original);
    expect(sha(session!.rounds[0]!.answer)).toBe(sha(original));
    const renderStarted = performance.now();
    const html = sessionPage(session!, callId, { language: 'en', supportEmail: 'support@askhuman.test', whatsappNumber: '+15550000009' });
    const renderMs = performance.now() - renderStarted;
    const escaped = original.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    expect(html).toContain(escaped);
    const listStarted = performance.now();
    const list = await listHistory(portal, userId, { ...HISTORY_DEFAULTS }, new Date());
    const listMs = performance.now() - listStarted;
    expect(list.total).toBe(1);
    process.stderr.write(`M27.3 portal with a ${MAX_EXPERT_ANSWER_CHARACTERS}-character answer: session read ${readMs.toFixed(0)} ms, page render ${renderMs.toFixed(0)} ms (${(html.length / 1000).toFixed(0)} kB), list ${listMs.toFixed(0)} ms
`);

    // The agent: part by part, only what is returned is consumed, and the parts joined are the original.
    const reads: { content: string; part?: number | undefined; partCount?: number | undefined; hasMore?: boolean | undefined }[] = [];
    for (let i = 0; i < 20; i++) {
      const read = await calls.getCall(callId, token);
      if (read.messages.length === 0) break;
      expect(read.messages).toHaveLength(1);
      reads.push(read.messages[0]!);
      expect(read.expertSession).toMatchObject({ activity: 'idle' });
      if (!read.messages[0]!.hasMore) break;
      // Between two reads the unread part stays unread.
      const row = (await answers())[0]!;
      expect(row.delivered_to_agent).toBe(false);
      expect(row.delivered_parts).toBe(reads.length);
    }
    expect(reads.length).toBeGreaterThan(1);
    expect(reads.length).toBeLessThanOrEqual(11);
    const count = reads[0]!.partCount!;
    expect(reads).toHaveLength(count);
    reads.forEach((part, index) => {
      expect(part.part).toBe(index + 1);
      expect(part.partCount).toBe(count);
      expect(part.hasMore).toBe(index < count - 1);
      expect(part.content.length).toBeLessThanOrEqual(ANSWER_PART_CHARACTERS);
    });
    expect(new Set(reads.map(part => sha(part.content))).size).toBe(count);
    const joined = reads.map(part => part.content).join('');
    expect(joined).toBe(original);
    expect(sha(joined)).toBe(sha(original));
    const finished = (await answers())[0]!;
    expect(finished).toMatchObject({ delivered_to_agent: true, delivered_parts: count });
    expect((await calls.getCall(callId, token)).messages).toEqual([]);
  }, 240_000);

  it('a read never returns a later answer ahead of an answer that still has parts, and then short answers share one read', async () => {
    await open();
    const long = fill(45_000, 31);
    await writeAndSend([long]);
    const first = await calls.getCall(callId, token);
    expect(first.messages).toHaveLength(1);
    expect(first.messages[0]).toMatchObject({ part: 1, hasMore: true });
    // A later, short answer exists while the long one is half read.
    const question = (await pool.query<{ id: string }>("SELECT id FROM messages WHERE author='user' ORDER BY created_at LIMIT 1")).rows[0]!.id;
    await pool.query("INSERT INTO messages(call_id,author,content,reply_to_message_id) VALUES($1,'expert','short later answer',$2)", [callId, question]);
    const second = await calls.getCall(callId, token);
    expect(second.messages).toHaveLength(1);
    expect(second.messages[0]).toMatchObject({ part: 2, hasMore: true });
    const third = await calls.getCall(callId, token);
    expect(third.messages).toHaveLength(2);
    expect(third.messages[0]).toMatchObject({ part: 3, partCount: 3, hasMore: false });
    expect(third.messages[1]).toMatchObject({ content: 'short later answer' });
    expect(third.messages[1]).not.toHaveProperty('partCount');
    expect(first.messages[0]!.content + second.messages[0]!.content + third.messages[0]!.content).toBe(long);
    expect((await calls.getCall(callId, token)).messages).toEqual([]);
  }, 120_000);

  it('migration 044 applies and reverts without losing a draft, and refuses to revert a half-read answer', async () => {
    await open();
    await receive('kept after the revert');
    const down = await import('node:fs/promises').then(fs => fs.readFile(new URL('../src/db/migrations/044_expert_answer_accumulation.down.sql', import.meta.url), 'utf8'));
    const up = await import('node:fs/promises').then(fs => fs.readFile(new URL('../src/db/migrations/044_expert_answer_accumulation.up.sql', import.meta.url), 'utf8'));
    const question = (await pool.query<{ id: string }>("SELECT id FROM messages WHERE author='user' LIMIT 1")).rows[0]!.id;
    await pool.query("INSERT INTO messages(call_id,author,content,reply_to_message_id,delivered_parts) VALUES($1,'expert','half read',$2,1)", [callId, question]);
    await expect(pool.query(down)).rejects.toMatchObject({ message: 'MIGRATION_044_DOWN_PARTIAL_DELIVERY' });
    await pool.query("UPDATE messages SET delivered_parts=0 WHERE content='half read'");
    await pool.query(down);
    expect((await pool.query<{ content: string }>('SELECT content FROM expert_answer_drafts')).rows[0]!.content).toBe('kept after the revert');
    expect((await pool.query("SELECT 1 FROM information_schema.columns WHERE table_name IN ('expert_answer_drafts','messages') AND column_name IN ('parts','updated_at','delivered_parts')")).rowCount).toBe(0);
    await pool.query(up);
    expect((await pool.query<{ parts: number }>('SELECT parts FROM expert_answer_drafts')).rows[0]!.parts).toBe(1);
  }, 60_000);
});
