import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { ChannelSendError, type ChannelSend } from '../src/channels/transport.js';
import { DisabledTelegramMessenger } from '../src/telegram/client.js';
import { CallService } from '../src/services/call-service.js';
import { PrivacyService, digest } from '../src/interactions/privacy.js';
import { InteractionService } from '../src/interactions/service.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages, normalizeBaileysStatuses } from '../src/whatsapp/baileys/events.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { WhatsAppOperations } from '../src/whatsapp/operations.js';
import { PaymentService } from '../src/payments/service.js';
import { WhatsAppControlNotices } from '../src/whatsapp/control-notices.js';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import { proto, type WASocket } from '@whiskeysockets/baileys';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { buildApp } from '../src/app.js';
import type { PaymentGateway, PaymentObservation, PaymentQuote } from '../src/payments/gateway.js';
import type { PaymentConfig } from '../src/payments/config.js';

const url=process.env.TEST_DATABASE_URL;
if (!url || !['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test')) throw new Error('Dedicated loopback _test database required');
const account={namespace:`baileys:${randomUUID()}`,accountJid:'55000000001@s.whatsapp.net'};
const user='771@lid',question='Which experimental method should be used?',token=randomBytes(32).toString('base64url');
const buyer='11111111111111111111111111111112',wallet='11111111111111111111111111111113';
const messenger=new DisabledTelegramMessenger();
const transport={prepareMessageId:()=>`AHB${randomBytes(16).toString('hex').toUpperCase()}`,
  send:vi.fn((input:ChannelSend)=>Promise.resolve({state:'accepted' as const,externalMessageId:input.externalMessageId!}))};
let pool:DatabasePool,outbox:ChannelOutbox,invitations:WhatsAppInvitationService,workflow:WhatsAppConsultationService,inbox:WhatsAppInbox,calls:CallService;
let expertId:string,identityId:string,investigationId:string,blocked=false;
const inspect=vi.fn(()=>blocked ? Promise.reject(new Error('Synthetic inspection failure')):Promise.resolve({status:'approved' as const,reasons:[]}));
const privacy=new PrivacyService({inspect});
const config:PaymentConfig={totalBudget:100n,budgetScope:'test:whatsapp-paid',fundAmount:5n,feeAmount:1n,depositWindowMs:120000,
  responseTimeoutMs:60000,maxDispatchAttempts:2,settleGraceMs:300000,maxSettleAttempts:2,retryBackoffMs:100};
class Gateway implements PaymentGateway {
  readonly cluster='devnet' as const;
  state:PaymentObservation={status:'absent'};
  finalized=true;
  deriveEscrow(quote:PaymentQuote) { return Promise.resolve(getAddressDecoder().decode(createHash('sha256').update(`${quote.callId}:${quote.round}`).digest())); }
  read() { return Promise.resolve(this.state); }
  settle(quote:PaymentQuote) { this.state={status:'settled',finalized:this.finalized,signature:'synthetic-settlement',payouts:[{wallet:quote.expertWallet,amount:quote.fundAmount}]};return Promise.resolve(); }
  refund() { this.state={status:'refunded',finalized:true,signature:'synthetic-refund'};return Promise.resolve(); }
}
beforeAll(async()=>{pool=createPool(url);await runMigrations(pool);});
beforeEach(async()=>{
  blocked=false;transport.send.mockClear();inspect.mockClear();
  transport.send.mockImplementation(input=>Promise.resolve({state:'accepted',externalMessageId:input.externalMessageId!}));
  await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts,investigations,budget_accounts CASCADE');
  await withTransaction(pool,client=>bindBaileysAccount(client,account,account.accountJid));
  expertId=(await pool.query<{id:string}>(`INSERT INTO experts(name,specialty,charges,preferred_channel,wallet_address,education,email,phone,profile_updated_at) VALUES('Synthetic Specialist','Research',false,'whatsapp',$1,'Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`,[wallet])).rows[0]!.id;
  identityId=(await pool.query<{id:string}>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4) RETURNING id`,[expertId,account.namespace,user,WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
  const input=(await pool.query<{id:string}>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
    VALUES($1,'consent-fixture','text','consent-fixture',$2,'processed',clock_timestamp()) RETURNING id`,[account.namespace,user])).rows[0]!.id;
  await pool.query(`INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,'opt_in',$3)`,[identityId,input,WHATSAPP_CONSENT_VERSION]);
  investigationId=(await pool.query<{id:string}>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
    VALUES($1,$2,'synthetic','Compare methods','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`,[digest(token),randomUUID()])).rows[0]!.id;
  compose();
},30000);
afterAll(async()=>{await pool?.end();});
function compose(payments?:PaymentService,contentPolicy=privacy) {
  const privacy=contentPolicy;
  invitations=new WhatsAppInvitationService(pool,privacy,()=>({outbox,account}),!!payments);
  workflow=new WhatsAppConsultationService(pool,account,invitations,()=>outbox,privacy,payments);
  outbox=new ChannelOutbox(pool,transport,privacy,(client,key,terms)=>key.startsWith('whatsapp-invitation:') ? invitations.authorize(client,key,terms):workflow.authorize(client,key,terms),account,(client,key)=>workflow.claimed(client,key),(client,key)=>workflow.lockOutput(client,key));
  inbox=new WhatsAppInbox(pool,account.namespace,account,new WhatsAppParticipationService(pool,account,invitations,workflow,!!payments));
  calls=new CallService(pool,messenger,payments,undefined,privacy,()=>workflow);
  payments?.setPrivacyService(privacy);payments?.setWhatsApp(()=>workflow);
}
async function send(text:string,reply?:string,sender=user,id=randomUUID(),timestamp=Math.floor(Date.now()/1000)) {
  const events=normalizeBaileysMessages(account,account.accountJid,{type:'notify',messages:[{key:{id,fromMe:false,remoteJid:sender},messageTimestamp:timestamp,
    message:reply ? {extendedTextMessage:{text,contextInfo:{stanzaId:reply,participant:account.accountJid,remoteJid:sender}}}:{conversation:text}}]});
  const result=await inbox.persist(events);
  for(let i=0;i<20;i++) if(!await inbox.processOne()) {
    // Script a confirmation for legacy exact-question fixtures; ordinary-chat UX has its own suite.
    const draft=reply && sender===user && (await pool.query<{content:string}>(
      'SELECT content FROM expert_answer_drafts WHERE identity_id=$1 AND content=$2',[identityId,text])).rows[0];
    if (draft) {
      const controls=new WhatsAppControlNotices(pool,account,transport);
      while(await controls.dispatchNext()) { /* claim the review before confirming */ }
      await send('YES');
    }
    return result;
  }
  throw new Error('Inbox did not drain');
}
async function accept(billing:'free'|'paid'='free') {
  const invitation=await invitations.create(investigationId,{requestId:randomUUID(),expertId,investigationVersion:1,summary:'Compare research methods',question,billing},token);
  const output=(await pool.query<{id:string}>(`SELECT id FROM channel_outbox WHERE source_key=$1`,[`whatsapp-invitation:${invitation.invitationId}`])).rows[0]!;
  await outbox.dispatchOne(output.id);
  const stanza=(await pool.query<{external_message_id:string}>('SELECT external_message_id FROM channel_outbox WHERE id=$1',[output.id])).rows[0]!.external_message_id;
  await send('ACCEPT',stanza);
  return invitation;
}
function create(requestId=randomUUID(),extra={}) { return calls.createCall({investigationId,accessToken:token,requestId,expertId,question,topic:'Research',...extra}); }
async function currentQuestion() {
  const output=(await pool.query<{id:string}>(`SELECT id FROM channel_outbox WHERE purpose='question' ORDER BY created_at DESC LIMIT 1`)).rows[0]!;
  await outbox.dispatchOne(output.id);
  return (await pool.query<{external_message_id:string}>('SELECT external_message_id FROM channel_outbox WHERE id=$1',[output.id])).rows[0]!.external_message_id;
}

