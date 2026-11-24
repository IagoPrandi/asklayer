import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import type { ChannelSend } from '../src/channels/transport.js';
import { DisabledTelegramMessenger } from '../src/telegram/client.js';
import { ExpertSessionService } from '../src/consultations/expert-session.js';
import { CallService } from '../src/services/call-service.js';
import { PrivacyService, digest } from '../src/interactions/privacy.js';
import { InteractionService } from '../src/interactions/service.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { queueAcceptedFeedback } from '../src/whatsapp/feedback-offers.js';
import { createDomainApi } from '../src/mcp/domain-api.js';
import { createAskHumanMcpServer } from '../src/mcp/server.js';
import { FREE_CONNECTION_INSTRUCTIONS } from '../src/mcp/instructions.js';

// PRD-27 §5.9 (D-E27-9, D-E27-11): feedback before stop_responses, the answer identified in the message, and its order.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test')) throw new Error('Dedicated loopback _test database required');
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const user = '771@lid', question = 'Which experimental method should be used?', token = randomBytes(32).toString('base64url');
const transport = { prepareMessageId: () => `AHB${randomBytes(16).toString('hex').toUpperCase()}`,
  send: vi.fn((input: ChannelSend) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! })) };
const privacy = new PrivacyService({ inspect: () => Promise.resolve({ status: 'approved' as const, reasons: [] }) });
let pool: DatabasePool, outbox: ChannelOutbox, invitations: WhatsAppInvitationService, workflow: WhatsAppConsultationService, inbox: WhatsAppInbox;
let freeCalls: CallService, internalCalls: CallService, interactions: InteractionService;
let expertId: string, investigationId: string;

