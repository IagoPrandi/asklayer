// Process-restart fixture: real database, domain, inbox, outbox and worker.
// Only the socket and privacy verdicts are synthetic. Never connects to WhatsApp.
import { EventEmitter } from 'node:events';
import type { WASocket } from '@whiskeysockets/baileys';
import { createPool } from '../../src/db/pool.js';
import { assertFreeSchema } from '../../src/runtime/free-config.js';
import { BaileysRuntime } from '../../src/whatsapp/baileys/runtime.js';
import { CallService } from '../../src/services/call-service.js';
import { syntheticPrivacy } from './privacy.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('ISOLATED_LOOPBACK_DATABASE_REQUIRED');
const workerUrl = process.env.TEST_WORKER_DATABASE_URL;
if (!workerUrl || new URL(workerUrl).host !== new URL(url).host || new URL(workerUrl).pathname !== new URL(url).pathname)
  throw new Error('MATCHING_WORKER_TEST_DATABASE_REQUIRED');
const pool = createPool(workerUrl);
await assertFreeSchema(pool);
const account = JSON.parse(process.env.TEST_BAILEYS_ACCOUNT!) as {namespace:string;accountJid:string};
const ev = new EventEmitter();
const socket = {ev, user:{id:account.accountJid}, end:async () => {},
  sendMessage:(jid:string, text:{text:string}, options:{messageId:string}) => {
    process.send?.({event:'send', destination:jid, content:text.text, messageId:options.messageId});
    return Promise.resolve({key:{id:options.messageId, fromMe:true, remoteJid:jid}});
  }};
const runtime = new BaileysRuntime(pool, account, () => Promise.resolve({socket:socket as unknown as WASocket,saveCreds:() => Promise.resolve()}),
  syntheticPrivacy, () => {}, undefined, undefined, true);
const calls = new CallService(pool, {sendMessage:() => Promise.reject(new Error('NO_TELEGRAM')),sendNotice:() => Promise.reject(new Error('NO_TELEGRAM'))},
  undefined, undefined, syntheticPrivacy, () => runtime.consultations, 'worker');
await runtime.start();
ev.emit('connection.update', {connection:'open'});
let queue = Promise.resolve();
process.on('message', (message: {id:number;action:string;input:Record<string,string>}) => {
  queue = queue.then(async () => {
    const {id, action, input} = message;
    try {
      let result:unknown;
      switch(action) {
        case 'health': result = runtime.healthy(); break;
        case 'event':
          ev.emit('messages.upsert', {type:'notify', messages:[{key:{id:input.eventId,fromMe:false,remoteJid:input.sender},
            messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:input.text}}]});
          await runtime.session.flushIngress(); result=true; break;
        case 'ask': result=await calls.createCall({expertId:input.expertId!, investigationId:input.investigationId!, accessToken:input.token!,
          requestId:input.requestId!,question:input.question!,topic:'Research'}); break;
        case 'followup': result=await calls.addUserMessage(input.callId!,input.question!,undefined,{requestId:input.requestId!,accessToken:input.token!}); break;
        case 'read': result=await calls.getCall(input.callId!,input.token); break;
        case 'close': result=await calls.stopResponses(input.callId!,input.token); break;
        case 'stop': await runtime.stop();await pool.end();result=true;break;
        default: throw new Error('UNKNOWN_FIXTURE_ACTION');
      }
      process.send?.({id,result}, () => {if(action==='stop')process.disconnect?.();});
    } catch { process.send?.({id,error:'FIXTURE_OPERATION_FAILED'}); }
  });
});
process.send?.({event:'ready'});