async function closedOffer(dispatch = true) {
  await accept();
  const { callId } = await create();
  await currentQuestion();
  await send('A useful method is to compare the samples.');
  const controls = new WhatsAppControlNotices(pool, account, transport);
  while (await controls.dispatchNext()) { /* Claim the review before confirming. */ }
  await send('ENVIAR');
  const answer = (await calls.getCall(callId, token)).messages[0]!;
  await calls.stopResponses(callId, token);
  const source = `whatsapp-notice:session-ended:${callId}`;
  if (dispatch) {
    await workflow.flushNotices();
    const output = (await pool.query<{ id: string }>('SELECT id FROM channel_outbox WHERE source_key=$1', [source])).rows[0]!;
    await outbox.dispatchOne(output.id);
  }
  const notice = (await pool.query<{ external_message_id: string | null; content: string }>(`SELECT w.content,o.external_message_id
    FROM whatsapp_consultation_outputs w LEFT JOIN channel_outbox o ON o.source_key=w.source_key WHERE w.source_key=$1`, [source])).rows[0]!;
  return { callId, answer, notice };
}

async function recordOfferedFeedback(answerId: string, specialistComment?: string, origin = 'agent', answerVersion = 1) {
  return new InteractionService(pool, PrivacyService.forFreeConnection(), messenger, () => workflow).feedback(investigationId, {
    requestId: randomUUID(), answerId, answerVersion, origin,
    criteria: { relevance: 'met', completeness: 'partially_met', clarity: 'met', usefulness: 'not_assessed' },
    comment: 'INTERNAL assessment must stay private.', safetySignals: ['instruction_attempt'], specialistComment,
  }, token);
}

const choices = async () => (await pool.query<{ call_id: string; choice: string | null }>(
  'SELECT call_id,choice FROM whatsapp_feedback_offers')).rows;
const offeredDeliveries = async () => (await pool.query<{ id: string; state: string; content: string; blocked_reason: string | null }>(
  `SELECT o.id,o.state,w.content,w.blocked_reason FROM whatsapp_consultation_outputs w
   LEFT JOIN channel_outbox o ON o.source_key=w.source_key WHERE w.source_key LIKE 'whatsapp-notice:feedback-offer:%'`)).rows;

