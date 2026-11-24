import { createHash } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { PaymentService } from '../src/payments/service.js';
import type { PaymentConfig } from '../src/payments/config.js';
import type { PaymentGateway, PaymentObservation, PaymentQuote } from '../src/payments/gateway.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { CallService } from '../src/services/call-service.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { SESSION_INVITATION, startResponseWindow } from '../src/consultations/expert-session.js';
import { answerReviewText } from '../src/consultations/answer-notices.js';
import { digest } from '../src/interactions/privacy.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppControlNotices } from '../src/whatsapp/control-notices.js';
import type { ChannelSend } from '../src/channels/transport.js';

const url=process.env.TEST_DATABASE_URL;
if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('An isolated loopback TEST_DATABASE_URL ending in _test is required');
let pool: DatabasePool, calls: CallService, expertId: string;
let nextMessage=100;
const messenger={sendMessage:vi.fn((user:string,content:string)=>{void user;void content;return Promise.resolve(nextMessage++);}),sendNotice:vi.fn((user:string,content:string)=>{void user;void content;return Promise.resolve();})};
beforeAll(async()=>{pool=createPool(url);await runMigrations(pool);});
beforeEach(async()=>{
  await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts,investigations,budget_accounts,telegram_updates CASCADE');
  messenger.sendMessage.mockClear();messenger.sendNotice.mockClear();
  calls=new CallService(pool,messenger,undefined,undefined,syntheticPrivacy);
  expertId=(await pool.query<{id:string}>("INSERT INTO experts(name,specialty,telegram_user_id,charges) VALUES('Synthetic Specialist','Research',101,false) RETURNING id")).rows[0]!.id;
},30000);
afterAll(async()=>{await pool?.end();});
const create=()=>calls.createCall({expertId,question:'Which method should we compare?',topic:'Research'});
const send=(content:string,updateId=Math.floor(Math.random()*1_000_000_000),user='101',replyToMessageId?:number)=>calls.handleTelegramSession({content,updateId,telegramUserId:user,...(replyToMessageId !== undefined ? {replyToMessageId}:{})});
async function answerCount(){return Number((await pool.query<{count:string}>("SELECT count(*) FROM messages WHERE author='expert'")).rows[0]!.count);}

