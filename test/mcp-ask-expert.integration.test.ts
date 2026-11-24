import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import type { ChannelSend } from '../src/channels/transport.js';
import { DisabledTelegramMessenger } from '../src/telegram/client.js';
import { CallService } from '../src/services/call-service.js';
import { PrivacyService, digest } from '../src/interactions/privacy.js';
import { InteractionService } from '../src/interactions/service.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { createDomainApi } from '../src/mcp/domain-api.js';
import { createAskHumanMcpServer } from '../src/mcp/server.js';
import { FREE_CONNECTION_INSTRUCTIONS } from '../src/mcp/instructions.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test')) throw new Error('Dedicated loopback _test database required');
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const user = '771@lid', question = 'Which experimental method should be used?', token = randomBytes(32).toString('base64url');
const transport = { prepareMessageId: () => `AHB${randomBytes(16).toString('hex').toUpperCase()}`,
  send: vi.fn((input: ChannelSend) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! })) };
const privacy = new PrivacyService({ inspect: () => Promise.resolve({ status: 'approved' as const, reasons: [] }) });
let pool: DatabasePool, outbox: ChannelOutbox, invitations: WhatsAppInvitationService, workflow: WhatsAppConsultationService, inbox: WhatsAppInbox, calls: CallService;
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
  calls = new CallService(pool, new DisabledTelegramMessenger(), undefined, undefined, privacy, () => workflow);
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

async function connect() {
  const api = createDomainApi({ callService: calls, interactions: new InteractionService(pool, privacy, new DisabledTelegramMessenger(), () => workflow, { freePrivacy: true }), invitations }, token);
  const server = createAskHumanMcpServer(api, FREE_CONNECTION_INSTRUCTIONS, false);
  const client = new Client({ name: 'synthetic', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}
const ask = (client: Client, args: Record<string, unknown>) => client.callTool({ name: 'ask_expert', arguments: { investigationId, question, ...args } });
const errorOf = (result: unknown) => (JSON.parse(((result as { content: { text: string }[] }).content[0]!).text) as { error: { code: string; message: string } }).error;
const callCount = async () => (await pool.query<{ n: number }>('SELECT count(*)::int n FROM calls')).rows[0]!.n;

describe('M27.4.1 ask_expert without topic over a real database', () => {
  it('criterion 1: expertId of an accepted invitation, no topic, opens the consultation with the specialty of the specialist', async () => {
    await accept();
    const { client, close } = await connect();
    try {
      const result = await ask(client, { expertId, requestId: randomUUID() });
      expect(result.isError).not.toBe(true);
      const { callId } = result.structuredContent as { callId: string };
      expect((await pool.query<{ topic: string; expert_id: string }>('SELECT topic,expert_id FROM calls WHERE id=$1', [callId])).rows[0]).toEqual({ topic: 'Research', expert_id: expertId });
    } finally { await close(); }
  });

  it('without an accepted invitation the call is refused with a coded error, and nothing is created', async () => {
    const { client, close } = await connect();
    try {
      const result = await ask(client, { expertId, requestId: randomUUID() });
      expect(result.isError).toBe(true);
      expect(errorOf(result).code).not.toBe('MCP_OPERATION_FAILED');
      expect(await callCount()).toBe(0);
    } finally { await close(); }
  });

  it('criterion 2: a topic from an old client is ignored, even when it matches no specialty', async () => {
    await accept();
    const { client, close } = await connect();
    try {
      const result = await ask(client, { expertId, requestId: randomUUID(), topic: 'A specialty the specialist does not have' });
      expect(result.isError).not.toBe(true);
      const { callId } = result.structuredContent as { callId: string };
      expect((await pool.query<{ topic: string }>('SELECT topic FROM calls WHERE id=$1', [callId])).rows[0]!.topic).toBe('Research');
    } finally { await close(); }
  });

  it('criterion 3: the same requestId returns the same consultation with or without topic, and after the specialty changed', async () => {
    await accept();
    const { client, close } = await connect();
    try {
      const requestId = randomUUID();
      const first = await ask(client, { expertId, requestId });
      expect(first.isError).not.toBe(true);
      const { callId } = first.structuredContent as { callId: string };
      await pool.query("UPDATE experts SET specialty='Astronomy' WHERE id=$1", [expertId]);
      const again = await ask(client, { expertId, requestId });
      const withOldTopic = await ask(client, { expertId, requestId, topic: 'Research' });
      const withOtherTopic = await ask(client, { expertId, requestId, topic: 'Anything else' });
      for (const repeated of [again, withOldTopic, withOtherTopic]) {
        expect(repeated.isError).not.toBe(true);
        expect(repeated.structuredContent).toMatchObject({ callId });
      }
      expect(await callCount()).toBe(1);
      expect((await pool.query<{ topic: string }>('SELECT topic FROM calls WHERE id=$1', [callId])).rows[0]!.topic).toBe('Research');
    } finally { await close(); }
  });

  it('criterion 3: the same requestId with another question or another expertId is a conflict', async () => {
    await accept();
    const { client, close } = await connect();
    try {
      const requestId = randomUUID();
      expect((await ask(client, { expertId, requestId })).isError).not.toBe(true);
      const otherQuestion = await client.callTool({ name: 'ask_expert', arguments: { investigationId, expertId, requestId, question: 'A different question entirely?' } });
      expect(otherQuestion.isError).toBe(true);
      expect(errorOf(otherQuestion).code).toBe('IDEMPOTENCY_CONFLICT');
      const otherExpert = await ask(client, { expertId: randomUUID(), requestId });
      expect(otherExpert.isError).toBe(true);
      expect(errorOf(otherExpert).code).toBe('IDEMPOTENCY_CONFLICT');
      expect(await callCount()).toBe(1);
    } finally { await close(); }
  });

  it('criterion 4: a new consultation without expertId is EXPERT_REQUIRED and creates nothing', async () => {
    await accept();
    const { client, close } = await connect();
    try {
      const result = await ask(client, { requestId: randomUUID(), topic: 'Research' });
      expect(result.isError).toBe(true);
      expect(errorOf(result).code).toBe('EXPERT_REQUIRED');
      expect(await callCount()).toBe(0);
    } finally { await close(); }
  });
});