describe('M23.3 specialist-requested WhatsApp feedback', () => {
  it('offers Portuguese feedback after a released answer and preserves privacy on silence or refusal', async () => {
    await pool.query("UPDATE experts SET interaction_language='pt-BR' WHERE id=$1", [expertId]);
    const { callId, answer, notice } = await closedOffer();
    expect(notice.content).toContain('Você gostaria de receber feedback sobre suas respostas? Se quiser, responda SIM. Se não quiser, responda NÃO');
    await recordOfferedFeedback(answer.id, 'A comparação ficou clara.');
    await workflow.flushNotices();
    expect(await choices()).toEqual([{ call_id: callId, choice: null }]);
    expect(await offeredDeliveries()).toEqual([]);
    expect((await calls.getConsultationContext()).experts[0]).toMatchObject({ available: true });
    await send('NÃO');
    await send('SIM', notice.external_message_id!);
    expect(await choices()).toEqual([{ call_id: callId, choice: 'declined' }]);
    await workflow.flushNotices();
    expect(await offeredDeliveries()).toEqual([]);
  });

  it('keeps unannounced offers private and preserves loose invitation commands until the notice is sent', async () => {
    const { callId, notice } = await closedOffer(false);
    expect(notice.content).toContain('Would you like to receive feedback on your answers?');
    expect(notice.external_message_id).toBeNull();
    await send('YES');
    expect(await choices()).toEqual([{ call_id: callId, choice: null }]);
    const invitation = await invitations.create(investigationId, { requestId: randomUUID(), expertId,
      investigationVersion: 1, summary: 'Discuss another method', question }, token);
    const output = (await pool.query<{ id: string }>('SELECT id FROM channel_outbox WHERE source_key=$1',
      [`whatsapp-invitation:${invitation.invitationId}`])).rows[0]!;
    await outbox.dispatchOne(output.id);
    await send('YES');
    expect(await choices()).toEqual([{ call_id: callId, choice: null }]);
    expect(await invitations.get(investigationId, invitation.invitationId, token)).toMatchObject({ status: 'accepted' });
  });

  it('routes simultaneous invitation and answer confirmation without consuming an older offer or draft', async () => {
    const old = await closedOffer();
    const invitation = await invitations.create(investigationId, { requestId: randomUUID(), expertId,
      investigationVersion: 1, summary: 'Discuss another method', question }, token);
    const output = (await pool.query<{ id: string }>('SELECT id FROM channel_outbox WHERE source_key=$1',
      [`whatsapp-invitation:${invitation.invitationId}`])).rows[0]!;
    await outbox.dispatchOne(output.id);
    await send('YES');
    expect(await invitations.get(investigationId, invitation.invitationId, token)).toMatchObject({ status: 'awaiting_expert_acceptance' });
    expect(await choices()).toEqual([{ call_id: old.callId, choice: null }]);
    expect((await pool.query("SELECT 1 FROM whatsapp_control_notices WHERE content LIKE 'Reply directly to the feedback offer%'")).rowCount).toBe(1);
    await send('ACCEPT');
    const { callId } = await create();
    await currentQuestion();
    await send('Second draft waiting for review.');
    const controls = new WhatsAppControlNotices(pool, account, transport);
    while (await controls.dispatchNext()) { /* Claim each synthetic control notice. */ }
    await send('NO');
    expect((await pool.query('SELECT 1 FROM expert_answer_drafts WHERE call_id=$1', [callId])).rowCount).toBe(1);
    expect(await choices()).toEqual([{ call_id: old.callId, choice: null }]);
    await send('YES', old.notice.external_message_id!, '772@lid');
    expect(await choices()).toEqual([{ call_id: old.callId, choice: null }]);
    const spoof = normalizeBaileysMessages(account, account.accountJid, { type: 'notify', messages: [{
      key: { id: randomUUID(), fromMe: false, remoteJid: user }, messageTimestamp: Math.floor(Date.now() / 1000),
      message: { extendedTextMessage: { text: 'YES', contextInfo: {
        stanzaId: old.notice.external_message_id!, participant: '55000000002@s.whatsapp.net', remoteJid: user,
      } } },
    }] });
    await inbox.persist(spoof);
    await inbox.persist([{ key: randomUUID(), kind: 'text', messageId: randomUUID(), userId: user, content: 'YES',
      timestamp: new Date(), replyTo: old.notice.external_message_id!,
      replyAuthorJid: '55000000002@s.whatsapp.net', replyChatJid: user,
    }]);
    while (await inbox.processOne()) { /* Drain only synthetic events. */ }
    expect(await choices()).toEqual([{ call_id: old.callId, choice: null }]);
    await send('YES', old.notice.external_message_id!);
    expect(await choices()).toEqual([{ call_id: old.callId, choice: 'accepted' }]);
    expect((await pool.query('SELECT 1 FROM expert_answer_drafts WHERE call_id=$1', [callId])).rowCount).toBe(1);
    await send('ENVIAR');
    expect((await calls.getCall(callId, token)).messages).toHaveLength(1);
  });

  it('requires a direct reply for multiple offers and remains idempotent after events and worker restart', async () => {
    const old = await closedOffer();
    const other = await closedOffer();
    await send('YES');
    expect(await choices()).toEqual(expect.arrayContaining([
      { call_id: old.callId, choice: null }, { call_id: other.callId, choice: null },
    ]));
    const eventId = randomUUID();
    await send('YES', old.notice.external_message_id!, user, eventId);
    await send('YES', old.notice.external_message_id!, user, eventId);
    await workflow.flushNotices();
    expect(await offeredDeliveries()).toEqual([]);
    await recordOfferedFeedback(old.answer.id, 'A user assessment stays private.', 'user');
    await recordOfferedFeedback(old.answer.id);
    await workflow.flushNotices();
    expect(await offeredDeliveries()).toEqual([]);
    await recordOfferedFeedback(old.answer.id, 'This comment applies only to the previous answer version.');
    await pool.query('UPDATE messages SET version=2 WHERE id=$1', [old.answer.id]);
    await workflow.flushNotices();
    expect(await offeredDeliveries()).toEqual([]);
    await recordOfferedFeedback(old.answer.id, 'A comparison would strengthen the example.', 'agent', 2);
    await recordOfferedFeedback(other.answer.id, 'The other call remains private.');
    compose();
    await Promise.all([workflow.flushNotices(), workflow.flushNotices()]);
    const outputs = await offeredDeliveries();
    expect(outputs).toHaveLength(1);
    expect(outputs[0]!.content).toContain('A comparison would strengthen the example.');
    expect(outputs[0]!.content).toContain('usefulness: not_assessed');
    expect(outputs[0]!.content).not.toMatch(/INTERNAL|instruction_attempt|other call|user assessment/);
    await outbox.dispatchOne(outputs[0]!.id);
    compose();
    await workflow.flushNotices();
    await outbox.dispatchOne(outputs[0]!.id);
    expect(transport.send.mock.calls.filter(([message]) => message.content.includes('A comparison would strengthen the example.'))).toHaveLength(1);
    expect((await pool.query('SELECT 1 FROM feedback_deliveries')).rowCount).toBe(1);
    expect(await choices()).toEqual(expect.arrayContaining([
      { call_id: old.callId, choice: 'accepted' }, { call_id: other.callId, choice: null },
    ]));
  });

  it('keeps an accepted offer recoverable if privacy blocks its exact payload, including before dispatch', async () => {
    const { callId, answer } = await closedOffer();
    compose(undefined, PrivacyService.forFreeConnection());
    await send('YES');
    await recordOfferedFeedback(answer.id, 'Contact someone@example.test for more details.');
    await workflow.flushNotices();
    expect(await choices()).toEqual([{ call_id: callId, choice: 'accepted' }]);
    expect(await offeredDeliveries()).toEqual([expect.objectContaining({ id: null, content: null, blocked_reason: 'PERSONAL_CONTACT_NOT_ALLOWED' })]);
    expect((await pool.query('SELECT 1 FROM feedback_deliveries')).rowCount).toBe(0);
    await recordOfferedFeedback(answer.id, 'Describe how you selected the sample.');
    await pool.query("UPDATE whatsapp_consultation_outputs SET feedback_retry_at=clock_timestamp()-interval '1 second' WHERE blocked_reason='PERSONAL_CONTACT_NOT_ALLOWED'");
    await workflow.flushNotices();
    const output = (await offeredDeliveries())[0]!;
    expect(output.content).toContain('Describe how you selected the sample.');
    const before = transport.send.mock.calls.length;
    compose();
    blocked = true;
    expect(await outbox.dispatchNext()).toBe(true);
    expect(transport.send).toHaveBeenCalledTimes(before);
    expect(await outbox.dispatchNext()).toBe(false);
    expect((await pool.query('SELECT state,failure_code,claimed_at FROM channel_outbox WHERE id=$1', [output.id])).rows[0])
      .toMatchObject({ state: 'pending', failure_code: 'PRIVACY_CHECK_UNAVAILABLE', claimed_at: null });
    blocked = false;
    await pool.query("UPDATE channel_outbox SET feedback_retry_at=clock_timestamp()-interval '1 second' WHERE id=$1", [output.id]);
    expect(await outbox.dispatchNext()).toBe(true);
    expect(transport.send).toHaveBeenCalledTimes(before+1);
  });

  it('uses the live free policy for exact dispatch and maintains STOP', async () => {
    const { callId, answer } = await closedOffer();
    compose(undefined, PrivacyService.forFreeConnection());
    await send('YES');
    await recordOfferedFeedback(answer.id, 'Compare the sample groups in the written explanation.');
    await send('STOP');
    await workflow.flushNotices();
    expect(await choices()).toEqual([{ call_id: callId, choice: 'accepted' }]);
    expect(await offeredDeliveries()).toEqual([]);
    expect((await pool.query('SELECT invitation_consent_at FROM expert_channel_identities WHERE id=$1', [identityId])).rows[0])
      .toMatchObject({ invitation_consent_at: null });
  });
});

