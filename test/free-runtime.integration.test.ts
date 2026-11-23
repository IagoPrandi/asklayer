import { fork, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { assertFreeSchema } from '../src/runtime/free-config.js';
import { createFreeApiDomain } from '../src/runtime/free-api.js';
import { FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { digest } from '../src/interactions/privacy.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { buildApp } from '../src/app.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost','127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Isolated loopback TEST_DATABASE_URL ending in _test required');
const account={namespace:`baileys:${randomUUID()}`,accountJid:'15550000001@s.whatsapp.net'};
const user='15550000002@s.whatsapp.net', other='15550000003@s.whatsapp.net';
const token='synthetic_launch_owner_token_01234567890123456789';
let pool:DatabasePool, expertId:string, investigationId:string;
let workerUrl:string;
const children = new Set<ChildProcess>();
const sends: {destination:string;content:string;messageId:string}[]=[];
beforeAll(async()=>{
  pool=createPool(url);await runMigrations(pool);
  await installFreeDatabaseRoles(pool);
  await pool.query(`ALTER ROLE ${FREE_WORKER_ROLE} LOGIN PASSWORD 'synthetic_restart_worker_password'`);
  const connection=new URL(url);
  connection.username=FREE_WORKER_ROLE;connection.password='synthetic_restart_worker_password';
  workerUrl=connection.toString();
});
beforeEach(async()=>{
  await pool.query('TRUNCATE experts,channel_inbox_events,baileys_accounts,investigations,budget_accounts,telegram_updates CASCADE');
  sends.length=0;
  await withTransaction(pool, c=>bindBaileysAccount(c,account,account.accountJid));
  expertId=(await pool.query<{id:string}>("INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at) VALUES('Synthetic Specialist','Research',false,'whatsapp','Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id")).rows[0]!.id;
  const identityId=(await pool.query<{id:string}>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4) RETURNING id`,[expertId,account.namespace,user,WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
  const eventId=(await pool.query<{id:string}>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
    VALUES($1,'consent','text','consent',$2,'processed',clock_timestamp()) RETURNING id`,[account.namespace,user])).rows[0]!.id;
  await pool.query("INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,'opt_in',$3)",[identityId,eventId,WHATSAPP_CONSENT_VERSION]);
  investigationId=(await pool.query<{id:string}>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
    VALUES($1,$2,'synthetic','Compare methods','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`,[digest(token),randomUUID()])).rows[0]!.id;
});
afterEach(async()=>{
  await Promise.all([...children].map(async child=>{const exited=once(child,'exit');child.kill('SIGKILL');await exited;}));
  children.clear();
});
afterAll(async()=>{await pool?.end();});
async function start() {
  const child=fork('test/helpers/free-runtime-process.ts',[],{execArgv:['--import','tsx'],env:{...process.env,TEST_WORKER_DATABASE_URL:workerUrl,TEST_BAILEYS_ACCOUNT:JSON.stringify(account)},silent:true});
  children.add(child);child.once('exit',()=>children.delete(child));
  const pending=new Map<number,{resolve:(result:unknown)=>void;reject:(error:Error)=>void}>();
  let sequence=0;
  const ready = new Promise<void>((resolve,reject)=>{
    child.once('error',reject);
    child.once('exit',()=>{reject(new Error('Restart fixture exited'));for(const p of pending.values())p.reject(new Error('Restart fixture exited'));});
    child.on('message',(m:{id?:number;event?:string;error?:string;result?:unknown;destination:string;content:string;messageId:string})=>{
      if(m.event==='ready')resolve();
      else if(m.event==='send')sends.push(m);
      else if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p?.reject(new Error(m.error));else p?.resolve(m.result);}
    });
  });
  // Drain output without recording private fixture payloads in test failure logs.
  child.stdout?.resume();child.stderr?.resume();
  await ready;
  const command=(action:string,input:Record<string,string>={})=>new Promise<unknown>((resolve,reject)=>{
    const id=++sequence;pending.set(id,{resolve,reject});child.send({id,action,input},error=>{if(error){pending.delete(id);reject(error);}});
  });
  await vi.waitFor(async()=>expect(await command('health')).toBe(true),{timeout:10000,interval:100});
  return {command, event:async(text:string,eventId=randomUUID(),sender=user)=>{
    await command('event',{text,eventId,sender});
    if(sender===user)await vi.waitFor(async()=>expect((await pool.query<{state:string}>('SELECT state FROM channel_inbox_events WHERE external_message_id=$1',[eventId])).rows[0]?.state).toBe('processed'),{timeout:10000});
  },stop:async()=>{const exited=once(child,'exit');await command('stop');await exited;},
  crash:async()=>{const exited=once(child,'exit');child.kill('SIGKILL');await exited;}};
}
function invite() {
  // Enqueue before boot: the child worker, not the test driver, must dispatch it.
  const outbox:ChannelOutbox=new ChannelOutbox(pool,{prepareMessageId:()=>`AHB${randomUUID().replaceAll('-','').toUpperCase()}`,send:()=>Promise.reject(new Error('DRIVER_MUST_NOT_SEND'))},
    syntheticPrivacy,(client,key,terms)=>invitations.authorize(client,key,terms),account);
  const invitations:WhatsAppInvitationService=new WhatsAppInvitationService(pool,syntheticPrivacy,()=>({outbox,account}));
  return invitations.create(investigationId,{requestId:randomUUID(),expertId,investigationVersion:1,summary:'Compare research methods',question:'Which method?'},token);
}
async function waitFor(sql:string,expected:number) {
  await vi.waitFor(async()=>expect((await pool.query(sql)).rowCount).toBe(expected),{timeout:10000,interval:100});
}
describe('Free runtime persistence across OS processes',()=>{
  it('discovers a specialist by a two-letter specialty without exposing private fields', async () => {
    await pool.query("UPDATE experts SET specialty='IA' WHERE id=$1", [expertId]);
    // M24.3: new specialists share the name by default (D-E24-1); this case checks the denial, so it is made explicit.
    await pool.query('UPDATE expert_privacy_settings SET disclose_name=false,disclose_email=false,disclose_linkedin=false WHERE expert_id=$1', [expertId]);
    const domain = await createFreeApiDomain(pool, account, syntheticPrivacy, () => new Date('2026-11-21T17:00:00Z'));
    const api = domain.api(token);
    const { experts } = await api.getConsultationContext({ subject: 'Validação de IA' });
    expect(experts).toMatchObject([{ id: expertId, specialty: 'IA', identity: 'hidden' }]);
    expect(experts[0]).not.toHaveProperty('name');
    expect(experts[0]).not.toHaveProperty('contact');
    expect((await api.getConsultationContext({ subject: 'Validação de materiais' })).experts).toEqual([]);
  });
  it('resumes an invitation, draft and follow-up without duplicate sends, changed recipients, deadlines or financial records',async()=>{
    await invite();let child=await start();
    await waitFor("SELECT 1 FROM channel_outbox WHERE state='accepted' AND source_key LIKE 'whatsapp-invitation:%'",1);
    await child.event('ACCEPT');
    const requestId=randomUUID();
    const input={expertId,investigationId,token,requestId,question:'Which method?'};
    const call=await child.command('ask',input) as {callId:string};
    await waitFor("SELECT 1 FROM channel_outbox WHERE purpose='question' AND state='accepted'",1);
    const window=(await pool.query<{question_id:string;started_at:Date;deadline_at:Date}>('SELECT * FROM consultation_response_windows')).rows[0];
    await child.event('Private draft');
    await waitFor("SELECT 1 FROM whatsapp_control_notices n JOIN expert_answer_drafts d ON d.review_key=n.id::text WHERE n.state='accepted'",1);
    expect((await pool.query("SELECT 1 FROM messages WHERE author='expert'")).rowCount).toBe(0);
    const sentBefore=sends.length;
    await child.crash();child=await start();
    expect((await child.command('ask',input) as {callId:string}).callId).toBe(call.callId);
    expect((await pool.query('SELECT * FROM consultation_response_windows')).rows[0]).toEqual(window);
    expect(sends).toHaveLength(sentBefore);
    await child.event('YES',randomUUID(),other);
    expect((await pool.query("SELECT 1 FROM messages WHERE author='expert'")).rowCount).toBe(0);
    const confirmation=randomUUID();await child.event('YES',confirmation);await child.event('YES',confirmation);
    await waitFor("SELECT 1 FROM messages WHERE author='expert'",1);
    const followup={callId:call.callId,token,requestId:randomUUID(),question:'What should we compare next?'};
    await child.command('followup',followup);
    await waitFor("SELECT 1 FROM channel_outbox WHERE purpose='question' AND state='accepted'",2);
    const windows=(await pool.query('SELECT * FROM consultation_response_windows ORDER BY question_id')).rows;
    await child.stop();child=await start();
    await child.command('followup',followup);
    expect((await pool.query('SELECT * FROM consultation_response_windows ORDER BY question_id')).rows).toEqual(windows);
    expect(sends.filter(s=>s.content.includes('What should we compare next?'))).toHaveLength(1);
    expect(sends.every(s=>s.destination===user)).toBe(true);
    await child.command('close',{callId:call.callId,token});
    expect((await pool.query<{status:string}>('SELECT status FROM calls')).rows[0]?.status).toBe('closed');
    for(const table of ['call_escrows','payment_submissions','budget_accounts','payouts'])
      expect((await pool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
    await child.stop();
  },60000);
  it('keeps two reminders and expires during downtime without resetting the deadline',async()=>{
    await invite();let child=await start();
    await waitFor("SELECT 1 FROM channel_outbox WHERE state='accepted' AND source_key LIKE 'whatsapp-invitation:%'",1);
    await child.event('ACCEPT');
    await child.command('ask',{expertId,investigationId,token,requestId:randomUUID(),question:'Which method?'});
    await waitFor("SELECT 1 FROM channel_outbox WHERE purpose='question' AND state='accepted'",1);
    await pool.query("UPDATE consultation_response_windows SET started_at=clock_timestamp()-interval '13 minutes',deadline_at=clock_timestamp()+interval '2 minutes'");
    await waitFor('SELECT 1 FROM consultation_reminders',2);
    await child.stop();
    await pool.query("UPDATE consultation_response_windows SET deadline_at=clock_timestamp()-interval '1 second'");
    child=await start();await waitFor("SELECT 1 FROM calls WHERE status='closed'",1);
    expect((await pool.query('SELECT 1 FROM consultation_reminders')).rowCount).toBe(2);
    expect((await pool.query("SELECT 1 FROM channel_outbox WHERE state='pending' AND source_key LIKE 'whatsapp-notice:session-reminder:%'")).rowCount).toBe(0);
    await child.stop();
  },60000);
});
describe('Free runtime startup and operational privacy',()=>{
  it('refuses missing migrations and does not repair the database implicitly',async()=>{
    await pool.query("DELETE FROM schema_migrations WHERE name='027_mcp_waitlist.up.sql'");
    try {await expect(assertFreeSchema(pool)).rejects.toThrow('FREE_RUNTIME_MIGRATIONS_REQUIRED');}
    finally {await pool.query("INSERT INTO schema_migrations(name) VALUES('027_mcp_waitlist.up.sql')");}
  });
  it('reports channel unavailability and omits URLs, headers and payloads from request logs',async()=>{
    let logs='';
    const app=buildApp({pool,runtimeReadiness:true,logger:{level:'info',redact:['req','res','err'],stream:{write:line=>{logs+=line;}}}});
    try {
      const response=await app.inject({method:'GET',url:'/ready?credential=private-query',headers:{authorization:'Bearer private-header'}});
      expect(response.statusCode).toBe(503);
      expect(response.json<{checks:{channel:boolean}}>().checks.channel).toBe(false);
      await app.inject({method:'POST',url:'/telegram/webhook',payload:{update_id:1,message:{message_id:1,text:'private-body'}}});
      expect(logs).not.toMatch(/private-query|private-header|private-body/);
    } finally {await app.close();}
  });
});