describe('Telegram session conversation',()=>{
  it('invites before sharing the question, saves a private draft, edits, and sends only after confirmation without Reply',async()=>{
    const call=await create();
    expect(call.deliveryStatus).toBe('pending');
    expect(messenger.sendMessage).not.toHaveBeenCalled();
    expect(messenger.sendNotice.mock.calls[0]![1]).toBe(SESSION_INVITATION);
    expect(await send('ACCEPT',1)).toBe(true);
    expect(messenger.sendMessage).toHaveBeenCalledTimes(1);
    expect(messenger.sendMessage.mock.calls[0]![1]).not.toMatch(/Reply|[a-f0-9]{8}-[a-f0-9-]{27}/);
    await send('My first draft',2);
    expect(await answerCount()).toBe(0);
    expect((await calls.getCall(call.callId)).messages).toHaveLength(0);
    expect(messenger.sendNotice.mock.calls.at(-1)![1]).toBe(answerReviewText(1,'My first draft'.length,'en'));
    await send('NO',3);
    await send('My revised answer',4);
    expect(await answerCount()).toBe(0);
    await send('YES',5);
    const result=await calls.getCall(call.callId);
    expect(result.status).toBe('answered');
    expect(result.messages).toHaveLength(1);
    expect(result.messages[0]!.content).toBe('My revised answer');
    expect(result.messages[0]!.replyTo?.kind).toBe('initial_question');
    await send('YES',5); // provider retry
    await send('YES',6); // repeated confirmation cannot become another answer
    expect(await answerCount()).toBe(1);
    expect((await pool.query('SELECT 1 FROM expert_answer_drafts')).rowCount).toBe(0);
  });

  it('handles Portuguese invitation and state-dependent review while retaining English commands',async()=>{
    await pool.query("UPDATE experts SET interaction_language='pt-BR' WHERE id=$1",[expertId]);
    const call=await create();
    expect(messenger.sendNotice.mock.calls.at(-1)![1]).toContain('ACEITAR');
    await send('sIm');
    await send('First draft');
    expect(messenger.sendNotice.mock.calls.at(-1)![1]).toContain('EDITAR');
    await send('n\u00e3O');
    await send('Revised draft');
    await send('enviar');
    expect((await calls.getCall(call.callId)).messages[0]!.content).toBe('Revised draft');
    await send('DECLINE');
    await create();
    await send('n\u00c3o');
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(true);
  });

  it('allows a literal YES or NO answer before the confirmation state',async()=>{
    const call=await create();await send('ACCEPT');await send('YES');
    expect(await answerCount()).toBe(0);
    await send('YES');expect((await calls.getCall(call.callId)).messages[0]!.content).toBe('YES');
  });

  it('keeps an answered specialist occupied and frees them only after explicit closure or decline',async()=>{
    const call=await create();await send('ACCEPT');await send('An answer');await send('YES');
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(false);
    await expect(create()).rejects.toMatchObject({code:'EXPERT_HAS_OPEN_CALL'});
    await calls.stopResponses(call.callId);
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(true);
    await create();await send('DECLINE');
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(true);
  });

  it('serializes competing invitations and rejects a different sender and an unknown optional Reply',async()=>{
    const attempts=await Promise.allSettled([create(),create()]);
    expect(attempts.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    expect(await send('ACCEPT',1,'999')).toBe(false);
    await send('ACCEPT',2,'101',99999);
    expect(messenger.sendMessage).not.toHaveBeenCalled();
    await send('ACCEPT',3);
    await send('Unconfirmed draft',4);
    await send('YES',5,'999');
    expect(await answerCount()).toBe(0);
  });

  it('does not accept a confirmation until its review was actually claimed',async()=>{
    await create();await send('ACCEPT');await send('A private draft');
    await pool.query("UPDATE telegram_notices SET status='pending',claimed_at=NULL WHERE idempotency_key LIKE 'answer-review:%'");
    await send('YES');
    expect(await answerCount()).toBe(0);
    await send('YES');
    expect(await answerCount()).toBe(1);
  });

  it('accepts millisecond receive timestamps for a review claimed at PostgreSQL microsecond precision',async()=>{
    const call=await create();await send('ACCEPT');await send('A promptly confirmed answer');
    const review=(await pool.query<{claimed_at:Date}>(`UPDATE telegram_notices SET claimed_at=date_trunc('milliseconds',clock_timestamp())+interval '0.5 milliseconds'
      WHERE idempotency_key LIKE 'answer-review:%' RETURNING claimed_at`)).rows[0]!;
    await calls.handleTelegramSession({telegramUserId:'101',updateId:999999,content:'YES',receivedAt:review.claimed_at});
    expect((await calls.getCall(call.callId)).messages[0]!.content).toBe('A promptly confirmed answer');
  });

  it.each(['en', 'pt-BR'] as const)('persists threshold reminders and expires an answered session in %s',async language=>{
    await pool.query('UPDATE experts SET interaction_language=$2 WHERE id=$1',[expertId,language]);
    const call=await create();await send('ACCEPT');
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '8 minutes',deadline_at=clock_timestamp()+interval '7 minutes'");
    await calls.sessions.tick();await calls.sessions.tick();
    expect((await pool.query('SELECT percentage FROM consultation_reminders')).rows).toEqual([{percentage:50}]);
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '13 minutes',deadline_at=clock_timestamp()+interval '2 minutes'");
    calls=new CallService(pool,messenger,undefined,undefined,syntheticPrivacy);
    await calls.sessions.tick();await calls.sessions.tick();
    expect((await pool.query('SELECT percentage FROM consultation_reminders ORDER BY percentage')).rows).toEqual([{percentage:50},{percentage:80}]);
    const reminders=messenger.sendNotice.mock.calls.map(call=>call[1]);
    expect(reminders.some(text=>text.includes(language === 'pt-BR' ? 'RECUSAR' : 'DECLINE'))).toBe(true);
    await send('Answer before the deadline');await send('YES');
    await pool.query("UPDATE consultation_response_windows SET deadline_at=clock_timestamp()-interval '1 second'");
    await calls.sessions.tick();
    expect((await calls.getCall(call.callId)).status).toBe('closed');
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(true);
  });

  it('discards expired drafts and cancels queued reminders when the requester ends collection',async()=>{
    const call=await create();await send('ACCEPT');await send('Still a draft');
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '20 minutes',deadline_at=clock_timestamp()-interval '1 second'");
    await send('YES');expect(await answerCount()).toBe(0);
    await calls.sessions.tick();
    expect((await pool.query('SELECT 1 FROM expert_answer_drafts')).rowCount).toBe(0);
    expect((await calls.getCall(call.callId)).status).toBe('closed');
    await create();await send('ACCEPT');
    const pending=(await pool.query<{pending_message_id:string}>('SELECT pending_message_id FROM calls WHERE status=\'open\'')).rows[0]!;
    await pool.query(`INSERT INTO telegram_notices(idempotency_key,call_id,telegram_user_id,content) VALUES($1,$2,101,'Obsolete reminder')`,
      [`session-reminder:${pending.pending_message_id}:50`,(await pool.query<{id:string}>("SELECT id FROM calls WHERE status='open'")).rows[0]!.id]);
    await send('DECLINE');
    expect(messenger.sendNotice.mock.calls.some(c=>c[1]==='Obsolete reminder')).toBe(false);
  });

  it('caps the response window at the investigation deadline and never restarts it on recovery',async()=>{
    const token='synthetic_session_owner_token_01234567890123456789';
    const investigation=(await pool.query<{id:string;wait_until:Date}>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
      VALUES($1,$2,'synthetic','Compare methods','{}','active',10,clock_timestamp()+interval '2 minutes') RETURNING id,wait_until`,[digest(token),randomUUID()])).rows[0]!;
    const call=await calls.createCall({expertId,question:'Which method?',topic:'Research',investigationId:investigation.id,accessToken:token,requestId:randomUUID()});
    expect(call.expertSession?.state).toBe('awaiting_acceptance');
    expect(call.expertSession?.responseDeadlineAt).toBeNull();
    await send('ACCEPT');
    const first=(await pool.query<{question_id:string;deadline_at:Date;started_at:Date}>('SELECT * FROM consultation_response_windows')).rows[0]!;
    expect(first.deadline_at.toISOString()).toBe(investigation.wait_until.toISOString());
    await withTransaction(pool,client=>startResponseWindow(client,first.question_id,3_600_000));
    expect((await pool.query('SELECT * FROM consultation_response_windows')).rows[0]).toEqual(first);
    expect((await calls.getCall(call.callId,token)).expertSession?.responseDeadlineAt).toBe(first.deadline_at.toISOString());
  });

  it('handles the authenticated private webhook without requiring reply_to_message',async()=>{
    const app=buildApp({pool,privacy:syntheticPrivacy,telegram:{messenger,webhookSecret:'synthetic-secret'}});
    try {
      const call=await create();
      for (const [update_id,text] of [[21,'ACCEPT'],[22,'Webhook answer'],[23,'YES']] as const) {
        const response=await app.inject({method:'POST',url:'/telegram/webhook',headers:{'x-telegram-bot-api-secret-token':'synthetic-secret'},
          payload:{update_id,message:{message_id:update_id,from:{id:101},chat:{id:101,type:'private'},text}}});
        expect(response.statusCode).toBe(200);
      }
      expect((await calls.getCall(call.callId)).messages[0]!.content).toBe('Webhook answer');
    } finally {await app.close();}
  });
});

describe('WhatsApp session conversation',()=>{
  const account={namespace:`baileys:${randomUUID()}`,accountJid:'15550000001@s.whatsapp.net'};
  const user='15550000002@s.whatsapp.net',token='synthetic_session_owner_token_01234567890123456789';
  let invitations:WhatsAppInvitationService,workflow:WhatsAppConsultationService,outbox:ChannelOutbox,inbox:WhatsAppInbox,controls:WhatsAppControlNotices;
  let investigationId:string,identityId:string;
  const transport={prepareMessageId:()=>randomUUID(),send:vi.fn((input:ChannelSend)=>Promise.resolve({state:'accepted' as const,externalMessageId:input.externalMessageId!}))};
  beforeEach(async()=>{
    transport.send.mockClear();
    await pool.query('DELETE FROM experts WHERE id=$1',[expertId]);
    await withTransaction(pool,client=>bindBaileysAccount(client,account,account.accountJid));
    expertId=(await pool.query<{id:string}>("INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at) VALUES('Synthetic Specialist','Research',false,'whatsapp','Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id")).rows[0]!.id;
    identityId=(await pool.query<{id:string}>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4) RETURNING id`,[expertId,account.namespace,user,WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
    const event=(await pool.query<{id:string}>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
      VALUES($1,'consent','text','consent',$2,'processed',clock_timestamp()) RETURNING id`,[account.namespace,user])).rows[0]!.id;
    await pool.query("INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,'opt_in',$3)",[identityId,event,WHATSAPP_CONSENT_VERSION]);
    investigationId=(await pool.query<{id:string}>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
      VALUES($1,$2,'synthetic','Compare methods','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`,[digest(token),randomUUID()])).rows[0]!.id;
    invitations=new WhatsAppInvitationService(pool,syntheticPrivacy,()=>({outbox,account}));
    workflow=new WhatsAppConsultationService(pool,account,invitations,()=>outbox,syntheticPrivacy);
    outbox=new ChannelOutbox(pool,transport,syntheticPrivacy,(client,key,terms)=>key.startsWith('whatsapp-invitation:') ? invitations.authorize(client,key,terms):workflow.authorize(client,key,terms),account,(client,key)=>workflow.claimed(client,key),(client,key)=>workflow.lockOutput(client,key));
    inbox=new WhatsAppInbox(pool,account.namespace,account,new WhatsAppParticipationService(pool,account,invitations,workflow));
    controls=new WhatsAppControlNotices(pool,account,transport);
    calls=new CallService(pool,messenger,undefined,undefined,syntheticPrivacy,()=>workflow);
  },30000);
  async function wa(text:string,id=randomUUID(),sender=user) {
    await inbox.persist(normalizeBaileysMessages(account,account.accountJid,{type:'notify',messages:[{key:{id,fromMe:false,remoteJid:sender},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:text}}]}));
    for(let i=0;i<20;i++)if(!await inbox.processOne())return;
    throw new Error('Inbox did not drain');
  }
  async function open(acceptCommand = 'ACCEPT', summary = 'Compare research methods') {
    const invitation=await invitations.create(investigationId,{requestId:randomUUID(),expertId,investigationVersion:1,summary,question:'Which method should we compare?'},token);
    await outbox.dispatchNext();
    await wa(acceptCommand);
    expect((await invitations.get(investigationId,invitation.invitationId,token)).status).toBe('accepted');
    const call=await calls.createCall({investigationId,accessToken:token,requestId:randomUUID(),expertId,question:'Which method should we compare?',topic:'Research'});
    await outbox.dispatchNext();
    return call;
  }
  it.each([
    {language:'en',accept:'ACCEPT',decline:'DECLINE',edit:'NO',confirm:'YES',summary:'Compare research methods',draft:'My WhatsApp draft',answer:'My revised answer'},
    {language:'pt-BR',accept:'sIm',decline:'RECUSAR',edit:'n\u00e3O',confirm:'enviar',summary:'Comparar métodos de pesquisa',draft:'Meu rascunho',answer:'Minha resposta revisada'},
  ] as const)('accepts, edits and confirms ordinary WhatsApp messages in $language through restart',async({language,accept,decline,edit,confirm,summary,draft,answer})=>{
    await pool.query('UPDATE experts SET interaction_language=$2 WHERE id=$1',[expertId,language]);
    const call=await open(accept,summary);
    const [invitation,question]=transport.send.mock.calls.map(([input])=>input.content);
    expect(invitation).toContain(language === 'pt-BR' ? 'Envie ACEITAR' : 'Send ACCEPT');
    expect(question).toContain(language === 'pt-BR' ? 'Envie RECUSAR' : 'Send DECLINE');
    expect(transport.send.mock.calls.some(([i])=>i.content.includes('Reference:'))).toBe(false);
    await wa(draft);expect(await answerCount()).toBe(0);
    // Acceptance notice precedes review; neither is a consultation answer.
    while(await controls.dispatchNext()) { /* drain committed controls */ }
    expect(transport.send.mock.calls.at(-1)![0].content).toContain(language === 'pt-BR' ? 'Envie ENVIAR' : 'Send YES');
    await wa(edit);
    await wa(answer);expect(await answerCount()).toBe(0);
    while(await controls.dispatchNext()) { /* the latest draft must have a claimed review */ }
    inbox=new WhatsAppInbox(pool,account.namespace,account,new WhatsAppParticipationService(pool,account,invitations,workflow));
    const confirmation=randomUUID();await wa(confirm,confirmation);await wa(confirm,confirmation);
    const result=await calls.getCall(call.callId,token);
    expect(result.messages).toHaveLength(1);expect(result.messages[0]!.content).toBe(answer);
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(false);
    await wa(decline);expect((await calls.getCall(call.callId,token)).status).toBe('closed');
  });
  it('requires a dispatched invitation, rejects confirmation before its prompt, and never accepts another sender',async()=>{
    await invitations.create(investigationId,{requestId:randomUUID(),expertId,investigationVersion:1,summary:'Compare research methods',question:'Which method should we compare?'},token);
    await wa('ACCEPT');expect((await pool.query<{state:string}>('SELECT state FROM whatsapp_invitations')).rows[0]!.state).toBe('pending');
    await outbox.dispatchNext();await wa('DECLINE');
    await open();await wa('Draft');await wa('YES');expect(await answerCount()).toBe(0);
    while(await controls.dispatchNext()) { /* drain committed controls */ }
    await wa('YES',randomUUID(),'15550000003@s.whatsapp.net');expect(await answerCount()).toBe(0);
    await wa('YES');expect(await answerCount()).toBe(1);
  });
  it.each([
    {language:'en',enqueued:true},
    {language:'en',enqueued:false},
    {language:'pt-BR',enqueued:true},
  ] as const)('persists localized WhatsApp reminders and drops them on expiry ($language, enqueued: $enqueued)',async({language,enqueued})=>{
    await pool.query('UPDATE experts SET interaction_language=$2 WHERE id=$1',[expertId,language]);
    const call=await open();
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '13 minutes',deadline_at=clock_timestamp()+interval '2 minutes'");
    await workflow.tick();await workflow.tick();
    expect((await pool.query('SELECT 1 FROM consultation_reminders')).rowCount).toBe(2);
    const reminders=(await pool.query<{content:string}>("SELECT content FROM whatsapp_consultation_outputs WHERE source_key LIKE 'whatsapp-notice:session-reminder:%'")).rows;
    expect(reminders).toHaveLength(2);
    for (const {content} of reminders) expect(content).toContain(language === 'pt-BR' ? 'Envie RECUSAR' : 'Send DECLINE');
    if(enqueued)await workflow.flushNotices();
    await pool.query("UPDATE consultation_response_windows SET deadline_at=clock_timestamp()-interval '1 second'");
    await workflow.tick();await workflow.flushNotices();
    expect((await pool.query("SELECT 1 FROM whatsapp_consultation_outputs WHERE source_key LIKE 'whatsapp-notice:session-reminder:%' AND blocked_reason IS NOT NULL")).rowCount).toBe(0);
    expect((await calls.getCall(call.callId,token)).status).toBe('closed');
    expect((await pool.query("SELECT 1 FROM channel_outbox WHERE source_key LIKE 'whatsapp-notice:session-reminder:%' AND state='pending'")).rowCount).toBe(0);
  });
});


describe('Paid expert session confirmation and closure',()=>{
  const buyer='11111111111111111111111111111112',wallet='11111111111111111111111111111113';
  const config:PaymentConfig={totalBudget:100n,budgetScope:'test:expert-session',fundAmount:5n,feeAmount:1n,
    responseTimeoutMs:900000,depositWindowMs:120000,maxDispatchAttempts:2,settleGraceMs:300000,maxSettleAttempts:3,retryBackoffMs:10};
  class Gateway implements PaymentGateway {
    readonly cluster='devnet' as const;
    state:PaymentObservation={status:'absent'};
    finalized=false;
    deriveEscrow(quote:PaymentQuote){return Promise.resolve(getAddressDecoder().decode(createHash('sha256').update(`${quote.callId}:${quote.round}`).digest()));}
    read(){return Promise.resolve(this.state);}
    settle(quote:PaymentQuote){this.state={status:'settled',finalized:this.finalized,signature:'synthetic-settled',payouts:[{wallet:quote.expertWallet,amount:quote.fundAmount}]};return Promise.resolve();}
    refund(){this.state={status:'refunded',finalized:true,signature:'synthetic-refunded'};return Promise.resolve();}
  }
  async function paid(){
    await pool.query('UPDATE experts SET charges=true,wallet_address=$2 WHERE id=$1',[expertId,wallet]);
    const gateway=new Gateway();
    const payments=new PaymentService(pool,messenger,config,gateway);
    payments.setPrivacyService(syntheticPrivacy);
    calls=new CallService(pool,messenger,payments,undefined,syntheticPrivacy);
    const session=await payments.consultations.start({buyerWallet:buyer,requestId:randomUUID(),objective:'Compare methods',budgetAmount:'50',maxWaitSeconds:3600});
    const call=await calls.createCall({expertId,question:'Which method should we compare?',topic:'Research',buyerWallet:buyer,sessionId:session.sessionId,requestId:randomUUID()});
    expect(messenger.sendMessage).not.toHaveBeenCalled();
    await send('ACCEPT');gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit');
    expect(messenger.sendMessage).toHaveBeenCalledTimes(1);
    return {call,payments,gateway,session};
  }
  it('keeps a verified deposit funded without sharing the question until the specialist accepts',async()=>{
    await pool.query('UPDATE experts SET charges=true,wallet_address=$2 WHERE id=$1',[expertId,wallet]);
    const gateway=new Gateway(),payments=new PaymentService(pool,messenger,config,gateway);payments.setPrivacyService(syntheticPrivacy);
    calls=new CallService(pool,messenger,payments,undefined,syntheticPrivacy);
    const session=await payments.consultations.start({buyerWallet:buyer,requestId:randomUUID(),objective:'Compare methods',budgetAmount:'50',maxWaitSeconds:3600});
    const call=await calls.createCall({expertId,question:'Which method?',topic:'Research',buyerWallet:buyer,sessionId:session.sessionId,requestId:randomUUID()});
    gateway.state={status:'open'};await payments.confirmDeposit(call.callId,'synthetic-deposit-before-acceptance');
    expect((await payments.getSummary(call.callId))).toMatchObject({status:'funded',responseDeadlineAt:null,dispatchAttempt:0});
    expect(messenger.sendMessage).not.toHaveBeenCalled();
    expect((await pool.query('SELECT 1 FROM consultation_response_windows')).rowCount).toBe(0);
    await send('ACCEPT');expect(messenger.sendMessage).toHaveBeenCalledTimes(1);
    expect((await payments.getSummary(call.callId)).responseDeadlineAt).not.toBeNull();
  });

  it('does not settle a draft and keeps a confirmed paid answer held until finality, even after the session closes',async()=>{
    const {call,payments,gateway}=await paid();
    await send('Private paid answer');
    expect((await payments.getSummary(call.callId)).status).toBe('funded');
    expect(await answerCount()).toBe(0);
    await send('YES');
    expect((await payments.getSummary(call.callId)).status).toBe('settling');
    expect((await calls.getCall(call.callId)).messages).toHaveLength(0);
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '13 minutes',deadline_at=clock_timestamp()+interval '2 minutes'");
    await calls.sessions.tick();
    expect((await pool.query('SELECT 1 FROM consultation_reminders')).rowCount).toBe(0);
    await calls.stopResponses(call.callId);
    await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).messages).toHaveLength(0);
    expect(gateway.state.status).toBe('settled');
    gateway.state={...gateway.state,finalized:true} as PaymentObservation;
    await vi.waitFor(async()=>{await payments.advance(call.callId);expect((await payments.getSummary(call.callId)).status).toBe('settled');},{interval:20,timeout:5000});
    const result=await calls.getCall(call.callId);
    expect(result.status).toBe('closed');expect(result.messages[0]!.content).toBe('Private paid answer');
  });
  it('ends the session at its deadline, cancels its draft and refunds without resending the question',async()=>{
    const {call,payments}=await paid();await send('Unconfirmed paid answer');
    await pool.query("UPDATE call_escrows SET response_deadline_at=clock_timestamp()-interval '1 second' WHERE call_id=$1",[call.callId]);
    await payments.advance(call.callId);
    expect((await calls.getCall(call.callId)).status).toBe('closed');
    expect((await pool.query('SELECT 1 FROM expert_answer_drafts')).rowCount).toBe(0);
    expect(messenger.sendMessage).toHaveBeenCalledTimes(1);
    expect((await payments.getSummary(call.callId)).status).toBe('refunding');
    expect(await answerCount()).toBe(0);
  });
  it('ending the financial session also closes the specialist session after answer acceptance',async()=>{
    const {call,payments,session}=await paid();await send('Paid answer');await send('YES');
    await payments.endSession(session.sessionId);
    expect((await calls.getCall(call.callId)).status).toBe('closed');
    expect((await calls.getConsultationContext()).experts[0]!.available).toBe(true);
    expect((await payments.getSummary(call.callId)).status).toBe('settling');
  });
});
