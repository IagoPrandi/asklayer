import { createHash, randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { ChannelSendError, type ChannelSend } from '../src/channels/transport.js';
import { createFreeApiDomain } from '../src/runtime/free-api.js';
import { createFreeFunction } from '../src/runtime/free-function.js';
import { createMcpFetchHandler } from '../src/mcp/fetch.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { digest, PrivacyService } from '../src/interactions/privacy.js';
import { syntheticPrivacy } from './helpers/privacy.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test') ||
  (!['localhost', '127.0.0.1'].includes(new URL(url).hostname) &&
   new URL(url).hostname !== process.env.M2_NEON_TEST_HOST))
  throw new Error('Explicit isolated M2 TEST_DATABASE_URL ending in _test required');
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
const token = 'synthetic_m2_owner_token_01234567890123456789012';
const operatingClock = () => new Date('2026-11-12T15:00:00Z');
let owner: DatabasePool, apiPool: DatabasePool, workerPool: DatabasePool;
let investigationId: string, expertId: string;
let functionDatabaseUrl: string;
const sends: ChannelSend[] = [];
beforeAll(async () => {
  owner = createPool(url);
  await runMigrations(owner);
  await installFreeDatabaseRoles(owner);
  if (process.env.M2_API_TEST_DATABASE_URL) functionDatabaseUrl = process.env.M2_API_TEST_DATABASE_URL;
  else {
    await owner.query(`ALTER ROLE ${FREE_API_ROLE} LOGIN PASSWORD 'synthetic_m2_api_password'`);
    const connection = new URL(url);
    connection.username = FREE_API_ROLE; connection.password = 'synthetic_m2_api_password';
    functionDatabaseUrl = connection.toString();
  }
  // The API authenticates as the restricted role, including on local PostgreSQL.
  for (const connection of [process.env.M2_API_TEST_DATABASE_URL, process.env.M2_WORKER_TEST_DATABASE_URL]) {
    if (connection && (new URL(connection).hostname.replace('-pooler.', '.') !== new URL(url).hostname ||
      new URL(connection).pathname !== new URL(url).pathname)) throw new Error('M2 role database mismatch');
  }
  apiPool = new pg.Pool({ connectionString: functionDatabaseUrl });
  workerPool = new pg.Pool(process.env.M2_WORKER_TEST_DATABASE_URL ? { connectionString: process.env.M2_WORKER_TEST_DATABASE_URL }
    : { connectionString: url, options: `-c role=${FREE_WORKER_ROLE}` });
}, 60_000);
afterAll(async () => { await Promise.all([apiPool?.end(), workerPool?.end(), owner?.end()]); });
beforeEach(async () => {
  await owner.query('TRUNCATE experts, investigations, baileys_accounts, channel_inbox_events CASCADE');
  sends.length = 0;
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
  expertId = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
    VALUES('Synthetic M2 Specialist','Research',false,'whatsapp','Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`)).rows[0]!.id;
  const identity = (await owner.query<{ id: string }>(`INSERT INTO expert_channel_identities
    (expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp',$2,'15550000002@s.whatsapp.net',clock_timestamp(),$3) RETURNING id`,
  [expertId, account.namespace, WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
  const event = (await owner.query<{ id: string }>(`INSERT INTO channel_inbox_events
    (business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
    VALUES($1,'consent','text','consent','15550000002@s.whatsapp.net','processed',clock_timestamp()) RETURNING id`,
  [account.namespace])).rows[0]!.id;
  await owner.query(`INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy)
    VALUES($1,$2,'opt_in',$3)`, [identity, event, WHATSAPP_CONSENT_VERSION]);
  investigationId = (await owner.query<{ id: string }>(`INSERT INTO investigations
    (owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
    VALUES($1,$2,'synthetic','Compare approaches','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`,
  [digest(token), randomUUID()])).rows[0]!.id;
}, 60_000);
const invitation = () => ({ investigationId, expertId, requestId: randomUUID(), investigationVersion: 1, summary: 'Compare research methods',
  question: 'Which approach should we compare?' });
async function api() { return (await createFreeApiDomain(apiPool, account, syntheticPrivacy, operatingClock)).api(token); }
function worker(uncertain = false, privacy = syntheticPrivacy) {
  const invitations: WhatsAppInvitationService = new WhatsAppInvitationService(workerPool, privacy, () => ({ outbox, account }));
  const consultations: WhatsAppConsultationService = new WhatsAppConsultationService(workerPool, account, invitations, () => outbox, privacy);
  const outbox: ChannelOutbox = new ChannelOutbox(workerPool, {
    prepareMessageId: () => `AHB${randomUUID().replaceAll('-', '')}`,
    send: input => {
      sends.push(input);
      if (uncertain) return Promise.reject(new ChannelSendError('delivery_unknown'));
      return Promise.resolve({ state: 'accepted', externalMessageId: input.externalMessageId! });
    },
  }, privacy, (client, key, terms) => key.startsWith('whatsapp-invitation:')
    ? invitations.authorize(client, key, terms) : consultations.authorize(client, key, terms), account,
  (client, key) => consultations.claimed(client, key), (client, key) => consultations.lockOutput(client, key));
  return Object.assign(outbox, { consultations });
}
describe('M2 API / persistent worker boundary (synthetic transport and privacy)', () => {
  it('lists only free, consenting WhatsApp specialists on the pinned account in the free connection catalog', async () => {
    const bound = (await createFreeApiDomain(apiPool, account, PrivacyService.forFreeConnection(), operatingClock)).api(token);
    const initial = await bound.getConsultationContext({ subject: 'Research' });
    expect(initial.experts.map(expert => expert.id)).toContain(expertId);
    expect(initial.solCosts.description).toContain('no wallet');
    for (const change of [
      `UPDATE experts SET charges=true WHERE id=$1`,
      `UPDATE experts SET preferred_channel='telegram' WHERE id=$1`,
      `UPDATE expert_channel_identities SET active=false WHERE expert_id=$1`,
      `UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE expert_id=$1`,
      `UPDATE expert_channel_identities SET consent_version='outdated' WHERE expert_id=$1`,
    ]) {
      await owner.query(`UPDATE experts SET charges=false,preferred_channel='whatsapp' WHERE id=$1`, [expertId]);
      await owner.query(`UPDATE expert_channel_identities SET active=true,invitation_consent_at=clock_timestamp(),
        consent_version=$2,business_account_id=$3 WHERE expert_id=$1`, [expertId, WHATSAPP_CONSENT_VERSION, account.namespace]);
      await owner.query(change, [expertId]);
      expect((await bound.getConsultationContext({ subject: 'Research' })).experts.map(expert => expert.id)).not.toContain(expertId);
    }
    await owner.query("UPDATE experts SET self_paused_at=clock_timestamp(),charges=false,preferred_channel='whatsapp' WHERE id=$1", [expertId]);
    await owner.query("UPDATE expert_channel_identities SET active=true,invitation_consent_at=clock_timestamp(),consent_version=$2 WHERE expert_id=$1", [expertId, WHATSAPP_CONSENT_VERSION]);
    expect((await bound.getConsultationContext({ subject: 'Research' })).experts.map(expert => expert.id)).not.toContain(expertId);
    const otherAccountExpert = (await owner.query<{ expert_id: string }>(`WITH e AS (
      INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
      VALUES('Other account specialist','Research',false,'whatsapp','Synthetic education','other@example.test','+15550000011',clock_timestamp()) RETURNING id
    ) INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,
      invitation_consent_at,consent_version)
      SELECT id,'whatsapp','another-account','15550000003@s.whatsapp.net',clock_timestamp(),$1 FROM e
      RETURNING expert_id`, [WHATSAPP_CONSENT_VERSION])).rows[0]!.expert_id;
    expect((await bound.getConsultationContext({ subject: 'Research' })).experts.map(expert => expert.id)).not.toContain(otherAccountExpert);
  });

  it('paginates every relevant specialist while applying current disclosure and eligibility', async () => {
    const bound = (await createFreeApiDomain(apiPool, account, PrivacyService.forFreeConnection(), operatingClock)).api(token);
    // M25.2: a call without subject is no longer an error; it is the specialty directory, with no specialist searched.
    const directory = await bound.getConsultationContext();
    expect(directory.experts).toEqual([]);
    expect(directory.search?.status).toBe('directory');
    await owner.query("UPDATE experts SET specialty='Uniqueproofspecialty' WHERE id=$1", [expertId]);
    await owner.query("UPDATE expert_privacy_settings SET disclose_organization=true,public_organization='Synthetic Cooperative' WHERE expert_id=$1", [expertId]);
    const specialist = async () => (await bound.getConsultationContext({ subject:'Uniqueproofspecialty' })).experts.find(item => item.id === expertId);
    expect(await specialist()).toMatchObject({ organization:'Synthetic Cooperative' });
    await owner.query("UPDATE expert_privacy_settings SET disclose_organization=false WHERE expert_id=$1", [expertId]);
    expect(await specialist()).toBeDefined();
    expect(await specialist()).not.toHaveProperty('organization');
    await owner.query("UPDATE experts SET specialty='Research' WHERE id=$1", [expertId]);
    for (let i = 0; i < 7; i++) {
      const id = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
        VALUES($1,'Research',false,'whatsapp','Training','private@example.test','+15550000010',clock_timestamp()) RETURNING id`, [`Synthetic ${i}`])).rows[0]!.id;
      await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
        VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4)`, [id, account.namespace, `15550000${100+i}@s.whatsapp.net`, WHATSAPP_CONSENT_VERSION]);
    }
    const unrelated = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
      VALUES('Unrelated','Logistics',false,'whatsapp','Training','private@example.test','+15550000010',clock_timestamp()) RETURNING id`)).rows[0]!.id;
    await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,'15550000999@s.whatsapp.net',clock_timestamp(),$3)`, [unrelated, account.namespace, WHATSAPP_CONSENT_VERSION]);
    // M24.3: new specialists share the name by default (D-E24-1); this case checks the denial, so it is made explicit.
    await owner.query('UPDATE expert_privacy_settings SET disclose_name=false,disclose_email=false,disclose_linkedin=false');
    const result = await bound.getConsultationContext({ subject:'Research', language:'en' });
    expect(result.experts).toHaveLength(5);
    expect(result.pagination?.nextCursor).toBeTruthy();
    const next = await bound.getConsultationContext({ subject:'Research', language:'en', cursor:result.pagination!.nextCursor! });
    expect(next.pagination?.nextCursor).toBeNull();
    const all = [...result.experts, ...next.experts];
    expect(all).toHaveLength(8);
    expect(new Set(all.map(item => item.id)).size).toBe(8);
    expect(all.map(item => item.id)).not.toContain(unrelated);
    for (const item of all) { expect(item.identity).toBe('hidden'); expect(item).not.toHaveProperty('name'); expect(item).not.toHaveProperty('contact'); }
    const handle = createMcpFetchHandler({ api: () => bound, authorize: () => true, allowedOrigins: [], financialTools: false });
    const call = async (args: Record<string, unknown>) => {
      const response = await handle(new Request('https://fixture.invalid/mcp', {method:'POST',
        headers:{'content-type':'application/json',accept:'application/json, text/event-stream'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_consultation_context',arguments:args}})}));
      return (await response.json() as {result:{isError?:boolean; structuredContent?:{experts:{id:string}[]; pagination:{nextCursor:string|null}}; content:{text:string}[]}}).result;
    };
    const firstMcp = await call({subject:'Research', language:'en', limit:3});
    expect(firstMcp.isError).not.toBe(true);
    const secondMcp = await call({subject:'Research', language:'en', limit:3, cursor:firstMcp.structuredContent!.pagination.nextCursor});
    expect(secondMcp.structuredContent!.experts).toHaveLength(3);
    expect(new Set([...firstMcp.structuredContent!.experts, ...secondMcp.structuredContent!.experts].map(e => e.id)).size).toBe(6);
    const badMcp = await call({subject:'Logistics', language:'en', cursor:firstMcp.structuredContent!.pagination.nextCursor});
    expect(badMcp.isError).toBe(true);
    expect(badMcp.content[0]!.text).toContain('INVALID_DIRECTORY_CURSOR');
    const cursor = result.pagination!.nextCursor!;
    expect(() => bound.getConsultationContext({ subject:'Logistics', language:'en', cursor })).toThrow(/cursor/i);
    expect(() => bound.getConsultationContext({ subject:'Research', cursor:'bad' })).toThrow(/cursor/i);
    expect(() => bound.getConsultationContext({ subject:'Research', limit:26 })).toThrow(/limit/i);
    const target = next.experts[0]!.id;
    await owner.query("UPDATE expert_privacy_settings SET disclose_name=true WHERE expert_id=$1", [target]);
    expect((await bound.getConsultationContext({subject:'Research', language:'en', cursor})).experts.find(item => item.id === target)).toHaveProperty('name');
    // M24.3: the directory never carries contact, even with name, e-mail and LinkedIn all authorized and registered.
    await owner.query("UPDATE experts SET email='directory.leak@example.test',linkedin_url='https://www.linkedin.com/in/directory-leak' WHERE id=$1", [target]);
    await owner.query("UPDATE expert_privacy_settings SET disclose_email=true,disclose_linkedin=true WHERE expert_id=$1", [target]);
    const shownInDirectory = (await bound.getConsultationContext({subject:'Research', language:'en', cursor})).experts.find(item => item.id === target)!;
    expect(shownInDirectory).toHaveProperty('name'); expect(shownInDirectory).not.toHaveProperty('contact'); expect(shownInDirectory).not.toHaveProperty('contactDetails');
    expect(JSON.stringify(shownInDirectory)).not.toMatch(/directory\.leak|directory-leak/);
    const mcpDirectory = await call({subject:'Research', language:'en', cursor});
    expect(JSON.stringify(mcpDirectory)).not.toMatch(/directory\.leak|directory-leak|contactDetails/);
    await owner.query("UPDATE expert_privacy_settings SET disclose_email=false,disclose_linkedin=false WHERE expert_id=$1", [target]);
    await owner.query("UPDATE expert_privacy_settings SET disclose_name=false WHERE expert_id=$1", [target]);
    expect((await bound.getConsultationContext({subject:'Research', language:'en', cursor})).experts.find(item => item.id === target)).not.toHaveProperty('name');
    await owner.query("UPDATE expert_channel_identities SET active=false WHERE expert_id=$1", [target]);
    expect((await bound.getConsultationContext({subject:'Research', language:'en', cursor})).experts.map(item => item.id)).not.toContain(target);
    const decoded = JSON.parse(Buffer.from(cursor, 'base64url').toString()) as Record<string, unknown>;
    expect(Object.keys(decoded).sort()).toEqual(['f', 'i', 'v']);
    expect(JSON.stringify(decoded)).not.toContain('Synthetic');
    const anchor = result.experts.at(-1)!.id;
    await owner.query("UPDATE expert_channel_identities SET active=false WHERE expert_id=$1", [anchor]);
    await expect(bound.getConsultationContext({subject:'Research', language:'en', cursor})).rejects.toMatchObject({code:'INVALID_DIRECTORY_CURSOR'});
    expect((await bound.getConsultationContext({ subject:'Logistics', language:'en' })).experts.map(item => item.id)).toEqual([unrelated]);
    expect(() => bound.getConsultationContext({ subject:'research@example.test' })).toThrow(/email/i);
  });

  it('removes a specialist who becomes unavailable after a pending invitation', async () => {
    const bound = await api();
    expect((await bound.getConsultationContext({subject:'Research'})).experts.map(item => item.id)).toContain(expertId);
    await bound.interaction!('invite_expert', invitation());
    expect((await bound.getConsultationContext({subject:'Research'})).experts.map(item => item.id)).not.toContain(expertId);
  });

  it('prioritizes the requested language among equally relevant specialists', async () => {
    await owner.query("UPDATE experts SET interaction_language='pt-BR' WHERE id=$1", [expertId]);
    const other = (await owner.query<{id:string}>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at,interaction_language)
      VALUES('Synthetic English Specialist','Research',false,'whatsapp','Training','private@example.test','+15550000010',clock_timestamp(),'en') RETURNING id`)).rows[0]!.id;
    await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,'15550000998@s.whatsapp.net',clock_timestamp(),$3)`, [other,account.namespace,WHATSAPP_CONSENT_VERSION]);
    const bound=(await createFreeApiDomain(apiPool,account,PrivacyService.forFreeConnection(),operatingClock)).api(token);
    expect((await bound.getConsultationContext({subject:'Research',language:'en'})).experts.map(item=>item.id)).toEqual([other,expertId]);
    expect((await bound.getConsultationContext({subject:'Research',language:'pt-BR'})).experts.map(item=>item.id)).toEqual([expertId,other]);
    expect((await bound.getConsultationContext({subject:'Research',language:'English'})).experts.map(item=>item.id)).toEqual([other,expertId]);
    // M25.2: the empty list is explained (no_match) instead of standing alone.
    const unmatched = await bound.getConsultationContext({subject:'Unrelated',language:'en'});
    expect(unmatched.experts).toEqual([]);
    expect(unmatched.search?.status).toBe('no_match');
  });

  it('gates warm domain callers before SQL at closure and rejects late admissions', async () => {
    let time = new Date('2026-11-12T23:31:00Z');
    const domain = await createFreeApiDomain(apiPool, account, syntheticPrivacy, () => time);
    const bound = domain.api(token);
    const queries = vi.spyOn(apiPool, 'query');
    try {
      expect(() => bound.interaction!('invite_expert', invitation())).toThrow(/20:30/);
      time = new Date('2026-11-12T23:41:00Z');
      expect(() => bound.askExpert('Which method?', 'Research')).toThrow(/20:40/);
      expect(() => bound.sendFollowup(randomUUID(), 'Which method?')).toThrow(/20:40/);
      time = new Date('2026-11-13T00:00:00Z');
      expect(() => bound.getConsultationContext()).toThrow(/09:00 to 21:00/);
      expect(() => bound.interaction!('get_investigation', { investigationId })).toThrow(/09:00 to 21:00/);
      await expect(createFreeApiDomain(apiPool, account, syntheticPrivacy, () => time)).rejects.toThrow(/09:00 to 21:00/);
      expect(queries).not.toHaveBeenCalled();
    } finally { queries.mockRestore(); }
  });
  it('composes the Neon Function with a real restricted API connection and closes its pool', async () => {
    const handler = await createFreeFunction({ env: { FREE_API_DATABASE_URL: functionDatabaseUrl,
      PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
      WHATSAPP_ACCOUNT_NAMESPACE: account.namespace, WHATSAPP_ACCOUNT_JID: account.accountJid },
    privacy: syntheticPrivacy, now: operatingClock, authorize: () => true, ownerToken: () => token, allowedOrigins: [] });
    try {
      const response = await handler.fetch(new Request('https://fixture.invalid/mcp', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: {
          name: 'get_consultation_context', arguments: { subject: 'Research' },
        } }),
      }));
      expect(response.status).toBe(200);
      expect((await response.json() as { result: { isError?: boolean } }).result.isError).not.toBe(true);
      expect(sends).toHaveLength(0);
    } finally { await handler.close(); }
  });
  it('enqueues once under concurrent requests and a new API instance, then only the worker sends', async () => {
    const domain = await createFreeApiDomain(apiPool, account, syntheticPrivacy, operatingClock);
    expect('dispatchOne' in domain.queue).toBe(false);
    const input = invitation(), first = domain.api(token);
    await Promise.all([first.interaction!('invite_expert', input), first.interaction!('invite_expert', input)]);
    await (await api()).interaction!('invite_expert', input);
    expect((await owner.query('SELECT 1 FROM channel_outbox')).rowCount).toBe(1);
    expect(sends).toHaveLength(0);
    expect((await worker().dispatchNext())).toBe(true);
    expect(await worker().dispatchNext()).toBe(false);
    expect(sends).toHaveLength(1);
    expect(sends[0]!.destination.businessAccountId).toBe(account.namespace);
  });
  it('preserves call attribution, idempotency and deadlines across API instances', async () => {
    const input = invitation();
    await (await api()).interaction!('invite_expert', input);
    await worker().dispatchNext();
    // Explicit synthetic acceptance fixture; this is not a real WhatsApp ACCEPT receipt.
    await owner.query(`UPDATE whatsapp_invitations SET state='accepted',accepted_at=clock_timestamp(),
      accepted_event_id=(SELECT id FROM channel_inbox_events WHERE event_key='consent' LIMIT 1)`);
    const options = { investigationId, expertId, requestId: randomUUID() };
    const call = await (await api()).askExpert(input.question, 'Research', options);
    expect(call.deliveryStatus).toBe('pending');
    expect((await owner.query('SELECT 1 FROM consultation_response_windows')).rowCount).toBe(0);
    await worker().dispatchNext();
    const windows = (await owner.query('SELECT * FROM consultation_response_windows')).rows;
    expect(windows).toHaveLength(1);
    const repeated = await (await api()).askExpert(input.question, 'Research', options);
    expect(repeated.callId).toBe(call.callId);
    expect(repeated.deliveryStatus).toBe('pending');
    expect((await owner.query('SELECT * FROM consultation_response_windows')).rows).toEqual(windows);
    expect((await owner.query('SELECT 1 FROM calls')).rowCount).toBe(1);
    expect((await owner.query("SELECT 1 FROM messages WHERE author='user'")).rowCount).toBe(1);
    expect(sends).toHaveLength(2);
    await (await api()).stopResponses(call.callId);
    expect((await owner.query<{ status: string }>('SELECT status FROM calls')).rows[0]!.status).toBe('closed');
    expect((await owner.query('SELECT * FROM consultation_response_windows')).rows).toEqual(windows);
    expect((await owner.query('SELECT 1 FROM whatsapp_feedback_offers')).rowCount).toBe(0);
  });
  it('projects a restricted API closure into the restricted worker feedback outbox', async () => {
    const input = invitation();
    const privacy = PrivacyService.forFreeConnection();
    const requester = (await createFreeApiDomain(apiPool, account, privacy, operatingClock,
      { publicInvestigationFeedback: true })).api(token);
    await requester.interaction!('invite_expert', input);
    const dispatcher = worker(false, privacy);
    await dispatcher.dispatchNext();
    await owner.query(`UPDATE whatsapp_invitations SET state='accepted',accepted_at=clock_timestamp(),
      accepted_event_id=(SELECT id FROM channel_inbox_events WHERE event_key='consent')`);
    const call = await requester.askExpert(input.question, 'Research', { investigationId, expertId, requestId: randomUUID() });
    await dispatcher.dispatchNext();
    const answer = (await owner.query<{ id: string }>(`INSERT INTO messages(call_id,author,content,reply_to_message_id)
      SELECT id,'expert','Compare the sample groups.',original_message_id FROM calls WHERE id=$1 RETURNING id`, [call.callId])).rows[0]!;
    // PRD-27 §5.9 (D-E27-9): the agent's own stop needs its feedback of the released answer; nothing is closed without it.
    await expect(requester.stopResponses(call.callId)).rejects.toMatchObject({ code: 'FEEDBACK_PENDING' });
    expect((await owner.query('SELECT status FROM calls WHERE id=$1', [call.callId])).rows[0]).toEqual({ status: 'open' });
    expect((await owner.query('SELECT 1 FROM whatsapp_feedback_offers')).rowCount).toBe(0);
    await requester.interaction!('record_answer_feedback', { investigationId, requestId: randomUUID(),
      answerId: answer.id, answerVersion: 1, origin: 'agent',
      criteria: { relevance: 'met', completeness: 'partially_met', clarity: 'met', usefulness: 'not_assessed' },
      comment: 'Keep this internal.', specialistComment: 'Explain how you selected the sample groups.' });
    await requester.stopResponses(call.callId);
    expect((await owner.query('SELECT choice FROM whatsapp_feedback_offers WHERE call_id=$1', [call.callId])).rows[0])
      .toEqual({ choice: null });
    await expect(apiPool.query("UPDATE whatsapp_feedback_offers SET choice='accepted'")).rejects.toMatchObject({ code: '42501' });
    await expect(apiPool.query("INSERT INTO whatsapp_feedback_offers(call_id,choice) VALUES($1,'accepted')", [call.callId]))
      .rejects.toMatchObject({ code: '42501' });
    await dispatcher.consultations.flushNotices();
    await dispatcher.dispatchNext();
    // Synthetic choice for this restricted role verification. The inbound transport binds the choice in the product suite.
    await workerPool.query("UPDATE whatsapp_feedback_offers SET choice='accepted',decided_at=clock_timestamp() WHERE call_id=$1", [call.callId]);
    const restarted = worker(false, privacy);
    await restarted.consultations.flushNotices();
    await restarted.dispatchNext();
    expect(sends.at(-1)?.content).toContain('Explain how you selected the sample groups.');
    // PRD-27 §5.9 (D-E27-11): the message names the answer it is about.
    expect(sends.at(-1)?.content).toMatch(/^Feedback on your answer 1 of 1 \([A-Z][a-z]{2} \d{1,2} at \d{2}:\d{2}, São Paulo time\): «Compare the sample groups\.»/);
    expect(sends.at(-1)?.content).not.toContain('Keep this internal.');
    expect((await owner.query('SELECT attempt_count FROM feedback_deliveries')).rows).toEqual([{ attempt_count: 1 }]);
  });
  it('never retries an uncertain worker send, including recovery with another dispatcher', async () => {
    await (await api()).interaction!('invite_expert', invitation());
    await worker(true).dispatchNext();
    await worker().recoverInterrupted();
    expect(await worker().dispatchNext()).toBe(false);
    expect(sends).toHaveLength(1);
    expect((await owner.query<{ state: string }>('SELECT state FROM channel_outbox')).rows[0]!.state).toBe('delivery_unknown');
  });
  it('denies dispatch claims, DDL, identity rebinding and finance writes with the API role', async () => {
    await (await api()).interaction!('invite_expert', invitation());
    for (const sql of ["UPDATE channel_outbox SET state='sending'", 'UPDATE channel_outbox SET claim_token=gen_random_uuid()',
      'CREATE TABLE forbidden_m2(id int)', 'CREATE TEMP TABLE forbidden_temp(id int)', 'DELETE FROM baileys_accounts', 'DELETE FROM call_escrows'])
      await expect(apiPool.query(sql)).rejects.toMatchObject({ code: '42501' });
    await expect(apiPool.query('SET ROLE askhuman_interaction_worker')).rejects.toMatchObject({ code: '42501' });
    await expect(workerPool.query('CREATE TABLE forbidden_worker(id int)')).rejects.toMatchObject({ code: '42501' });
    await owner.query(`INSERT INTO whatsapp_control_notices(input_event_id,business_account_id,external_user_id,content,content_digest)
      SELECT id,business_account_id,external_user_id,'Synthetic draft notice','synthetic' FROM channel_inbox_events WHERE event_key='consent'`);
    await expect(apiPool.query("UPDATE whatsapp_control_notices SET state='sending'")).rejects.toMatchObject({ code: '42501' });
    await expect(apiPool.query("UPDATE whatsapp_control_notices SET content='Changed draft'")).rejects.toMatchObject({ code: '42501' });
    await apiPool.query("UPDATE whatsapp_control_notices SET state='cancelled',content=NULL");
    await expect(apiPool.query("UPDATE whatsapp_control_notices SET state='pending'")).rejects.toMatchObject({ code: '42501' });
    expect((await owner.query<{ state: string }>('SELECT state FROM channel_outbox')).rows[0]!.state).toBe('pending');
  });
  it('allows an owned cancellation without letting the API revive work', async () => {
    const result = await (await api()).interaction!('invite_expert', invitation());
    await (await api()).interaction!('cancel_expert_invitation', { investigationId, invitationId: result.invitationId });
    expect(await worker().dispatchNext()).toBe(false);
    await expect(apiPool.query("UPDATE channel_outbox SET state='pending'")).rejects.toMatchObject({ code: '42501' });
  });
  it('rolls back without review and refuses another owner or an unpinned account', async () => {
    const unavailable = await createFreeApiDomain(apiPool, account, undefined, operatingClock);
    await expect(unavailable.api(token).interaction!('invite_expert', invitation())).rejects.toBeDefined();
    await expect((await createFreeApiDomain(apiPool, account, syntheticPrivacy, operatingClock)).api('another_synthetic_owner_012345678901234567890123')
      .interaction!('invite_expert', invitation())).rejects.toMatchObject({ code: 'INVESTIGATION_NOT_FOUND' });
    await expect(createFreeApiDomain(apiPool, { ...account, accountJid: '15550000009@s.whatsapp.net' }, undefined, operatingClock))
      .rejects.toThrow('FREE_API_ACCOUNT_BINDING_REQUIRED');
    await expect((await api()).askExpert('Which approach?', 'Research', { investigationId, requestId: randomUUID() }))
      .rejects.toMatchObject({ code: 'EXPERT_SELECTION_REQUIRED' });
    expect((await owner.query('SELECT 1 FROM calls')).rowCount).toBe(0);
    expect((await owner.query('SELECT 1 FROM channel_outbox')).rowCount).toBe(0);
    expect((await owner.query('SELECT 1 FROM whatsapp_invitations')).rowCount).toBe(0);
  });
  it('runs real Fetch MCP initialization, discovery and a domain tool without starting a worker', async () => {
    const domain = await createFreeApiDomain(apiPool, account, syntheticPrivacy, operatingClock);
    const handle = createMcpFetchHandler({ api: () => domain.api(token),
      authorize: request => request.headers.get('authorization') === `Bearer ${token}`, allowedOrigins: ['https://fixture.invalid'] });
    const rpc = (body: unknown, headers: Record<string, string> = {}) => new Request('https://fixture.invalid/mcp', {
      method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
        authorization: `Bearer ${token}`, ...headers }, body: JSON.stringify(body),
    });
    const initialized = await handle(rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'm2-fixture', version: '1' },
    } }));
    expect(initialized.status).toBe(200);
    expect((await initialized.json() as { result: { serverInfo: { name: string } } }).result.serverInfo.name).toBe('askhuman');
    const listed = await handle(rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' }));
    expect((await listed.json() as { result: { tools: { name: string }[] } }).result.tools.map((tool: { name: string }) => tool.name)).toContain('invite_expert');
    const response = await handle(rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: {
      name: 'get_consultation_context', arguments: { subject: 'Research' },
    } }));
    const result = (await response.json() as { result: { isError?: boolean } }).result;
    expect(result.isError).not.toBe(true);
    expect(JSON.stringify(result)).toContain('paymentsEnabled');
    expect(sends).toHaveLength(0);
    expect((await handle(rpc({}, { authorization: '' }))).status).toBe(401);
    expect((await handle(rpc({}, { origin: 'https://untrusted.invalid' }))).status).toBe(403);
    expect((await handle(new Request('https://fixture.invalid/calls'))).status).toBe(404);
    expect((await handle(rpc({ oversized: 'x'.repeat(17000) }))).status).toBe(413);
  });
});