beforeAll(async () => { pool = createPool(url); await runMigrations(pool); });
afterAll(async () => { await pool?.end(); });
beforeEach(async () => {
  await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts,investigations,budget_accounts CASCADE');
  await withTransaction(pool, client => bindBaileysAccount(client, account, account.accountJid));
  expertId = (await pool.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,wallet_address,education,email,phone,profile_updated_at) VALUES('Synthetic Specialist','Research',false,'whatsapp','11111111111111111111111111111113','Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`)).rows[0]!.id;
  const identityId = (await pool.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4) RETURNING id`, [expertId, account.namespace, user, WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
  const input = (await pool.query<{ id: string }>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
    VALUES($1,'consent-fixture','text','consent-fixture',$2,'processed',clock_timestamp()) RETURNING id`, [account.namespace, user])).rows[0]!.id;
  await pool.query('INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,\'opt_in\',$3)', [identityId, input, WHATSAPP_CONSENT_VERSION]);
  investigationId = (await pool.query<{ id: string }>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
    VALUES($1,$2,'synthetic','Compare methods','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`, [digest(token), randomUUID()])).rows[0]!.id;
  invitations = new WhatsAppInvitationService(pool, privacy, () => ({ outbox, account }), false);
  workflow = new WhatsAppConsultationService(pool, account, invitations, () => outbox, privacy, undefined);
  outbox = new ChannelOutbox(pool, transport, privacy, (client, key, terms) => key.startsWith('whatsapp-invitation:') ? invitations.authorize(client, key, terms) : workflow.authorize(client, key, terms), account, (client, key) => workflow.claimed(client, key), (client, key) => workflow.lockOutput(client, key));
  inbox = new WhatsAppInbox(pool, account.namespace, account, new WhatsAppParticipationService(pool, account, invitations, workflow, false));
  // The free connection composition (createFreeApiDomain) turns the rule on; the default composition (paid path, internal route) leaves it off.
  freeCalls = new CallService(pool, new DisabledTelegramMessenger(), undefined, undefined, privacy, () => workflow, 'inline', true, true);
  internalCalls = new CallService(pool, new DisabledTelegramMessenger(), undefined, undefined, privacy, () => workflow);
  interactions = new InteractionService(pool, privacy, new DisabledTelegramMessenger(), () => workflow, { freePrivacy: true });
  transport.send.mockClear();
}, 30000);

async function accept() {
  const invitation = await invitations.create(investigationId, { requestId: randomUUID(), expertId, investigationVersion: 1, summary: 'Compare research methods', question, billing: 'free' }, token);
  const output = (await pool.query<{ id: string }>('SELECT id FROM channel_outbox WHERE source_key=$1', [`whatsapp-invitation:${invitation.invitationId}`])).rows[0]!;
  await outbox.dispatchOne(output.id);
  const stanza = (await pool.query<{ external_message_id: string }>('SELECT external_message_id FROM channel_outbox WHERE id=$1', [output.id])).rows[0]!.external_message_id;
  const events = normalizeBaileysMessages(account, account.accountJid, { type: 'notify', messages: [{ key: { id: randomUUID(), fromMe: false, remoteJid: user }, messageTimestamp: Math.floor(Date.now() / 1000),
    message: { extendedTextMessage: { text: 'ACCEPT', contextInfo: { stanzaId: stanza, participant: account.accountJid, remoteJid: user } } } }] });
  await inbox.persist(events);
  while (await inbox.processOne()) { /* drain */ }
}

async function openCall() {
  await accept();
  const api = createDomainApi({ callService: freeCalls, interactions, invitations }, token);
  return (await api.askExpert(question, undefined, { investigationId, expertId, requestId: randomUUID() })).callId;
}

let clock = Date.parse('2026-11-24T20:00:00Z');
/** An answer of the specialist; `at` orders the answers by creation, independent of the identifier. */
async function addAnswer(callId: string, content: string, extra: { id?: string; version?: number; release?: string } = {}) {
  clock += 60_000;
  const id = extra.id ?? randomUUID();
  await pool.query(`INSERT INTO messages(id,call_id,author,content,reply_to_message_id,created_at,version,release_status)
    SELECT $1,id,'expert',$2,original_message_id,$3,$4,$5 FROM calls WHERE id=$6`, [id, content, new Date(clock), extra.version ?? 1, extra.release ?? 'not_required', callId]);
  return id;
}
const criteria = { relevance: 'met', completeness: 'partially_met', clarity: 'met', usefulness: 'not_assessed' } as const;
const record = (answerId: string, answerVersion = 1, specialistComment: string | undefined = 'Explique como escolheu a amostra.') => interactions.feedback(investigationId, {
  requestId: randomUUID(), answerId, answerVersion, origin: 'agent', criteria, comment: 'Private note.', ...(specialistComment ? { specialistComment } : {}) }, token);
const status = async (callId: string) => (await pool.query<{ status: string }>('SELECT status FROM calls WHERE id=$1', [callId])).rows[0]!.status;
const rejection = async (promise: Promise<unknown>) => promise.then(() => undefined, (error: unknown) => error as { code: string; message: string });

describe('M27.4.6 stop_responses needs the feedback of the agent', () => {
  it('criterion 1: a released answer without feedback refuses the stop with FEEDBACK_PENDING, the pending list and the instruction, and closes nothing', async () => {
    const callId = await openCall();
    const answerId = await addAnswer(callId, 'The method is a randomized trial.');
    const error = await rejection(freeCalls.stopResponses(callId, token));
    expect(error?.code).toBe('FEEDBACK_PENDING');
    expect(error?.message).toContain(answerId);
    expect(error?.message).toContain('answerVersion 1');
    expect(error?.message).toContain('record_answer_feedback');
    expect(error?.message).toContain('stop_responses again');
    // No partial effect: the call is open and neither the feedback offer nor the session-ended notice exist.
    expect(await status(callId)).toBe('open');
    expect((await pool.query('SELECT 1 FROM whatsapp_feedback_offers')).rowCount).toBe(0);
    expect((await pool.query("SELECT 1 FROM whatsapp_consultation_outputs WHERE source_key LIKE 'whatsapp-notice:session-ended:%'")).rowCount).toBe(0);
  });

  it('criterion 1: the MCP tool answers the same coded error to the agent, with the instruction in the message', async () => {
    const callId = await openCall();
    await addAnswer(callId, 'The method is a randomized trial.');
    const server = createAskHumanMcpServer(createDomainApi({ callService: freeCalls, interactions, invitations }, token), FREE_CONNECTION_INSTRUCTIONS, false);
    const client = new Client({ name: 'synthetic', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport); await client.connect(clientTransport);
    try {
      const result = await client.callTool({ name: 'stop_responses', arguments: { callId } });
      expect(result.isError).toBe(true);
      const error = (JSON.parse((result.content as { text: string }[])[0]!.text) as { error: { code: string; message: string } }).error;
      expect(error.code).toBe('FEEDBACK_PENDING');
      expect(error.message).toContain('record_answer_feedback');
      expect(await status(callId)).toBe('open');
    } finally { await client.close(); await server.close(); }
  });

  it('criterion 1: with the feedback recorded the stop works, with no sharing, no reply to the offer and no delivery', async () => {
    const callId = await openCall();
    const answerId = await addAnswer(callId, 'The method is a randomized trial.');
    await record(answerId);
    const result = await freeCalls.stopResponses(callId, token);
    expect(result).toMatchObject({ callId, status: 'closed', billing: 'free' });
    expect(await status(callId)).toBe('closed');
    // The specialist has not answered the offer and nothing was shared: the recording alone was enough.
    expect((await pool.query('SELECT choice FROM whatsapp_feedback_offers WHERE call_id=$1', [callId])).rows).toEqual([{ choice: null }]);
    expect((await pool.query('SELECT 1 FROM feedback_deliveries')).rowCount).toBe(0);
  });

  it('criterion 1: without a released answer the stop is free, also with a held answer and for a call that is already closed', async () => {
    const empty = await openCall();
    expect(await freeCalls.stopResponses(empty, token)).toMatchObject({ status: 'closed' });
    expect(await freeCalls.stopResponses(empty, token)).toMatchObject({ status: 'closed' });
  });

  it('criterion 1: a held answer is not released, so it needs no feedback', async () => {
    const callId = await openCall();
    await addAnswer(callId, 'Held for review.', { release: 'held' });
    expect(await freeCalls.stopResponses(callId, token)).toMatchObject({ status: 'closed' });
  });

  it('criterion 1: feedback of another version does not cover the released one, and only the pending answers are listed', async () => {
    const callId = await openCall();
    const covered = await addAnswer(callId, 'First answer, with feedback.');
    const stale = await addAnswer(callId, 'Second answer, revised.', { version: 2 });
    const pending = await addAnswer(callId, 'Third answer, without feedback.');
    await record(covered);
    // Feedback of version 1 of the revised answer: the released version is 2.
    await pool.query(`INSERT INTO answer_feedback(investigation_id,answer_id,answer_version,question_id,origin,request_id,input_hash,assessment,version)
      SELECT $1,$2,1,reply_to_message_id,'agent',$3,'h','{"criteria":{"relevance":"met","completeness":"met","clarity":"met","usefulness":"met"},"comment":"v1"}'::jsonb,1 FROM messages WHERE id=$2
      ON CONFLICT DO NOTHING`, [investigationId, stale, randomUUID()]);
    const error = await rejection(freeCalls.stopResponses(callId, token));
    expect(error?.code).toBe('FEEDBACK_PENDING');
    expect(error?.message).toContain(stale);
    expect(error?.message).toContain('answerVersion 2');
    expect(error?.message).toContain(pending);
    expect(error?.message).not.toContain(covered);
    expect(error?.message).toContain('(2)');
    await record(stale, 2);
    await record(pending);
    expect(await freeCalls.stopResponses(callId, token)).toMatchObject({ status: 'closed' });
  });

  it('criterion 2: a stop made by the system (the response window ended) is not blocked by the missing feedback', async () => {
    const callId = await openCall();
    await addAnswer(callId, 'The method is a randomized trial.');
    // The window opens when the question reaches the specialist.
    while (await outbox.dispatchNext()) { /* drain */ }
    expect((await pool.query('SELECT 1 FROM consultation_response_windows')).rowCount).toBe(1);
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '1 hour',deadline_at=clock_timestamp()-interval '1 second'");
    await new ExpertSessionService(pool, new DisabledTelegramMessenger()).tick(account.namespace);
    expect(await status(callId)).toBe('closed');
  });

  // Regression found by the final suite: the summary of a stop must carry the payment state read AFTER the close
  // (a funded round becomes refunding, an unfunded one expires). With the rule on, the read for the rule must not replace it.
  it('criterion 2: with the rule on, the summary of a paid stop carries the payment read after the close, and a paid stop needs no feedback', async () => {
    const callId = await openCall();
    await addAnswer(callId, 'The method is a randomized trial.');
    const seen: string[] = [];
    const spy = vi.spyOn(freeCalls as unknown as { currentPayment: (client: { query: typeof pool.query }, id: string) => Promise<unknown> }, 'currentPayment')
      .mockImplementation(async (client, id) => {
        const state = ((await client.query('SELECT status FROM calls WHERE id=$1', [id])).rows[0] as { status: string }).status;
        seen.push(state);
        return state === 'closed' ? { status: 'refunding', reason: 'RESPONSE_PERIOD_STOPPED' } : { status: 'funded' };
      });
    try {
      const result = await freeCalls.stopResponses(callId, token);
      expect(seen).toContain('closed');
      expect(seen.at(-1)).toBe('closed');
      expect(result).toMatchObject({ billing: 'paid', payment: { status: 'refunding', reason: 'RESPONSE_PERIOD_STOPPED' } });
      expect(await status(callId)).toBe('closed');
    } finally { spy.mockRestore(); }
  });

  it('criterion 2: the default composition (paid path and internal route) is not blocked', async () => {
    const callId = await openCall();
    await addAnswer(callId, 'The method is a randomized trial.');
    expect(await internalCalls.stopResponses(callId, token)).toMatchObject({ status: 'closed' });
  });
});

describe('M27.4.6 the feedback message identifies the answer and leaves in the order of the answers', () => {
  // The identifiers invert the alphabetical order of the creation order: a sort by identifier would send the second answer first.
  const FIRST_ID = 'ffffffff-ffff-4fff-8fff-fffffffffff1', SECOND_ID = '00000000-0000-4000-8000-000000000002';

  async function acceptedOffer(language: 'en' | 'pt-BR') {
    const callId = await openCall();
    await pool.query('UPDATE calls SET interaction_language=$2 WHERE id=$1', [callId, language]);
    const first = await addAnswer(callId, 'Vale a pena utilizar um agente autônomo para este tipo de tarefa repetitiva, desde que haja revisão humana nas etapas críticas.', { id: FIRST_ID });
    const second = await addAnswer(callId, 'Segunda resposta:\nuse amostras maiores.', { id: SECOND_ID });
    await record(first);
    await record(second, 1, 'Detalhe a escolha do tamanho da amostra.');
    await freeCalls.stopResponses(callId, token);
    await pool.query("UPDATE whatsapp_feedback_offers SET choice='accepted',decided_at=clock_timestamp() WHERE call_id=$1", [callId]);
    return { callId, first, second };
  }

  it('criterion 6: two answers whose identifiers invert the alphabetical order are queued in the order they were created', async () => {
    const { first, second } = await acceptedOffer('en');
    expect(FIRST_ID > SECOND_ID).toBe(true);
    const queued: { source: string; content: string }[] = [];
    await queueAcceptedFeedback(pool, account.namespace, privacy, (_client, candidate, content) => { queued.push({ source: candidate.source_key, content }); return Promise.resolve(); });
    expect(queued.map(item => item.source)).toEqual([`whatsapp-notice:feedback-offer:${first}:1`, `whatsapp-notice:feedback-offer:${second}:1`]);
    expect(queued[0]!.content).toMatch(/^Feedback on your answer 1 of 2 \(Nov 24 at 17:\d{2}, São Paulo time\): «Vale a pena utilizar um agente autônomo/);
    expect(queued[1]!.content).toMatch(/^Feedback on your answer 2 of 2 \(Nov 24 at 17:\d{2}, São Paulo time\): «Segunda resposta: use amostras maiores\.»/);
  });

  it('criterion 5: the automatic message carries the number, the total, the date and the start of the answer, in Portuguese and cut at 80 characters', async () => {
    await acceptedOffer('pt-BR');
    const queued: string[] = [];
    await queueAcceptedFeedback(pool, account.namespace, privacy, (_client, _candidate, content) => { queued.push(content); return Promise.resolve(); });
    expect(queued[0]).toMatch(/^Feedback sobre sua resposta 1 de 2 \(24\/11 às 17:\d{2}\): «Vale a pena utilizar um agente autônomo para este tipo de tarefa repetitiva, des…»\n/);
    expect(queued[0]).not.toContain('revisão humana');
    expect(queued[0]).toContain('Explique como escolheu a amostra.');
    expect(queued[1]).toContain('resposta 2 de 2');
  });

  it('criterion 5: the manual sharing uses the same header as the automatic message', async () => {
    const { callId, first } = await acceptedOffer('pt-BR');
    const feedbackId = (await pool.query<{ id: string }>("SELECT id FROM answer_feedback WHERE answer_id=$1 AND origin='agent'", [first])).rows[0]!.id;
    const shared = await interactions.share(investigationId, feedbackId, { requestId: randomUUID(), consent: true, comment: 'Comentário revisado.', dimensions: ['relevance'] }, token);
    const manual = (await pool.query<{ content: string }>('SELECT content FROM feedback_deliveries WHERE id=$1', [shared.deliveryId])).rows[0]!.content;
    const queued: string[] = [];
    await queueAcceptedFeedback(pool, account.namespace, privacy, (_client, candidate, content) => { if (candidate.source_key.includes(first)) queued.push(content); return Promise.resolve(); });
    expect(manual.split('\n')[0]).toBe(queued[0]!.split('\n')[0]);
    expect(manual.split('\n')[0]).toContain('resposta 1 de 2');
    expect(manual).toContain('Comentário revisado.');
    expect(callId).toBeDefined();
  });

  it('criterion 5: a start of the answer with a contact is left out of the header and the feedback is still sent', async () => {
    const callId = await openCall();
    const answer = await addAnswer(callId, 'Veja o guia em exemplo.com.br antes de decidir.');
    await record(answer);
    await freeCalls.stopResponses(callId, token);
    await pool.query("UPDATE whatsapp_feedback_offers SET choice='accepted',decided_at=clock_timestamp() WHERE call_id=$1", [callId]);
    const queued: string[] = [];
    await queueAcceptedFeedback(pool, account.namespace, privacy, (_client, _candidate, content) => { queued.push(content); return Promise.resolve(); });
    expect(queued).toHaveLength(1);
    expect(queued[0]!.split('\n')[0]).toMatch(/^Feedback on your answer 1 of 1 \(Nov 24 at 17:\d{2}, São Paulo time\)$/);
    expect(queued[0]).toContain('Explique como escolheu a amostra.');
    expect(queued[0]).not.toContain('exemplo.com.br');
    expect((await pool.query('SELECT 1 FROM whatsapp_consultation_outputs WHERE blocked_reason IS NOT NULL AND source_key LIKE \'whatsapp-notice:feedback-offer:%\'')).rowCount).toBe(0);
  });

  it('criterion 5: a comment of the agent with a contact stays a recoverable pendency, retried later, never sent', async () => {
    const callId = await openCall();
    const answer = await addAnswer(callId, 'Resposta sem contato nenhum.');
    await record(answer, 1, 'Veja o guia em exemplo.com.br para detalhar.');
    await freeCalls.stopResponses(callId, token);
    await pool.query("UPDATE whatsapp_feedback_offers SET choice='accepted',decided_at=clock_timestamp() WHERE call_id=$1", [callId]);
    const queued: string[] = [];
    await queueAcceptedFeedback(pool, account.namespace, privacy, (_client, _candidate, content) => { queued.push(content); return Promise.resolve(); });
    expect(queued).toEqual([]);
    const row = (await pool.query<{ blocked_reason: string; retry: boolean }>("SELECT blocked_reason,feedback_retry_at>clock_timestamp() retry FROM whatsapp_consultation_outputs WHERE source_key LIKE 'whatsapp-notice:feedback-offer:%'")).rows[0];
    expect(row).toEqual({ blocked_reason: 'PERSONAL_CONTACT_NOT_ALLOWED', retry: true });
    expect((await pool.query('SELECT 1 FROM feedback_deliveries')).rowCount).toBe(0);
  });

  it('criterion 5: the manual sharing also leaves out a start of the answer that trips the contact check', async () => {
    const callId = await openCall();
    const answer = await addAnswer(callId, 'Veja o guia em exemplo.com.br antes de decidir.');
    const recorded = await record(answer);
    const shared = await interactions.share(investigationId, recorded.feedbackId, { requestId: randomUUID(), consent: true, comment: 'Comentário revisado.', dimensions: ['relevance'] }, token);
    const manual = (await pool.query<{ content: string }>('SELECT content FROM feedback_deliveries WHERE id=$1', [shared.deliveryId])).rows[0]!.content;
    expect(manual.split('\n')[0]).toMatch(/^Feedback on your answer 1 of 1 \(Nov 24 at 17:\d{2}, São Paulo time\)$/);
    expect(manual).not.toContain('exemplo.com.br');
    expect(manual).toContain('Comentário revisado.');
  });

  it('criterion 6: the real flush stamps the outbox in the order of the answers, and the claim delivers the first answer first', async () => {
    const { first, second } = await acceptedOffer('en');
    expect(FIRST_ID > SECOND_ID).toBe(true);
    await workflow.flushNotices();
    const rows = (await pool.query<{ source_key: string; created_at: Date }>("SELECT source_key,created_at FROM channel_outbox WHERE source_key LIKE 'whatsapp-notice:feedback-offer:%' ORDER BY created_at,id")).rows;
    expect(rows.map(row => row.source_key)).toEqual([`whatsapp-notice:feedback-offer:${first}:1`, `whatsapp-notice:feedback-offer:${second}:1`]);
    expect(rows[0]!.created_at.getTime()).toBeLessThan(rows[1]!.created_at.getTime());
    // authorizeOfferFeedback recomputes the header at dispatch; the claim (ORDER BY created_at, id) hands them out in this order.
    while (await outbox.dispatchNext()) { /* drain */ }
    const sent = transport.send.mock.calls.map(([input]) => input.content).filter(content => content.startsWith('Feedback on your answer'));
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('answer 1 of 2');
    expect(sent[1]).toContain('answer 2 of 2');
  });
});
