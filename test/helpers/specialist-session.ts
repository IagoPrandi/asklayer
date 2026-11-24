import type { PaymentService } from '../../src/payments/service.js';
import type { FastifyInstance } from 'fastify';
import type { DatabasePool } from '../../src/db/pool.js';
import type { ExpertMessenger } from '../../src/telegram/client.js';
import { CallService } from '../../src/services/call-service.js';
import { syntheticPrivacy } from './privacy.js';
import { isAnswerReviewText } from '../../src/consultations/answer-notices.js';
import { SESSION_INVITATION, PAID_SESSION_INVITATION } from '../../src/consultations/expert-session.js';

/** Scripted human for older domain fixtures (history, feedback, attribution).
 * Session UX itself is exercised without this helper in expert-sessions.integration.test.ts.
 * The fixture explicitly accepts invitations and confirms drafts through the real service;
 * it never writes accepted answers or disables session/privacy gates.
 */
let automaticUpdateId=1_500_000_000;
const scriptedContexts=new WeakMap<ExpertMessenger,{pool:DatabasePool;payments:PaymentService|undefined}>();
export function automaticSpecialist(pool: DatabasePool, messenger: ExpertMessenger, payments?:PaymentService) {
  const existing=scriptedContexts.has(messenger);
  scriptedContexts.set(messenger,{pool,payments});
  if(!existing){
    const sendNotice=messenger.sendNotice.bind(messenger);
    messenger.sendNotice=async(user,content)=>{
      if(content===SESSION_INVITATION || content===PAID_SESSION_INVITATION){
        const current=scriptedContexts.get(messenger)!;
        const service=new CallService(current.pool,messenger,current.payments,undefined,syntheticPrivacy);
        await service.handleTelegramSession({updateId:automaticUpdateId++,telegramUserId:user,content:'ACCEPT'});
        return;
      }
      if(isAnswerReviewText(content)||content==='Your answer has been submitted.')return;
      await sendNotice(user,content);
    };
  }
  return (app:FastifyInstance)=>{
    // Historical webhook fixtures omitted the private-chat envelope.
    app.addHook('preValidation',async request=>{
      if(request.url !== '/telegram/webhook')return;
      const body=request.body as {message?:{from?:{id:number};chat?:{id:number;type:string}}};
      if(body.message?.from && !body.message.chat && !('text' in body.message && typeof body.message.text==='string' && body.message.text.startsWith('/')) && (await pool.query('SELECT 1 FROM experts WHERE telegram_user_id=$1',[body.message.from.id])).rowCount)
        body.message.chat={id:body.message.from.id,type:'private'};
      await Promise.resolve();
    });
    app.addHook('onSend',async(request,reply,payload)=>{
      if(request.method!=='POST' || reply.statusCode>=300)return payload;
      const service=new CallService(pool,messenger,payments,undefined,syntheticPrivacy);
      if(request.url==='/calls' && typeof payload==='string'){
        const body=JSON.parse(payload) as {callId?:string;billing?:string;deliveryStatus?:string;expertSession?:unknown};
        if(!body.callId)return payload;
        const identity=(await pool.query<{external_user_id:string;invitation_pending:boolean}>(`SELECT i.external_user_id,c.invitation_pending FROM calls c
          JOIN expert_channel_identities i ON i.id=c.channel_identity_id WHERE c.id=$1 AND i.channel='telegram'`,[body.callId])).rows[0];
        if(identity?.invitation_pending)await service.handleTelegramSession({updateId:automaticUpdateId++,telegramUserId:identity.external_user_id,content:'ACCEPT'});
        const delivery=(await pool.query<{state:string}>(`SELECT d.state FROM free_question_deliveries d JOIN calls c ON c.original_message_id=d.message_id WHERE c.id=$1`,[body.callId])).rows[0];
        if(delivery)body.deliveryStatus=delivery.state;
        return JSON.stringify(body);
      }
      if(request.url==='/telegram/webhook'){
        const body=request.body as {message?:{from?:{id:number};text?:string}};
        if(!body.message?.from || !body.message.text)return payload;
        const draft=(await pool.query(`SELECT 1 FROM expert_answer_drafts d JOIN expert_channel_identities i ON i.id=d.identity_id
          WHERE i.channel='telegram' AND i.external_user_id=$1 AND d.content=$2`,[String(body.message.from.id),body.message.text])).rowCount;
        if(draft)await service.handleTelegramSession({updateId:automaticUpdateId++,telegramUserId:String(body.message.from.id),content:'YES'});
      }
      return payload;
    });
  };
}