describe('M25.2 specialty directory, qualifying specialization and the no-match notice', () => {
  let sequence = 0;
  const directoryApi = async () => (await createFreeApiDomain(apiPool, account, PrivacyService.forFreeConnection(), operatingClock)).api(token);
  const addSpecialist = async (name: string, specialty: string, options: { charges?: boolean; paused?: boolean; namespace?: string } = {}) => {
    const id = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
      VALUES($1,$2,$3,'whatsapp','Synthetic education','synthetic.specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`,
    [name, specialty, options.charges ?? false])).rows[0]!.id;
    await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4)`,
    [id, options.namespace ?? account.namespace, `15551${String(++sequence).padStart(6, '0')}@s.whatsapp.net`, WHATSAPP_CONSENT_VERSION]);
    if (options.paused) await owner.query('UPDATE experts SET self_paused_at=clock_timestamp() WHERE id=$1', [id]);
    return id;
  };
  const thrownCode = (action: () => unknown) => {
    try { action(); } catch (error) { return (error as { code?: string }).code; }
    return undefined;
  };
  const ids = (context: { experts: { id: string }[] }) => context.experts.map(expert => expert.id);

  it('lists the specialties with counts and searches nobody when there is no subject and no specialization', async () => {
    const bound = await directoryApi();
    const iaOne = await addSpecialist('Synthetic IA One', 'IA');
    await addSpecialist('Synthetic IA Two', 'ia');
    await addSpecialist('Synthetic IA Three', 'IA');
    await addSpecialist('Synthetic Ethics One', 'Ética');
    await addSpecialist('Synthetic Ethics Two', 'Etica');
    await addSpecialist('Synthetic Logistics', 'Logistics');
    // None of these belongs in the directory: charging, paused, another account, and a specialty that carries a contact detail.
    await addSpecialist('Synthetic Charging', 'Excluded charging', { charges: true });
    await addSpecialist('Synthetic Paused', 'Excluded paused', { paused: true });
    await addSpecialist('Synthetic Foreign', 'Excluded foreign', { namespace: 'another-account' });
    await addSpecialist('Synthetic Contact', 'Excluded leak@example.test');
    await owner.query("UPDATE experts SET interaction_language='pt-BR' WHERE id=$1", [expertId]);
    await owner.query("UPDATE expert_privacy_settings SET disclose_name=true,disclose_location=true,disclose_organization=true,public_organization='Synthetic Cooperative'");
    const listed = (await bound.getConsultationContext({ subject: 'Research' })).experts.find(expert => expert.id === expertId)!;

    const result = await bound.getConsultationContext();
    expect(result.experts).toEqual([]);
    expect(result.pagination).toEqual({ limit: 5, nextCursor: null });
    expect(result.search?.status).toBe('directory');
    expect(result.search?.notice).toMatch(/specialty directory/);
    expect(result.search?.notice).toMatch(/no specialist was searched/);
    expect(result.search?.notice).toMatch(/call get_consultation_context again with a term from one of these specialties/);
    // Counts group the case and accent variants; the shown value is the accented spelling (then the smallest code); order is count, then alphabetical.
    expect(result.search?.availability).toEqual({ availableSpecialists: 7, moreSpecialties: false, specialties: [
      { specialty: 'IA', count: 3 }, { specialty: 'Ética', count: 2 }, { specialty: 'Logistics', count: 1 }, { specialty: 'Research', count: 1 }] });
    // Specialties and counts only: no alias, ID, name, organization, language or location, and nothing excluded.
    expect(Object.keys(result.search!.availability!).sort()).toEqual(['availableSpecialists', 'moreSpecialties', 'specialties']);
    for (const entry of result.search!.availability!.specialties) expect(Object.keys(entry).sort()).toEqual(['count', 'specialty']);
    const serialized = JSON.stringify(result.search);
    for (const forbidden of [listed.alias, listed.id, iaOne, 'Synthetic', 'Cooperative', 'pt-BR', 'Excluded', 'example.test']) expect(serialized).not.toContain(forbidden);
  });

  it('drops a specialist who becomes unavailable from the counts', async () => {
    await addSpecialist('Synthetic IA One', 'IA');
    const bound = await api();
    expect((await bound.getConsultationContext()).search?.availability).toEqual({ availableSpecialists: 2, moreSpecialties: false,
      specialties: [{ specialty: 'IA', count: 1 }, { specialty: 'Research', count: 1 }] });
    await bound.interaction!('invite_expert', invitation());
    expect((await bound.getConsultationContext()).search?.availability).toEqual({ availableSpecialists: 1, moreSpecialties: false,
      specialties: [{ specialty: 'IA', count: 1 }] });
  });

  it('shows at most 25 specialties and flags the cut', async () => {
    const bound = await directoryApi();
    for (let index = 0; index < 26; index++) await addSpecialist(`Synthetic Many ${index}`, `Specialty${String.fromCharCode(97 + index)}`);
    const availability = (await bound.getConsultationContext()).search!.availability!;
    expect(availability.availableSpecialists).toBe(27);
    expect(availability.specialties).toHaveLength(25);
    expect(availability.moreSpecialties).toBe(true);
    expect(availability.specialties.every(entry => entry.count === 1)).toBe(true);
  });

  it('requires a search term for practiceContext and language, and refuses a cursor without a search, before any query', async () => {
    const bound = await directoryApi();
    await addSpecialist('Synthetic Research Two', 'Research');
    await addSpecialist('Synthetic Research Three', 'Research');
    const first = await bound.getConsultationContext({ subject: 'Research', limit: 1 });
    const cursor = first.pagination!.nextCursor!;
    expect(cursor).toBeTruthy();
    // A search term lets practiceContext and language rank the results, as before.
    expect((await bound.getConsultationContext({ subject: 'Research', practiceContext: 'Clinic', language: 'en' })).search?.status).toBe('matched');
    const queries = vi.spyOn(apiPool, 'query');
    try {
      expect(thrownCode(() => bound.getConsultationContext({ practiceContext: 'Clinic' }))).toBe('SEARCH_TERM_REQUIRED');
      expect(thrownCode(() => bound.getConsultationContext({ language: 'en' }))).toBe('SEARCH_TERM_REQUIRED');
      expect(thrownCode(() => bound.getConsultationContext({ practiceContext: 'Clinic', language: 'en', limit: 2 }))).toBe('SEARCH_TERM_REQUIRED');
      expect(thrownCode(() => bound.getConsultationContext({ cursor }))).toBe('INVALID_DIRECTORY_CURSOR');
      expect(thrownCode(() => bound.getConsultationContext({ cursor: 'bad' }))).toBe('INVALID_DIRECTORY_CURSOR');
      // Even a well-formed cursor whose fingerprint is that of a call without search terms is refused, not silently ignored.
      const forged = Buffer.from(JSON.stringify({ v: 1, f: createHash('sha256').update(JSON.stringify([null, null, null, null, account.namespace])).digest('hex'), i: expertId })).toString('base64url');
      expect(thrownCode(() => bound.getConsultationContext({ cursor: forged }))).toBe('INVALID_DIRECTORY_CURSOR');
      expect(queries).not.toHaveBeenCalled();
    } finally { queries.mockRestore(); }
  });

  it('lets specialization alone find a specialist, and keeps language and practiceContext as ranking only', async () => {
    const bound = await directoryApi();
    const ia = await addSpecialist('Synthetic IA One', 'IA');
    // The reported case: the subject has no word in common with the specialty, the specialization does.
    const unrelated = await bound.getConsultationContext({ subject: 'Weather forecasts', specialization: 'IA' });
    expect(ids(unrelated)).toEqual([ia]);
    expect(unrelated.search).toEqual({ status: 'matched' });
    expect(ids(await bound.getConsultationContext({ specialization: 'IA' }))).toEqual([ia]);
    expect(ids(await bound.getConsultationContext({ subject: 'inteligência artificial', specialization: 'IA' }))).toEqual([ia]);
    // Control: without the specialization the same subject finds nobody, and ranking-only filters do not qualify.
    expect((await bound.getConsultationContext({ subject: 'Weather forecasts' })).search?.status).toBe('no_match');
    expect((await bound.getConsultationContext({ subject: 'Weather forecasts', language: 'en', practiceContext: 'Clinic' })).search?.status).toBe('no_match');
    // Qualifying is an OR: the specialization still adds its score to a specialist the subject also reaches.
    expect(ids(await bound.getConsultationContext({ subject: 'Research', specialization: 'IA' }))).toEqual([ia, expertId]);
  });

  it('explains an unmatched search with a notice and the availability, without claiming that nobody is available', async () => {
    const bound = await directoryApi();
    await addSpecialist('Synthetic IA One', 'IA');
    const result = await bound.getConsultationContext({ subject: 'Weather forecasts', language: 'en' });
    expect(result.experts).toEqual([]);
    expect(result.pagination).toEqual({ limit: 5, nextCursor: null });
    expect(result.search?.status).toBe('no_match');
    expect(result.search?.notice).toContain('No specialty matches the subject you provided.');
    expect(result.search?.notice).toContain('This does not mean there are no specialists');
    expect(result.search?.notice).toContain('short and the long form');
    expect(result.search?.notice).toContain('ask the user for the real topic');
    expect(result.search?.availability).toEqual({ availableSpecialists: 2, moreSpecialties: false,
      specialties: [{ specialty: 'IA', count: 1 }, { specialty: 'Research', count: 1 }] });
    expect(JSON.stringify(result.search)).not.toMatch(/Synthetic|alias/);
    const bySpecialization = await bound.getConsultationContext({ specialization: 'Zzzunmatched' });
    expect(bySpecialization.search?.status).toBe('no_match');
    expect(bySpecialization.search?.notice).toContain('No specialty matches the specialization you provided.');
  });

  it('answers a match without notice or availability, and a second search with a listed specialty finds the specialist', async () => {
    const bound = await directoryApi();
    await addSpecialist('Synthetic IA One', 'IA');
    await addSpecialist('Synthetic IA Two', 'ia');
    await addSpecialist('Synthetic Ethics One', 'Etica');
    await addSpecialist('Synthetic Ethics Two', 'Ética');
    const matched = await bound.getConsultationContext({ subject: 'Research' });
    expect(matched.search).toEqual({ status: 'matched' });
    expect(ids(matched)).toEqual([expertId]);
    const missed = await bound.getConsultationContext({ subject: 'Weather forecasts' });
    const listed = missed.search!.availability!.specialties;
    expect(listed.map(entry => entry.specialty)).toEqual(['Ética', 'IA', 'Research']);
    for (const { specialty, count } of listed) {
      const second = await bound.getConsultationContext({ subject: specialty, limit: 25 });
      expect(second.search).toEqual({ status: 'matched' });
      expect(second.experts).toHaveLength(count);
      expect(second.experts.every(expert => /^(IA|Etica|Ética|Research)$/i.test(expert.specialty))).toBe(true);
    }
  });

  it('gives a continuation page no notice, never reports no_match outside the first page and keeps cursor validation', async () => {
    const bound = await directoryApi();
    for (let index = 0; index < 4; index++) await addSpecialist(`Synthetic Research ${index}`, 'Research');
    const first = await bound.getConsultationContext({ subject: 'Research', limit: 2 });
    expect(first.search).toEqual({ status: 'matched' });
    const cursor = first.pagination!.nextCursor!;
    const second = await bound.getConsultationContext({ subject: 'Research', limit: 2, cursor });
    expect(second.search).toEqual({ status: 'matched' });
    const third = await bound.getConsultationContext({ subject: 'Research', limit: 2, cursor: second.pagination!.nextCursor! });
    expect(third.search).toEqual({ status: 'matched' });
    expect(third.pagination?.nextCursor).toBeNull();
    // The cursor still belongs to its search.
    expect(thrownCode(() => bound.getConsultationContext({ subject: 'Logistics', limit: 2, cursor }))).toBe('INVALID_DIRECTORY_CURSOR');
    // Specialists removed after the cursor was issued leave an exhausted page: not a match failure, so no notice.
    for (const id of [...ids(second), ...ids(third)]) await owner.query('UPDATE expert_channel_identities SET active=false WHERE expert_id=$1', [id]);
    const exhausted = await bound.getConsultationContext({ subject: 'Research', limit: 2, cursor });
    expect(exhausted.experts).toEqual([]);
    expect(exhausted.search).toBeUndefined();
  });
});