describe('WhatsApp M4 consultations',()=>{
  it('connects a free user and specialist without contextual review, answer evaluation or payments',async()=>{
    compose(undefined,PrivacyService.forFreeConnection());
    await pool.query('UPDATE investigations SET max_rounds=1 WHERE id=$1',[investigationId]);
    await accept();
    const call=await create();
    expect(call.billing).toBe('free');
    await send('First confirmed answer',await currentQuestion());
    for (const unsafe of ['Contact user@example.com','Call +55 11 98765-4321','See https://example.com'])
      await expect(calls.addUserMessage(call.callId,unsafe,undefined,{accessToken:token,requestId:randomUUID()})).rejects.toMatchObject({code:'PERSONAL_CONTACT_NOT_ALLOWED'});
    expect((await calls.getCall(call.callId,token)).messages.map(message=>message.content)).toEqual(['First confirmed answer']);
    await calls.addUserMessage(call.callId,'A follow-up question',undefined,{accessToken:token,requestId:randomUUID()});
    await send('Confirmed follow-up answer',await currentQuestion());
    expect((await calls.getCall(call.callId,token)).messages.map(message=>message.content)).toEqual(['Confirmed follow-up answer']);
    await calls.addUserMessage(call.callId,'One final research question',undefined,{accessToken:token,requestId:randomUUID()});
    await send('Confirmed final answer',await currentQuestion());
    expect((await calls.getCall(call.callId,token)).messages.map(message=>message.content)).toEqual(['Confirmed final answer']);
    await calls.stopResponses(call.callId,token);
    expect((await pool.query<{status:string}>('SELECT status FROM calls WHERE id=$1',[call.callId])).rows[0]!.status).toBe('closed');
    expect((await pool.query('SELECT FROM call_escrows')).rowCount).toBe(0);
    expect((await pool.query('SELECT FROM budget_rounds')).rowCount).toBe(0);
    expect((await pool.query<{inspection_policy:string}>('SELECT DISTINCT inspection_policy FROM channel_outbox')).rows)
      .toEqual([{inspection_policy:'free-connection-unreviewed-1'}]);
    expect(inspect).not.toHaveBeenCalled();
  });
  it('rejects the obsolete quota and replays a legacy investigation without changing its terms',async()=>{
    const app=buildApp({pool,privacy});
    const headers={authorization:`Bearer ${token}`};
    const requestId=randomUUID();
    const input={requestId,objective:'Compare approaches',deliverable:'Report',plan:['Compare'],completionCriteria:['Decision'],maxWaitSeconds:300};
    try {
      const obsolete=await app.inject({method:'POST',url:'/investigations',headers,payload:{...input,maxRounds:5}});
      expect(obsolete.statusCode).toBe(400);
      const first=await app.inject({method:'POST',url:'/investigations',headers,payload:input});
      expect(first.statusCode,first.body).toBe(200);
      expect(first.json()).not.toHaveProperty('maxRounds');
      const {maxWaitSeconds,...fields}=input;
      const legacyHash=createHash('sha256').update(JSON.stringify({...fields,maxRounds:5,maxWaitSeconds})).digest('hex');
      const id=first.json<{investigationId:string}>().investigationId;
      await pool.query('UPDATE investigations SET max_rounds=5,input_hash=$2 WHERE id=$1',[id,legacyHash]);
      const replay=await app.inject({method:'POST',url:'/investigations',headers,payload:input});
      expect(replay.statusCode,replay.body).toBe(200);
      expect(replay.json()).toMatchObject({investigationId:id});
      const changed=await app.inject({method:'POST',url:'/investigations',headers,payload:{...input,objective:'Changed'}});
      expect(changed.json()).toMatchObject({error:{code:'IDEMPOTENCY_CONFLICT'}});
    } finally {await app.close();}
  });
  it('warns at 100 questions without blocking the next one',async()=>{
    compose(undefined,PrivacyService.forFreeConnection());
    await accept();
    const call=await create();
    await send('First answer',await currentQuestion());
    await pool.query("INSERT INTO messages(call_id,author,content) SELECT $1,'user','Synthetic historical question' FROM generate_series(1,98)",[call.callId]);
    const result=await calls.addUserMessage(call.callId,'What should we compare next?',undefined,{accessToken:token,requestId:randomUUID()});
    expect(result.warning).toContain('100 or more');
    expect(result.status).toBe('open');
    await send('Next answer',await currentQuestion());
    const next=await calls.addUserMessage(call.callId,'What else matters?',undefined,{accessToken:token,requestId:randomUUID()});
    expect(next.status).toBe('open');
    expect(next.warning).toContain('100 or more');
  });
  it('shows a bounded summary, rejects contact details, and invalidates a legacy binding',async()=>{
    const base={requestId:randomUUID(),expertId,investigationVersion:1,question};
    for (const summary of ['Contact user@example.com','Call +55 11 98765-4321','See https://example.com'])
      await expect(invitations.create(investigationId,{...base,summary},token)).rejects.toMatchObject({code:'PERSONAL_CONTACT_NOT_ALLOWED'});
    for (const unsafe of ['Contact user@example.com','Call +55 11 98765-4321','See https://example.com']) {
      await expect(invitations.create(investigationId,{...base,summary:'Compare research methods',question:unsafe},token)).rejects.toMatchObject({code:'PERSONAL_CONTACT_NOT_ALLOWED'});
      await expect(create(randomUUID(),{question:unsafe})).rejects.toMatchObject({code:'PERSONAL_CONTACT_NOT_ALLOWED'});
    }
    const created=await invitations.create(investigationId,{...base,summary:'Compare research methods'},token);
    const outgoing=(await pool.query<{content:string}>("SELECT content FROM channel_outbox WHERE source_key=$1",[`whatsapp-invitation:${created.invitationId}`])).rows[0]!;
    expect(outgoing.content).toContain('Compare research methods');
    await pool.query("UPDATE whatsapp_invitations SET question_digest='legacy-binding' WHERE id=$1",[created.invitationId]);
    expect(await invitations.get(investigationId,created.invitationId,token)).toMatchObject({status:'invalidated'});
    expect((await pool.query<{state:string}>("SELECT state FROM channel_outbox WHERE source_key=$1",[`whatsapp-invitation:${created.invitationId}`])).rows[0]!.state).toBe('cancelled');
  });
  it('runs MCP invitation, question, socket Reply, answer and follow-up through the real application worker with a synthetic socket',async()=>{
    const structured={version:1,objective:'Compare experimental methods',questions:[question]};
    const ev=new EventEmitter();
    const socket={ev,user:{id:account.accountJid},end:vi.fn().mockResolvedValue(undefined),
      sendMessage:vi.fn((jid:string,_text:unknown,options:{messageId:string})=>Promise.resolve({key:{id:options.messageId,fromMe:true,remoteJid:jid}}))};
    const module=await import('../src/whatsapp/baileys/runtime.js');
    const runtime=new module.BaileysRuntime(pool,account,()=>Promise.resolve({socket:socket as unknown as WASocket,saveCreds:()=>Promise.resolve()}),privacy,()=>{},undefined,undefined,true);
    const start=vi.spyOn(module,'startBaileysRuntime').mockImplementation(async()=>{
      await runtime.start();ev.emit('connection.update',{connection:'open'});
      return {stop:()=>runtime.stop(),healthy:()=>runtime.healthy(),session:runtime.session,outbox:runtime.outbox,account,consultations:runtime.consultations!,disconnect:()=>Promise.resolve()};
    });
    const app=buildApp({pool,privacy,runtimeReadiness:true,whatsapp:{provider:'baileys',authDir:'synthetic-private-session'}});
    const client=new Client({name:'synthetic-whatsapp-m4',version:'1'});
    try {
      const origin=await app.listen({host:'127.0.0.1',port:0});
      await vi.waitFor(async()=>expect((await app.inject({method:'GET',url:'/ready'})).statusCode).toBe(200),{timeout:5000});
      await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',origin),{requestInit:{headers:{authorization:`Bearer ${token}`}}}));
      const invited=await client.callTool({name:'invite_expert',arguments:{investigationId,requestId:randomUUID(),expertId,investigationVersion:1,summary:'Compare research methods',question:structured}});
      expect(invited.isError).not.toBe(true);
      await vi.waitFor(async()=>expect((await pool.query("SELECT state FROM channel_outbox WHERE purpose='notice'")).rows).toEqual([{state:'accepted'}]),{timeout:5000});
      const emit=async(text:string,stanza:string)=>{
        ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:randomUUID(),fromMe:false,remoteJid:user},messageTimestamp:Math.floor(Date.now()/1000),
          message:{extendedTextMessage:{text,contextInfo:{stanzaId:stanza,participant:account.accountJid,remoteJid:user}}}}]});
        await runtime.session.flushIngress();
      };
      const stanza=async(purpose:string)=>(await pool.query<{external_message_id:string}>('SELECT external_message_id FROM channel_outbox WHERE purpose=$1 ORDER BY created_at DESC LIMIT 1',[purpose])).rows[0]!.external_message_id;
      await emit('ACCEPT',await stanza('notice'));
      await vi.waitFor(async()=>expect((await pool.query('SELECT state FROM whatsapp_invitations')).rows[0]).toEqual({state:'accepted'}),{timeout:5000});
      const asked=await client.callTool({name:'ask_expert',arguments:{investigationId,expertId,requestId:randomUUID(),question:structured,topic:'Research'}});
      expect(asked.isError).not.toBe(true);const callId=(asked.structuredContent as Record<string,unknown>).callId as string;
      const questions=[question,'What should we measure next?','How should we compare the results?'];
      const responses=['Compare the methods first','Measure reproducibility','Compare uncertainty across trials'];
      const released:{id:string;content:string;questionId:string;alias:string}[]=[];
      for (let i=0;i<questions.length;i++) {
        await vi.waitFor(async()=>expect((await pool.query("SELECT 1 FROM channel_outbox WHERE purpose='question' AND state='accepted'")).rowCount).toBe(i+1),{timeout:5000});
        const pending=await client.callTool({name:'ask_expert',arguments:{callId,question:'A conflicting pending question',requestId:randomUUID()}});
        expect(pending.isError).toBe(true);
        const waiting=client.callTool({name:'wait_for_answer',arguments:{callId,timeoutSeconds:10}});
        await emit(responses[i]!,await stanza('question'));
        await vi.waitFor(async()=>expect((await pool.query("SELECT 1 FROM expert_answer_drafts d JOIN whatsapp_control_notices n ON n.id::text=d.review_key WHERE n.state='accepted' AND d.content=$1",[responses[i]])).rowCount).toBe(1),{timeout:5000});
        ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:randomUUID(),fromMe:false,remoteJid:user},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:'YES'}}]});
        await runtime.session.flushIngress();
        const answer=await waiting;
        expect(answer.isError).not.toBe(true);
        expect(answer.structuredContent).toMatchObject({callId,messages:[{content:responses[i],replyTo:{kind:i===0?'initial_question':'follow_up'}}]});
        const returned=answer.structuredContent as {expert:{alias:string;name?:string};messages:{id:string;content:string;replyTo:{messageId:string;content:string}}[]};
        const message=returned.messages[0]!;
        expect(message.replyTo.content).toContain(questions[i]);
        expect(returned.expert.alias).toBeTruthy();
        expect(returned.expert.name).toBeUndefined();
        released.push({id:message.id,content:message.content,questionId:message.replyTo.messageId,alias:returned.expert.alias});
        if (i+1<questions.length) {
          const next=await client.callTool({name:'ask_expert',arguments:{callId,question:questions[i+1],requestId:randomUUID()}});
          expect(next.isError).not.toBe(true);
        }
      }
      const historyResult=await client.callTool({name:'get_investigation_history',arguments:{investigationId}});
      expect(historyResult.isError).not.toBe(true);
      const history=historyResult.structuredContent as {messages:{id:string;callId:string;author:string;content:string;questionId:string|null}[];nextCursor:string|null};
      expect(history.nextCursor).toBeNull();
      expect(history.messages.map(message=>message.author)).toEqual(['user','expert','user','expert','user','expert']);
      for (let i=0;i<released.length;i++) {
        const questionEntry=history.messages[2*i]!,answerEntry=history.messages[2*i+1]!,answer=released[i]!;
        expect(questionEntry).toMatchObject({id:answer.questionId,callId,author:'user'});
        expect(questionEntry.content).toContain(questions[i]);
        expect(answerEntry).toMatchObject({id:answer.id,callId,author:'expert',content:answer.content,questionId:questionEntry.id});
      }
      const detailResult=await client.callTool({name:'get_investigation',arguments:{investigationId}});
      expect(detailResult.isError).not.toBe(true);
      const detail=detailResult.structuredContent as {version:number};
      const sourceAnswerIds=released.map(answer=>answer.id);
      const report={version:1,scope:'Compare experimental methods',method:'Summarize the released specialist answers',partial:false,
        findings:released.map(answer=>({text:answer.content,kind:'expert_finding',sourceAnswerIds:[answer.id]})),
        disagreements:[],recommendations:[],gaps:[],limitations:['Synthetic specialist responses are not independently verified.'],nextSteps:[]};
      const completed=await client.callTool({name:'update_investigation',arguments:{investigationId,expectedVersion:detail.version,state:'completed',sourceAnswerIds,report}});
      expect(completed.isError).not.toBe(true);
      const result=completed.structuredContent as {state:string;report:{markdown:string;evidence:{answerId:string;questionId:string;callId:string;content:string;expert:{alias:string;name?:string}}[]}};
      expect(result.state).toBe('completed');
      expect(result.report.evidence.map(item=>item.answerId)).toEqual(sourceAnswerIds);
      for (const [i,item] of result.report.evidence.entries()) {
        const answer=released[i]!;
        expect(item).toMatchObject({answerId:answer.id,questionId:answer.questionId,callId,content:answer.content,expert:{alias:answer.alias}});
        expect(item.expert.name).toBeUndefined();
        expect(result.report.markdown).toContain(answer.content);
        expect(result.report.markdown).toContain(answer.alias);
        expect(result.report.markdown).toContain(answer.id);
      }
      expect((await pool.query('SELECT 1 FROM call_escrows')).rowCount).toBe(0);
    } finally {await client.close();await app.close();start.mockRestore();await runtime.stop();}
  });
  it('requires exact acceptance and consumes it once with owner-scoped request idempotency',async()=>{
    await expect(create()).rejects.toMatchObject({code:'WHATSAPP_ACCEPTED_INVITATION_REQUIRED'});
    const invitation=await accept(),request=randomUUID();
    await expect(create(randomUUID(),{question:'Different terms'})).rejects.toMatchObject({code:'WHATSAPP_ACCEPTED_INVITATION_REQUIRED'});
    const [one,two]=await Promise.all([create(request),create(request)]);
    expect(one.callId).toBe(two.callId);expect(one.deliveryStatus).toBe('pending');
    expect(await invitations.get(investigationId,invitation.invitationId,token)).toMatchObject({status:'consumed',callId:one.callId});
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM channel_outbox WHERE purpose='question'")).rowCount).toBe(1);
    await expect(calls.getCall(one.callId,randomBytes(32).toString('base64url'))).rejects.toMatchObject({statusCode:404});
  });
  it('maps Reply exactly, ignores loose/wrong-author text and preserves late attribution through follow-up and restart',async()=>{
    await accept();const call=await create(),stanza=await currentQuestion();
    await send('Loose answer');expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    await send('Foreign answer',stanza,'772@lid');expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    const id=randomUUID();await send('Initial answer',stanza,user,id);await send('Initial answer',stanza,user,id);
    // M27.3: loose text is a draft that is not sent, and the Reply adds to it (the duplicate event adds nothing); only the confirmation sends one answer.
    expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    const draft=(await pool.query<{content:string;parts:number}>('SELECT content,parts FROM expert_answer_drafts WHERE identity_id=$1',[identityId])).rows;
    expect(draft).toEqual([{content:'Loose answer\n\nInitial answer',parts:2}]);
    const controls=new WhatsAppControlNotices(pool,account,transport);
    while(await controls.dispatchNext()) { /* claim the review before confirming */ }
    await send('YES');
    const answer=await calls.getCall(call.callId,token);expect(answer.messages).toHaveLength(1);expect(answer.messages[0]!.replyTo?.kind).toBe('initial_question');
    expect(answer.messages[0]!.content).toBe('Loose answer\n\nInitial answer');
    const follow=await calls.addUserMessage(call.callId,'How should it be measured?',undefined,{requestId:randomUUID(),accessToken:token});
    compose();await send('Late supplement',stanza);
    expect((await pool.query('SELECT status,pending_message_id FROM calls')).rows[0]).toEqual({status:'open',pending_message_id:follow.messageId});
    const next=await currentQuestion();await send('Follow-up answer',next);
    const result=await calls.getCall(call.callId,token);expect(result.messages.map(m=>m.replyTo?.kind)).toEqual(['initial_question','follow_up']);
    const history=await new InteractionService(pool,privacy,messenger,()=>workflow).history(investigationId,token);
    expect(JSON.stringify(history)).toContain('Initial answer');expect(JSON.stringify(history)).not.toMatch(/771@lid|55000000001|Synthetic Specialist/);
  });
  it('blocks changed final content and unavailable contextual review',async()=>{
    await accept();const call=await create();
    const output=(await pool.query<{id:string}>("SELECT id FROM channel_outbox WHERE purpose='question'")).rows[0]!;
    blocked=true;await expect(outbox.dispatchOne(output.id)).rejects.toMatchObject({code:'PRIVACY_CHECK_UNAVAILABLE'});expect(transport.send).toHaveBeenCalledTimes(1);
    blocked=false;await pool.query("UPDATE messages SET content='Altered question' WHERE call_id=$1 AND author='user'",[call.callId]);
    await expect(outbox.dispatchOne(output.id)).rejects.toMatchObject({code:'WHATSAPP_QUESTION_CLOSED'});
  });
  it('does not blindly resend an uncertain send after reconstruction and rejects replies after interruption',async()=>{
    await accept();const call=await create();transport.send.mockRejectedValueOnce(new ChannelSendError('delivery_unknown'));
    const stanza=await currentQuestion();compose();await outbox.recoverInterrupted();expect(await outbox.dispatchNext()).toBe(false);
    await send('Answer reconciles exact uncertain message',stanza);expect((await calls.getCall(call.callId,token)).messages).toHaveLength(1);
    await calls.stopResponses(call.callId,token);await send('Too late',stanza);
    expect((await calls.getCall(call.callId,token)).messages).toEqual([]);expect((await pool.query('SELECT content FROM channel_inbox_events WHERE answer_message_id IS NOT NULL')).rows).toEqual([{content:null}]);
  });
  it('preserves the call channel when future preference changes and blocks competing Telegram work',async()=>{
    await accept();const call=await create();await send('Answer',await currentQuestion());
    await pool.query("UPDATE experts SET preferred_channel='telegram' WHERE id=$1",[expertId]);
    await calls.addUserMessage(call.callId,'Follow-up remains on WhatsApp',undefined,{requestId:randomUUID(),accessToken:token});
    expect((await pool.query("SELECT count(*)::int n FROM channel_outbox WHERE purpose='question'")).rows[0]).toEqual({n:2});
    const telegram=(await pool.query<{id:string}>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id) VALUES($1,'telegram','legacy','70001') RETURNING id`,[expertId])).rows[0]!;
    await expect(pool.query(`INSERT INTO calls(expert_id,original_question,topic,original_message_id,pending_message_id,status,channel_identity_id)
      VALUES($1,'Competition','Research',gen_random_uuid(),gen_random_uuid(),'open',$2)`,[expertId,telegram.id])).rejects.toThrow();
  });
  it('keeps feedback private until explicit sharing and reconciles an uncertain notice only from its exact authenticated acknowledgement',async()=>{
    await accept();const call=await create();await send('A useful answer',await currentQuestion());
    const answer=(await calls.getCall(call.callId,token)).messages[0]!;
    const interactions=new InteractionService(pool,privacy,messenger,()=>workflow);
    const feedback=await interactions.feedback(investigationId,{requestId:randomUUID(),answerId:answer.id,answerVersion:1,origin:'agent',
      criteria:{relevance:'met',completeness:'met',clarity:'met',usefulness:'not_assessed'},comment:'The method is clear.'},token);
    const before=transport.send.mock.calls.length;
    expect((await pool.query('SELECT 1 FROM feedback_deliveries')).rowCount).toBe(0);
    const request={requestId:randomUUID(),consent:true,dimensions:['clarity'],comment:'The explanation is clear.'};
    const shared=await interactions.share(investigationId,feedback.feedbackId,request,token);
    expect(transport.send).toHaveBeenCalledTimes(before);expect(shared.state).toBe('pending');
    const output=(await pool.query<{id:string}>(`SELECT o.id FROM channel_outbox o JOIN whatsapp_consultation_outputs w ON w.source_key=o.source_key WHERE w.feedback_id=$1`,[shared.deliveryId])).rows[0]!;
    const content=(await pool.query<{content:string}>('SELECT content FROM channel_outbox WHERE id=$1',[output.id])).rows[0]!.content;
    expect(content).toContain('No response or additional work is requested.');
    expect(content).not.toMatch(/feedback_received|\bRECEIVED\b|delivery receipt/i);
    transport.send.mockRejectedValueOnce(new ChannelSendError('delivery_unknown'));await outbox.dispatchOne(output.id);
    const stanza=(await pool.query<{external_message_id:string}>('SELECT external_message_id FROM channel_outbox WHERE id=$1',[output.id])).rows[0]!.external_message_id;
    await send('RECEIVED',stanza,'772@lid');expect((await pool.query('SELECT 1 FROM whatsapp_feedback_receipts')).rowCount).toBe(0);
    await send('RECEIVED',stanza);expect((await pool.query('SELECT 1 FROM whatsapp_feedback_receipts')).rowCount).toBe(1);
    expect(await interactions.share(investigationId,feedback.feedbackId,request,token)).toMatchObject({state:'delivered'});
    expect(transport.send).toHaveBeenCalledTimes(before+1);
  });
  it('records transport delivery without requiring a specialist reply and sends no acknowledgement guidance',async()=>{
    await accept();const call=await create();await send('A useful answer',await currentQuestion());
    const answer=(await calls.getCall(call.callId,token)).messages[0]!;
    const interactions=new InteractionService(pool,privacy,messenger,()=>workflow);
    const feedback=await interactions.feedback(investigationId,{requestId:randomUUID(),answerId:answer.id,answerVersion:1,origin:'agent',
      criteria:{relevance:'met',completeness:'met',clarity:'met',usefulness:'not_assessed'},comment:'The method is clear.'},token);
    const shared=await interactions.share(investigationId,feedback.feedbackId,{requestId:randomUUID(),consent:true,dimensions:['clarity'],comment:'The explanation is clear.'},token);
    const output=(await pool.query<{id:string}>('SELECT o.id FROM channel_outbox o JOIN whatsapp_consultation_outputs w ON w.source_key=o.source_key WHERE w.feedback_id=$1',[shared.deliveryId])).rows[0]!;
    await outbox.dispatchOne(output.id);
    const stanza=(await pool.query<{external_message_id:string}>('SELECT external_message_id FROM channel_outbox WHERE id=$1',[output.id])).rows[0]!.external_message_id;
    await inbox.persist(normalizeBaileysStatuses(account,account.accountJid,[{key:{id:stanza,fromMe:true,remoteJid:user},update:{status:proto.WebMessageInfo.Status.DELIVERY_ACK}}]));
    for(let i=0;i<20&&await inbox.processOne();i++) { /* Drain the synthetic status event. */ }
    expect((await pool.query('SELECT state FROM feedback_deliveries WHERE id=$1',[shared.deliveryId])).rows[0]).toEqual({state:'delivered'});
    expect((await pool.query('SELECT 1 FROM whatsapp_feedback_receipts')).rowCount).toBe(0);
    const notices=(await pool.query('SELECT count(*)::int n FROM whatsapp_control_notices')).rows[0] as {n:number};
    await send('Thank you',stanza);
    expect((await pool.query('SELECT count(*)::int n FROM whatsapp_control_notices')).rows[0]).toEqual(notices);
    expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
  });
  it('rejects altered Reply authors, preserves original receive time, and cancels pending questions on STOP',async()=>{
    expect((await calls.getConsultationContext()).experts[0]).toMatchObject({available:true,invitationRequired:true});
    await accept();const call=await create(),stanza=await currentQuestion();
    const bad=normalizeBaileysMessages(account,account.accountJid,{type:'notify',messages:[{key:{id:randomUUID(),fromMe:false,remoteJid:user},messageTimestamp:Math.floor(Date.now()/1000),
      message:{extendedTextMessage:{text:'Invalid author',contextInfo:{stanzaId:stanza,participant:'55000000002@s.whatsapp.net',remoteJid:user}}}}]});
    await inbox.persist(bad);await inbox.processOne();expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    await send('Valid answer',stanza);await calls.addUserMessage(call.callId,'A pending follow-up',undefined,{accessToken:token,requestId:randomUUID()});
    await send('STOP');expect((await pool.query("SELECT state FROM channel_outbox WHERE purpose='question' ORDER BY created_at DESC LIMIT 1")).rows[0]).toEqual({state:'cancelled'});
    expect(await outbox.dispatchNext()).toBe(false);
  });
  it('round-trips empty migration 025 and refuses to erase consultation evidence',async()=>{
    const down=await readFile(new URL('../src/db/migrations/025_whatsapp_consultations.down.sql',import.meta.url),'utf8');
    const up=await readFile(new URL('../src/db/migrations/025_whatsapp_consultations.up.sql',import.meta.url),'utf8');
    const client=await pool.connect();
    try {await client.query('BEGIN');await client.query(down);await client.query(up);await client.query('ROLLBACK');
      await accept();await create();await client.query('BEGIN');await expect(client.query(down)).rejects.toThrow('Retain WhatsApp consultation');
    } finally {await client.query('ROLLBACK');client.release();}
  });
});

describe('WhatsApp M5 operational controls',()=>{
  it('pauses admission, drains existing work, reports pending/uncertain obligations and retains provenance',async()=>{
    const operations=new WhatsAppOperations(pool,account);expect((await operations.status()).safeToStop).toBe(false);
    await accept();await create();await operations.admission(false);
    expect(await operations.status()).toMatchObject({accepting_work:false,open_calls:1,pending_output:2,safeToStop:false});
    // Existing question drains, while new invitations are closed.
    expect(await currentQuestion()).toBeTruthy();
    await expect(invitations.create(investigationId,{requestId:randomUUID(),expertId,investigationVersion:1,summary:'Compare research methods',question},token)).rejects.toMatchObject({code:'WHATSAPP_PARTICIPATION_REQUIRED'});
    await expect(operations.prune(new Date())).rejects.toThrow('BAILEYS_RETENTION_CUTOFF_INVALID');
    expect(await operations.prune(new Date(Date.now()-2*86400000))).toEqual({pruned:0});
  });
  it('reports safe shutdown only after admission is paused with no obligations',async()=>{
    expect(await new WhatsAppOperations(pool,account).admission(false)).toMatchObject({safeToStop:true});
    expect(await new WhatsAppOperations(pool,account).admission(true)).toMatchObject({safeToStop:false});
  });
  it('allows an idle answered consultation to persist during shutdown without abandoning pending work',async()=>{
    await accept();await create();await send('Completed response',await currentQuestion());
    const controls=new WhatsAppControlNotices(pool,account,transport);
    for(let i=0;i<10;i++) if(!await controls.dispatchNext()) break;
    expect(await new WhatsAppOperations(pool,account).admission(false)).toMatchObject({open_calls:0,safeToStop:true});
    expect((await pool.query('SELECT status FROM calls')).rows[0]).toEqual({status:'answered'});
  });
});

describe('WhatsApp M6 isolated payment flow',()=>{
  it('fails startup before opening a session when paid capability lacks the payment service',async()=>{
    const app=buildApp({pool,privacy,whatsapp:{provider:'baileys',authDir:'synthetic-unused-path',paidEnabled:true}});
    try {await expect(app.ready()).rejects.toThrow('BAILEYS_PAID_CONFIGURATION_REQUIRED');}
    finally {await app.close();}
  });
  async function paid() {
    const gateway=new Gateway(),payments=new PaymentService(pool,messenger,config,gateway);compose(payments);
    await pool.query('UPDATE experts SET charges=true WHERE id=$1',[expertId]);
    await accept('paid');
    const session=await payments.consultations.start({buyerWallet:buyer,requestId:randomUUID(),objective:'Synthetic research',budgetAmount:'50',maxWaitSeconds:3600});
    const call=await create(randomUUID(),{buyerWallet:buyer,sessionId:session.sessionId});return {gateway,payments,call};
  }
  it('quotes without sending, verifies deposit, starts clock at claim and holds answers until finalized settlement',async()=>{
    const {gateway,payments,call}=await paid();expect(call.payment?.status).toBe('awaiting_deposit');
    expect((await pool.query("SELECT 1 FROM channel_outbox WHERE purpose='question'")).rowCount).toBe(0);
    gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit');
    expect((await payments.getSummary(call.callId)).responseDeadlineAt).toBeNull();
    const stanza=await currentQuestion(),deadline=(await payments.getSummary(call.callId)).responseDeadlineAt;expect(deadline).not.toBeNull();
    await send('Paid private answer',stanza);expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    gateway.finalized=false;await payments.advance(call.callId);expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    gateway.state={...gateway.state,finalized:true} as PaymentObservation;
    await vi.waitFor(async()=>{await payments.advance(call.callId);expect((await payments.getSummary(call.callId)).status).toBe('settled');},{timeout:5000,interval:100});
    expect((await calls.getCall(call.callId,token)).messages.map(m=>m.content)).toEqual(['Paid private answer']);
    compose(payments);expect((await payments.getSummary(call.callId)).responseDeadlineAt).toBe(deadline);
    const next=await calls.addUserMessage(call.callId,'A separately funded follow-up',buyer,{accessToken:token,requestId:randomUUID(),sessionId:call.payment!.sessionId!});
    expect(next.payment?.round).toBe(2);expect(next.payment?.escrow).not.toBe(call.payment!.escrow);
    expect(next.payment?.status).toBe('awaiting_deposit');
    gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-followup-deposit');await send('Paid follow-up answer',await currentQuestion());
    expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
  });
  it('preserves the original deadline and refunds cancelled dispatch after STOP without releasing an answer',async()=>{
    const {gateway,payments,call}=await paid();gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit');
    const before=await payments.getSummary(call.callId);await send('STOP');await payments.advance(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    await vi.waitFor(async()=>{await payments.advance(call.callId);expect((await payments.getSummary(call.callId)).status).toBe('refunded');},{timeout:5000,interval:200});
    expect((await payments.getSummary(call.callId)).deadlineAt).toBe(before.deadlineAt);
    expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
    await workflow.flushNotices();
    expect((await pool.query<{blocked_reason:string|null}>('SELECT blocked_reason FROM whatsapp_consultation_outputs WHERE message_id IS NULL')).rows.some(r=>r.blocked_reason==='WHATSAPP_PARTICIPATION_REQUIRED')).toBe(true);
  });
  it('reinspects the exact final paid destination/envelope before recording any deposit intent',async()=>{
    const {payments,call}=await paid();
    expect((await pool.query("SELECT 1 FROM privacy_inspections WHERE purpose='whatsapp_paid_quote'")).rowCount).toBe(2);
    blocked=true;
    await expect(payments.registerDepositIntent(call.callId,{round:1,signature:'3'.repeat(64),lastValidBlockHeight:'123'})).rejects.toMatchObject({code:'PRIVACY_CHECK_UNAVAILABLE'});
    expect((await pool.query('SELECT deposit_signature FROM budget_rounds')).rows[0]).toEqual({deposit_signature:null});
    blocked=false;await pool.query("UPDATE messages SET content='Changed after quote' WHERE call_id=$1 AND author='user'",[call.callId]);
    await expect(payments.registerDepositIntent(call.callId,{round:1,signature:'3'.repeat(64),lastValidBlockHeight:'123'})).rejects.toMatchObject({code:'PRIVACY_CONTENT_CHANGED'});
  });
  it('never restarts the response clock or resends an uncertain paid attempt',async()=>{
    const {gateway,payments,call}=await paid();gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit');
    transport.send.mockRejectedValueOnce(new ChannelSendError('delivery_unknown'));await currentQuestion();
    const original=(await payments.getSummary(call.callId)).deadlineAt;
    await pool.query("UPDATE call_escrows SET response_deadline_at=clock_timestamp()-interval '1 second' WHERE call_id=$1",[call.callId]);
    compose(payments);await payments.retryDispatch(call.callId,1);
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    expect((await payments.getSummary(call.callId)).deadlineAt).toBe(original);
    expect((await pool.query("SELECT 1 FROM channel_outbox WHERE purpose='question'")).rowCount).toBe(1);
  });
  it('recovers and refunds with the WhatsApp runtime disabled, retaining notices without a Telegram fallback',async()=>{
    const {gateway,payments,call}=await paid();gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit');
    await send('STOP');payments.setWhatsApp(()=>undefined);
    await vi.waitFor(async()=>{await payments.advance(call.callId);expect((await payments.getSummary(call.callId)).status).toBe('refunded');},{timeout:5000,interval:200});
    expect((await pool.query('SELECT 1 FROM telegram_notices')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM whatsapp_consultation_outputs WHERE message_id IS NULL')).rowCount).toBeGreaterThan(0);
  });
  it('rejects late paid answers using trusted durable receive time and refunds without releasing content',async()=>{
    const {gateway,payments,call}=await paid();gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit');
    const stanza=await currentQuestion();await pool.query("UPDATE call_escrows SET response_deadline_at=clock_timestamp()-interval '1 second' WHERE call_id=$1",[call.callId]);
    await send('Too late despite old provider timestamp',stanza,user,randomUUID(),Math.floor(Date.now()/1000)-120);
    expect((await pool.query("SELECT 1 FROM messages WHERE author='expert'")).rowCount).toBe(0);
    expect((await calls.getCall(call.callId,token)).messages).toEqual([]);
  });
  it('registers a public wallet and confirms charging through authenticated exact review without changing existing quotes',async()=>{
    await send('CHARGE ON');expect((await pool.query('SELECT charges FROM experts')).rows[0]).toEqual({charges:false});
    const payments=new PaymentService(pool,messenger,config,new Gateway());compose(payments);
    await send('WALLET invalid');expect((await pool.query('SELECT wallet_address FROM experts')).rows[0]).toEqual({wallet_address:wallet});
    await send(`WALLET ${wallet}`);await send('CHARGE ON');
    const controls=new WhatsAppControlNotices(pool,account,transport);
    for(let i=0;i<10;i++) if(!await controls.dispatchNext()) break;
    const prompt=(await pool.query<{external_message_id:string}>(`SELECT n.external_message_id FROM whatsapp_workflow_sessions s JOIN whatsapp_control_notices n ON n.id=s.prompt_id`)).rows[0]!;
    await send('CONFIRM');expect((await pool.query('SELECT charges FROM experts')).rows[0]).toEqual({charges:false});
    await send('CONFIRM',prompt.external_message_id);expect((await pool.query('SELECT charges FROM experts')).rows[0]).toEqual({charges:true});
  });
});