/** The same scripted human for service-level financial fixtures. */
export function automaticCallService(...args: ConstructorParameters<typeof CallService>): CallService {
  const [pool,messenger]=args;
  automaticSpecialist(pool,messenger,args[2]);
  const service=new CallService(...args);
  const create=service.createCall.bind(service),record=service.recordTelegramReply.bind(service);
  service.createCall=async(...input)=>{
    const call=await create(...input);
    const identity=(await pool.query<{external_user_id:string;invitation_pending:boolean}>(`SELECT i.external_user_id,c.invitation_pending FROM calls c
      JOIN expert_channel_identities i ON i.id=c.channel_identity_id WHERE c.id=$1 AND i.channel='telegram'`,[call.callId])).rows[0];
    if(identity?.invitation_pending)await service.handleTelegramSession({updateId:automaticUpdateId++,telegramUserId:identity.external_user_id,content:'ACCEPT'});
    if(call.billing==='free'){
      const delivery=(await pool.query<{state:'pending'|'delivered'|'delivery_unknown'}>(`SELECT d.state FROM free_question_deliveries d JOIN calls c ON c.original_message_id=d.message_id WHERE c.id=$1`,[call.callId])).rows[0];
      if(delivery)call.deliveryStatus=delivery.state;
    }
    return call;
  };
  service.recordTelegramReply=async input=>{
    const duplicate=!!(await pool.query('SELECT 1 FROM telegram_updates WHERE telegram_update_id=$1',[input.updateId])).rowCount;
    const previous=(await pool.query<{id:string}>(`SELECT a.id FROM messages a JOIN calls c ON c.id=a.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      WHERE i.channel='telegram' AND i.external_user_id=$1 AND a.author='expert'`,[input.telegramUserId])).rows;
    const outcome=await record({...input,receivedAt:new Date(Math.max(input.receivedAt?.getTime() ?? 0,Date.now()))});
    if(duplicate)return 'ignored_duplicate';
    const draft=(await pool.query(`SELECT 1 FROM expert_answer_drafts d JOIN expert_channel_identities i ON i.id=d.identity_id
      WHERE i.channel='telegram' AND i.external_user_id=$1 AND d.content=$2`,[input.telegramUserId,input.content])).rowCount;
    if(draft)await service.handleTelegramSession({updateId:automaticUpdateId++,telegramUserId:input.telegramUserId,content:'YES',
      receivedAt:new Date(Math.max(input.receivedAt?.getTime() ?? 0,Date.now()))});
    const accepted=(await pool.query(`SELECT 1 FROM messages a JOIN calls c ON c.id=a.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      WHERE i.channel='telegram' AND i.external_user_id=$1 AND a.author='expert' AND NOT(a.id=ANY($2::uuid[]))`,[input.telegramUserId,previous.map(a=>a.id)])).rowCount;
    if(accepted)return 'accepted';
    const paid=(await pool.query(`SELECT 1 FROM channel_message_mappings m JOIN expert_channel_identities i ON i.id=m.identity_id
      JOIN call_escrows e ON e.question_message_id=m.source_message_id WHERE i.channel='telegram' AND i.external_user_id=$1 AND m.external_message_id=$2`,
    [input.telegramUserId,String(input.replyToMessageId)])).rowCount;
    return paid ? 'ignored_payment_round':outcome;
  };
  return service;
}
