import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { EventEmitter } from 'node:events';
import type { WASocket } from '@whiskeysockets/baileys';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppParticipationService, WHATSAPP_CONSENT_VERSION } from '../src/whatsapp/participation.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WhatsAppControlNotices } from '../src/whatsapp/control-notices.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { PrivacyService, digest, type PrivacyVerdict } from '../src/interactions/privacy.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { privacyDestination } from '../src/channels/privacy.js';
import { ChannelSendError, type ChannelSend } from '../src/channels/transport.js';
import { registerInvitationRoutes } from '../src/whatsapp/invitation-routes.js';
import { ChannelIdentityService } from '../src/channels/identities.js';
import { buildApp } from '../src/app.js';
import { DisabledTelegramMessenger } from '../src/telegram/client.js';
import { CallService } from '../src/services/call-service.js';
import { BaileysRuntime } from '../src/whatsapp/baileys/runtime.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Dedicated loopback TEST_DATABASE_URL ending in _test required');
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const user = '771@lid', other = '772@lid';
const fields = ['Synthetic Specialist','Research','Self-declared laboratory experience','synthetic@example.test','+15550000002'];
const token = randomBytes(32).toString('base64url');
const transport = { prepareMessageId: () => `AHB${randomBytes(16).toString('hex').toUpperCase()}`,
  send: vi.fn((input: ChannelSend) => Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! })) };
let pool: DatabasePool, inbox: WhatsAppInbox, controls: WhatsAppControlNotices, invitations: WhatsAppInvitationService, outbox: ChannelOutbox;
let failPrivacy = false;
const inspect = vi.fn<(text: string) => Promise<PrivacyVerdict>>(() => failPrivacy ? Promise.reject(new Error('Synthetic unavailable inspector'))
  : Promise.resolve({ status: 'approved' as const, reasons: [] }));
const privacy = new PrivacyService({ inspect });
beforeAll(async () => { pool = createPool(url); await runMigrations(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE experts,telegram_updates,channel_inbox_events,baileys_accounts,investigations CASCADE');
  await withTransaction(pool, client => bindBaileysAccount(client, account, account.accountJid));
  invitations = new WhatsAppInvitationService(pool, privacy, () => ({ outbox, account }));
  outbox = new ChannelOutbox(pool, transport, privacy, (client, source, terms) => invitations.authorize(client, source, terms), account);
  inbox = new WhatsAppInbox(pool, account.namespace, account, new WhatsAppParticipationService(pool, account, invitations));
  controls = new WhatsAppControlNotices(pool, account, transport);
  failPrivacy = false; inspect.mockClear(); transport.send.mockClear();
  transport.send.mockImplementation(input => Promise.resolve({ state: 'accepted', externalMessageId: input.externalMessageId! }));
});
afterAll(async () => { await pool?.end(); });
async function drain() { for (let n=0;n<100;n++) if (!await inbox.processOne()) return; throw new Error('Inbox did not drain'); }
function event(text: string, reply?: string, sender = user, id = randomUUID()) {
  return normalizeBaileysMessages(account, account.accountJid, { type: 'notify', messages: [{
    key: { id, remoteJid: sender, fromMe: false }, messageTimestamp: Math.floor(Date.now()/1000),
    message: reply ? { extendedTextMessage: { text, contextInfo: { stanzaId: reply, participant: account.accountJid, remoteJid: sender } } }
      : { conversation: text },
  }] });
}
async function send(text: string, reply?: string, sender = user) {
  const result = await inbox.persist(event(text, reply, sender)); await drain();
  for (let n=0;n<20;n++) if (!await controls.dispatchNext()) break;
  return result;
}
async function prompt(sender = user) {
  return (await pool.query<{ external_message_id: string }>(`SELECT n.external_message_id FROM whatsapp_workflow_sessions s
    JOIN whatsapp_control_notices n ON n.id=s.prompt_id WHERE s.business_account_id=$1 AND s.external_user_id=$2`, [account.namespace,sender])).rows[0]?.external_message_id;
}
async function reply(text: string, sender = user) { const id = await prompt(sender); if (!id) throw new Error('Current prompt required'); return send(text,id,sender); }
async function specialist(sender = user) {
  return (await pool.query<{ id: string; identity_id: string; charges: boolean; telegram_user_id: string | null; consent_version: string | null; alias: string }>(
    `SELECT e.*,i.id identity_id,i.consent_version FROM experts e JOIN expert_channel_identities i ON i.expert_id=e.id
    WHERE i.business_account_id=$1 AND i.external_user_id=$2`, [account.namespace,sender])).rows[0]!;
}
async function register(sender = user) {
  await send('REGISTER',undefined,sender);
  for (const field of fields) await reply(field,sender);
  await reply('CONFIRM',sender); return specialist(sender);
}
async function participate(sender = user) {
  const expert = await register(sender);
  await send('CHARGE OFF',undefined,sender); await reply('CONFIRM',sender);
  await send('START',undefined,sender); await reply('CONFIRM',sender); return expert;
}
async function investigation() {
  return (await pool.query<{ id: string }>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
    VALUES($1,$2,'synthetic','Compare approaches','{}','active',5,clock_timestamp()+interval '1 hour') RETURNING id`, [digest(token),randomUUID()])).rows[0]!.id;
}
async function invite() {
  const expert = await participate(), id = await investigation();
  const input = { requestId: randomUUID(), expertId: expert.id, investigationVersion: 1, summary: 'Compare research methods', question: 'Which experimental approach should we use?' };
  const result = await invitations.create(id,input,token);
  const output = (await pool.query<{ id: string; external_message_id: string }>('SELECT id,external_message_id FROM channel_outbox')).rows[0]!;
  await outbox.dispatchOne(output.id);
  const stanza = (await pool.query<{ external_message_id: string }>('SELECT external_message_id FROM channel_outbox WHERE id=$1',[output.id])).rows[0]!.external_message_id;
  return { expert,id,input,result,output,stanza };
}
const lastText = () => transport.send.mock.calls.at(-1)![0].content;

describe('WhatsApp M3 authenticated registration and participation', () => {
  it('composes the real application lifecycle, socket ingress, worker, control dispatcher and owner invitation API with a synthetic socket', async () => {
    const expert = await participate(), id = await investigation();
    const ev = new EventEmitter();
    const socket = { ev, user: { id: account.accountJid }, end: vi.fn().mockResolvedValue(undefined),
      sendMessage: vi.fn((jid: string, _text: unknown, options: {messageId: string}) =>
        Promise.resolve({key:{id:options.messageId,fromMe:true,remoteJid:jid}})) };
    const emit = vi.fn();
    const runtimeModule = await import('../src/whatsapp/baileys/runtime.js');
    const runtime = new BaileysRuntime(pool,account,()=>Promise.resolve({socket:socket as unknown as WASocket,saveCreds:()=>Promise.resolve()}),privacy,emit,undefined,undefined,true);
    const start = vi.spyOn(runtimeModule,'startBaileysRuntime').mockImplementation(async (_pool,_config,_privacy,_emit,_diagnostic,product) => {
      expect(product).toBe(true); await runtime.start(); ev.emit('connection.update',{connection:'open'});
      return {stop:()=>runtime.stop(),healthy:()=>runtime.healthy(),session:runtime.session,outbox:runtime.outbox,account,disconnect:()=>Promise.resolve()};
    });
    const app=buildApp({pool,privacy,whatsapp:{provider:'baileys',authDir:'synthetic-unused-private-directory'}});
    try {
      await app.ready(); await vi.waitFor(()=>expect(runtime.session.status().connection).toBe('connected'));
      ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:randomUUID(),fromMe:false,remoteJid:other},
        messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:'REGISTER'}}]});
      await runtime.session.flushIngress();
      await vi.waitFor(()=>expect(socket.sendMessage).toHaveBeenCalled(),{timeout:5000});
      const response=await app.inject({method:'POST',url:`/investigations/${id}/invitations`,headers:{authorization:`Bearer ${token}`},
        payload:{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach should be used?'}});
      expect(response.statusCode).toBe(200);
      await vi.waitFor(async ()=>expect((await pool.query('SELECT state FROM channel_outbox')).rows).toEqual([{state:'accepted'}]),{timeout:5000});
      expect(socket.sendMessage).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(emit.mock.calls)).not.toMatch(/771@lid|772@lid|Synthetic Specialist|REGISTER/);
      expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
    } finally { await app.close(); start.mockRestore(); await runtime.stop(); }
    expect(socket.end).toHaveBeenCalled();
  });
  it('ignores unrelated personal traffic and begins only from an explicit registration command', async () => {
    expect(await send('Personal conversation')).toMatchObject({ ignored: 1 });
    expect(await send('START')).toMatchObject({ ignored: 1 });
    expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
    await send('/register');
    expect(lastText()).toContain('step 1 of 5'); expect(lastText()).toContain('Reply');
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    expect((await pool.query('SELECT content FROM channel_inbox_events')).rows).toEqual([{ content: null }]);
  });
  it('requires exact current prompts, validates fields, reviews and confirms without a fictitious Telegram identity', async () => {
    await send('REGISTER'); const old = (await prompt())!;
    await reply(fields[0]!); await send(fields[1]!,old);
    expect(lastText()).toContain('latest AskHuman prompt');
    expect((await pool.query('SELECT step FROM whatsapp_workflow_sessions')).rows).toEqual([{ step: 1 }]);
    await reply('Research'); await reply(fields[2]!); await reply('invalid-email');
    expect(lastText()).toContain('Invalid email');
    await reply(fields[3]!); await reply(fields[4]!);
    expect(lastText()).toContain('Review your specialist profile');
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    await send('CONFIRM'); expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    await reply('CONFIRM');
    expect(await specialist()).toMatchObject({ telegram_user_id: null, charges: true, consent_version: null });
    expect((await pool.query('SELECT 1 FROM expert_channel_identities')).rowCount).toBe(1);
    expect((await pool.query('SELECT kind FROM whatsapp_participation_events')).rows).toEqual([{ kind: 'registered' }]);
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
  });
  it('keeps account, fields, draft references and confirmations isolated by sender and namespace', async () => {
    await send('REGISTER'); const current = (await prompt())!;
    expect(await send('Not the owner',current,other)).toMatchObject({ ignored: 1 });
    await send('REGISTER',undefined,other); await reply('Other Specialist',other);
    await reply(fields[0]!); await send('CANCEL');
    expect((await pool.query('SELECT external_user_id,step FROM whatsapp_workflow_sessions')).rows).toEqual([{external_user_id:other,step:1}]);
  });
  it('persists drafts across worker restart, supports back/restart and expires them explicitly', async () => {
    await send('REGISTER'); await reply(fields[0]!);
    inbox = new WhatsAppInbox(pool,account.namespace,account,new WhatsAppParticipationService(pool,account,invitations));
    await send('REGISTER'); expect(lastText()).toContain('step 2');
    await send('BACK'); expect(lastText()).toContain('step 1');
    await send('REGISTER RESTART');
    await pool.query("UPDATE whatsapp_workflow_sessions SET expires_at=clock_timestamp()-interval '1 second'");
    const before = transport.send.mock.calls.length;
    await send('An expired field',await prompt()); expect(transport.send).toHaveBeenCalledTimes(before);
    await invitations.sweep(); expect((await pool.query('SELECT 1 FROM whatsapp_workflow_sessions')).rowCount).toBe(0);
  });
  it('deduplicates concurrent input and prevents two replies to one prompt from advancing two fields', async () => {
    const start = event('REGISTER'); await Promise.all([inbox.persist(start),inbox.persist(start)]); await drain(); await controls.dispatchNext();
    const one = event(fields[0]!,await prompt()); await Promise.all([inbox.persist(one),inbox.persist(one)]);
    await Promise.all([inbox.processOne(),inbox.processOne()]); await controls.dispatchNext();
    expect((await pool.query('SELECT step FROM whatsapp_workflow_sessions')).rows).toEqual([{step:1}]);
    expect((await pool.query('SELECT 1 FROM whatsapp_control_notices')).rowCount).toBe(2);
  });
  it('preserves an existing linked profile, wallet, alias and preferences when updating', async () => {
    const original = await register();
    await pool.query("UPDATE experts SET charges=false,wallet_address='11111111111111111111111111111112' WHERE id=$1",[original.id]);
    await register();
    expect(await specialist()).toMatchObject({ id:original.id,alias:original.alias,charges:false });
    expect((await pool.query('SELECT wallet_address FROM experts')).rows).toEqual([{wallet_address:'11111111111111111111111111111112'}]);
  });
  it('rejects registration of an inactive historical destination without reactivating or duplicating its expert', async () => {
    const original=await register();
    await pool.query('UPDATE expert_channel_identities SET active=false WHERE id=$1',[original.identity_id]);
    await send('REGISTER'); expect(lastText()).toContain('inactive saved identity');
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM whatsapp_workflow_sessions')).rowCount).toBe(0);
    expect((await pool.query('SELECT active FROM expert_channel_identities')).rows).toEqual([{active:false}]);
  });
  it.each([
    {language:'en',start:'START',stop:'STOP'},
    {language:'pt-BR',start:'iniciar',stop:'parar'},
  ] as const)('requires exact opt-in confirmation and rejects stale reviews after pausing invitations in $language', async ({language,start,stop}) => {
    const original = await register();
    await pool.query('UPDATE experts SET interaction_language=$2 WHERE id=$1', [original.id,language]);
    await send('CHARGE OFF'); expect((await specialist()).charges).toBe(true); await reply('CONFIRM');
    expect((await specialist()).charges).toBe(false); expect((await specialist()).consent_version).toBeNull();
    expect((await pool.query('SELECT setting,new_value,telegram_update_id FROM expert_preference_events')).rows)
      .toEqual([{setting:'charges',new_value:'off',telegram_update_id:null}]);
    await send(start); const old = (await prompt())!; expect((await specialist()).consent_version).toBeNull();
    expect(lastText()).toContain('WhatsApp/Meta'); await reply('CONFIRM');
    expect((await specialist()).consent_version).toBe(WHATSAPP_CONSENT_VERSION);
    await send(stop);
    expect(lastText()).toContain(start.toUpperCase());
    await send('CONFIRM',old);
    expect(await specialist()).toMatchObject({id:original.id,charges:false,consent_version:null});
    await send(start); await reply('CONFIRM'); expect((await specialist()).consent_version).toBe(WHATSAPP_CONSENT_VERSION);
  });
  it('does not resend uncertain command responses and can resume with a fresh explicit command', async () => {
    await inbox.persist(event('REGISTER')); await drain();
    transport.send.mockRejectedValueOnce(new ChannelSendError('delivery_unknown'));
    await controls.dispatchNext(); await controls.dispatchNext();
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect((await pool.query('SELECT state,content FROM whatsapp_control_notices')).rows).toEqual([{state:'delivery_unknown',content:null}]);
    await send('REGISTER'); expect(lastText()).toContain('step 1');
  });
  it('records exact control receipts without treating read as confirmation or consent', async () => {
    await send('REGISTER'); const id = (await prompt())!;
    await inbox.persist([{key:'control-read',kind:'status',messageId:id,userId:user,status:'read'}]); await drain();
    expect((await pool.query('SELECT status FROM whatsapp_control_delivery_evidence')).rows).toEqual([{status:'read'}]);
    expect((await pool.query('SELECT step FROM whatsapp_workflow_sessions')).rows).toEqual([{step:0}]);
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
  });
  it('rolls back activation and its audit when its durable confirmation cannot be queued, then recovers the same inbox event', async () => {
    await send('REGISTER'); for (const field of fields) await reply(field);
    await inbox.persist(event('CONFIRM',await prompt()));
    await pool.query(`CREATE FUNCTION synthetic_control_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic queue failure'; END $$;
      CREATE TRIGGER synthetic_control_failure BEFORE INSERT ON whatsapp_control_notices FOR EACH ROW EXECUTE FUNCTION synthetic_control_failure()`);
    try { await expect(inbox.processOne()).rejects.toThrow('synthetic queue failure'); }
    finally { await pool.query('DROP TRIGGER synthetic_control_failure ON whatsapp_control_notices; DROP FUNCTION synthetic_control_failure()'); }
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM whatsapp_participation_events')).rowCount).toBe(0);
    expect((await pool.query('SELECT step FROM whatsapp_workflow_sessions')).rows).toEqual([{step:5}]);
    await drain(); expect(await specialist()).toMatchObject({charges:true,telegram_user_id:null});
  });
  it('keeps profile data and transport identities out of public projections and preserves the unavailable M4 call gate', async () => {
    const expert = await participate(); const app = buildApp({pool,privacy});
    try {
      const context = await app.inject({method:'GET',url:'/consultation-context'});
      const call = await app.inject({method:'POST',url:'/calls',payload:{expertId:expert.id,topic:'Research',question:'What approach should we compare?'}});
      expect(call.statusCode).toBe(503); expect(call.body).toContain('EXPERT_CHANNEL_UNAVAILABLE');
      for (const privateValue of [fields[0]!,fields[2]!,fields[3]!,fields[4]!,user,account.namespace])
        expect(context.body+call.body).not.toContain(privateValue);
      expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
    } finally { await app.close(); }
  });
});

describe('WhatsApp M3 invitation gates and exact acceptance', () => {
  it('creates only an inspected generic idempotent invitation and scopes polling/cancellation to its owner', async () => {
    const {id,input,result,stanza} = await invite();
    expect(result.status).toBe('awaiting_expert_acceptance'); expect(result).not.toHaveProperty('callId');
    expect(lastText()).toContain('A new AskHuman consultation'); expect(lastText()).not.toContain(input.question);
    expect(await invitations.create(id,input,token)).toEqual(result);
    await expect(invitations.create(id,{...input,question:'Different terms?'},token)).rejects.toMatchObject({code:'IDEMPOTENCY_CONFLICT'});
    const badToken = randomBytes(32).toString('base64url');
    await expect(invitations.get(id,result.invitationId,badToken)).rejects.toMatchObject({code:'INVESTIGATION_NOT_FOUND'});
    await expect(invitations.cancel(id,result.invitationId,badToken)).rejects.toMatchObject({code:'INVESTIGATION_NOT_FOUND'});
    await send('ACCEPT'); expect((await invitations.get(id,result.invitationId,token)).status).toBe('awaiting_expert_acceptance');
    await send('Please proceed',stanza); expect((await invitations.get(id,result.invitationId,token)).status).toBe('awaiting_expert_acceptance');
    await send('ACCEPT',stanza); expect((await invitations.get(id,result.invitationId,token)).status).toBe('accepted');
    await send('ACCEPT',stanza); expect((await pool.query('SELECT 1 FROM whatsapp_invitations WHERE accepted_event_id IS NOT NULL')).rowCount).toBe(1);
    for (const table of ['calls','messages','call_escrows']) expect((await pool.query(`SELECT 1 FROM ${table}`)).rowCount).toBe(0);
  });
  it.each(['STOP','CANCEL'])('cancels pending invitation output with %s and retains charging/history', async command => {
    const expert = await participate(), id = await investigation();
    const result = await invitations.create(id,{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach is suitable?'},token);
    await send(command); await outbox.dispatchNext();
    expect((await invitations.get(id,result.invitationId,token)).status).toBe('cancelled');
    expect((await pool.query('SELECT state FROM channel_outbox')).rows).toEqual([{state:'cancelled'}]);
    expect((await specialist()).charges).toBe(false);
  });
  it.each(['expired','version','paused','charge','consent'])('revalidates %s at acceptance and creates no consultation', async mutation => {
    const {id,result,stanza,expert} = await invite();
    if (mutation==='expired') await pool.query("UPDATE whatsapp_invitations SET expires_at=clock_timestamp()-interval '1 second'");
    if (mutation==='version') await pool.query('UPDATE investigations SET version=version+1 WHERE id=$1',[id]);
    if (mutation==='paused') await pool.query("UPDATE investigations SET state='paused' WHERE id=$1",[id]);
    if (mutation==='charge') await pool.query('UPDATE experts SET charges=true WHERE id=$1',[expert.id]);
    if (mutation==='consent') await send('STOP');
    await send('ACCEPT',stanza);
    expect((await invitations.get(id,result.invitationId,token)).status).not.toBe('accepted');
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
  });
  it('fails closed on missing contextual inspection at create, dispatch and acceptance without retrying transport', async () => {
    const expert = await participate(), id = await investigation();
    const input = {requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which method should be chosen?'};
    failPrivacy = true;
    await expect(invitations.create(id,input,token)).rejects.toMatchObject({code:'PRIVACY_CHECK_UNAVAILABLE'});
    expect((await pool.query('SELECT 1 FROM whatsapp_invitations')).rowCount).toBe(0);
    failPrivacy = false; const result = await invitations.create(id,input,token);
    const output = (await pool.query<{id:string}>('SELECT id FROM channel_outbox')).rows[0]!;
    failPrivacy = true; await expect(outbox.dispatchOne(output.id)).rejects.toMatchObject({code:'PRIVACY_CHECK_UNAVAILABLE'});
    failPrivacy = false; await outbox.dispatchOne(output.id);
    const stanza = (await pool.query<{external_message_id:string}>('SELECT external_message_id FROM channel_outbox')).rows[0]!.external_message_id;
    failPrivacy = true; await send('ACCEPT',stanza);
    expect((await invitations.get(id,result.invitationId,token)).status).toBe('awaiting_expert_acceptance');
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
  });
  it('rejects foreign chat/author and unknown invitation IDs rather than accepting the latest invitation', async () => {
    const {id,result,stanza} = await invite(); await participate(other);
    await send('ACCEPT',stanza,other); await send('ACCEPT',transport.prepareMessageId());
    const wrong = event('ACCEPT',stanza); wrong[0]!.replyAuthorJid='999@lid'; await inbox.persist(wrong); await drain();
    expect((await invitations.get(id,result.invitationId,token)).status).toBe('awaiting_expert_acceptance');
  });
  it('serializes concurrent invitation creation and excludes calls on another linked channel', async () => {
    const expert = await participate(); const id = await investigation();
    const input = {requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach should we use?'};
    const outcomes = await Promise.allSettled([invitations.create(id,input,token),invitations.create(id,{...input,requestId:randomUUID()},token)]);
    expect(outcomes.filter(r=>r.status==='fulfilled')).toHaveLength(1);
    // Real legacy identity on the same expert, never a fictitious ID for onboarding.
    await pool.query('UPDATE experts SET telegram_user_id=123456,preferred_channel=\'telegram\' WHERE id=$1',[expert.id]);
    const calls = new CallService(pool,new DisabledTelegramMessenger(),undefined,undefined,privacy);
    await expect(calls.createCall({expertId:expert.id,question:'What should we compare?',topic:'Research'})).rejects.toMatchObject({code:'EXPERT_HAS_OPEN_CALL'});
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
  });
  it('keeps send certainty and exact early acceptance across restart; never resends an uncertain invitation', async () => {
    const expert = await participate(), id = await investigation();
    const result = await invitations.create(id,{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which method is suitable?'},token);
    transport.send.mockImplementationOnce(async input => {
      const persisted = (await pool.query<{external_message_id:string;state:string}>('SELECT external_message_id,state FROM channel_outbox')).rows[0]!;
      expect(persisted).toEqual({external_message_id:input.externalMessageId,state:'sending'});
      await inbox.persist(event('ACCEPT',input.externalMessageId));
      throw new ChannelSendError('delivery_unknown');
    });
    await outbox.dispatchNext(); await drain();
    outbox = new ChannelOutbox(pool,transport,privacy,(client,key,terms)=>invitations.authorize(client,key,terms),account);
    await outbox.recoverInterrupted(); const before=transport.send.mock.calls.length; await outbox.dispatchNext();
    expect(transport.send).toHaveBeenCalledTimes(before);
    expect((await invitations.get(id,result.invitationId,token)).status).toBe('accepted');
  });
  it('prevents arbitrary source, destination/content/purpose substitution even with a synthetic approving reviewer', async () => {
    const {expert,result} = await invite();
    await expect(outbox.enqueueText({identityId:expert.identity_id,sourceKey:'arbitrary',operationKey:randomUUID(),purpose:'notice',content:'Unrequested text'}))
      .rejects.toMatchObject({code:'BAILEYS_DOMAIN_WORKFLOW_NOT_ENABLED'});
    await expect(outbox.enqueueText({identityId:expert.identity_id,sourceKey:`whatsapp-invitation:${result.invitationId}`,operationKey:randomUUID(),purpose:'question',content:'Changed content'}))
      .rejects.toMatchObject({code:'WHATSAPP_INVITATION_INVALID'});
  });
  it('binds exact contextual content and route without disclosing private provider identifiers to the reviewer', async () => {
    const {result}=await invite();
    const inspected=inspect.mock.calls.map(([text])=>text).filter(text=>text.includes(result.invitationId));
    const destinationBinding=privacyDestination({channel:'whatsapp',businessAccountId:account.namespace,externalUserId:user});
    expect(inspected.length).toBeGreaterThanOrEqual(3);
    expect(inspected.some(text=>(JSON.parse(text) as Record<string,unknown>).purpose==='unpaid-consultation-question')).toBe(true);
    for (const text of inspected) {
      expect((JSON.parse(text) as Record<string,unknown>).destinationBinding).toEqual(destinationBinding);
      expect(text).not.toContain(account.namespace);
      expect(text).not.toContain(user);
    }
  });
  it('revalidates exact question binding and ignores the legacy investigation round quota', async () => {
    const {id,result,expert,stanza}=await invite();
    await pool.query("UPDATE whatsapp_invitations SET question='Changed unreviewed question' WHERE id=$1",[result.invitationId]);
    await send('ACCEPT',stanza); expect((await invitations.get(id,result.invitationId,token)).status).toBe('invalidated');
    await pool.query('UPDATE investigations SET max_rounds=1 WHERE id=$1',[id]);
    await invitations.create(id,{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach should we compare?'},token);
    const second=await participate(other);
    const next=await invitations.create(id,{requestId:randomUUID(),expertId:second.id,investigationVersion:1,summary:'Compare research methods',question:'Which method should we compare?'},token);
    expect(next.status).toBe('awaiting_expert_acceptance');
    expect((await pool.query("SELECT 1 FROM whatsapp_invitations WHERE state='pending'")).rowCount).toBe(2);
  });
  it('sweeps a superseded consent generation so its pending output cannot block the next invitation', async () => {
    const expert=await participate(), id=await investigation();
    const first=await invitations.create(id,{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach should we compare?'},token);
    await send('START'); await reply('CONFIRM'); await invitations.sweep();
    expect((await invitations.get(id,first.invitationId,token)).status).toBe('invalidated');
    expect((await pool.query('SELECT state FROM channel_outbox')).rows).toEqual([{state:'cancelled'}]);
    const next=await invitations.create(id,{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which method should we compare?'},token);
    await outbox.dispatchNext(); expect((await invitations.get(id,next.invitationId,token)).status).toBe('awaiting_expert_acceptance');
    expect((await pool.query("SELECT 1 FROM channel_outbox WHERE state='accepted'")).rowCount).toBe(1);
  });
  it('serves owner-scoped invitation routes and rejects invalid input without leaking private IDs', async () => {
    const expert = await participate(), id = await investigation();
    const app = buildApp({pool,privacy});
    // A separately constructed local app can test the real routes with the synthetic runtime.
    const { default: Fastify } = await import('fastify'); const routes = Fastify(); registerInvitationRoutes(routes,invitations);
    try {
      const disabled = await app.inject({method:'POST',url:`/investigations/${id}/invitations`,headers:{authorization:`Bearer ${token}`},
        payload:{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach?'}});
      expect(disabled.statusCode).toBe(503);
      const response = await routes.inject({method:'POST',url:`/investigations/${id}/invitations`,headers:{authorization:`Bearer ${token}`},
        payload:{requestId:randomUUID(),expertId:expert.id,investigationVersion:1,summary:'Compare research methods',question:'Which approach?'}});
      expect(response.statusCode).toBe(200); expect(response.json()).toHaveProperty('invitationId');
      for (const value of [user,account.namespace,expert.identity_id,fields[0]!]) expect(response.body).not.toContain(value);
      const bad = await routes.inject({method:'POST',url:`/investigations/${id}/invitations`,payload:{destination:user}}); expect(bad.statusCode).toBe(400);
    } finally { await routes.close(); await app.close(); }
  });
  it('preserves authenticated existing-account link claims without granting participation', async () => {
    await pool.query("INSERT INTO experts(telegram_user_id,name,specialty) VALUES(444444,'Synthetic Existing','Research')");
    const identities = new ChannelIdentityService(pool);
    const source={channel:'telegram' as const,businessAccountId:'legacy',externalUserId:'444444'};
    const pending=await identities.beginLink(source);
    await send(`LINK ${pending.code}`);
    const review=await identities.reviewLink(source,pending.challengeId); await identities.confirmLink(source,pending.challengeId,review.confirmationDigest);
    expect((await specialist()).consent_version).toBeNull();
    expect((await pool.query('SELECT content,link_code_hash FROM channel_inbox_events')).rows[0]).toEqual({content:null,link_code_hash:digest(pending.code)});
  });
  it('round-trips empty migration 024 and refuses evidence-destroying rollback', async () => {
    const down=await readFile(new URL('../src/db/migrations/024_whatsapp_onboarding.down.sql',import.meta.url),'utf8');
    const up=await readFile(new URL('../src/db/migrations/024_whatsapp_onboarding.up.sql',import.meta.url),'utf8');
    const client=await pool.connect();
    const dependentDown=await readFile(new URL('../src/db/migrations/025_whatsapp_consultations.down.sql',import.meta.url),'utf8');
    try { await client.query('BEGIN'); await client.query(dependentDown); await client.query(down); await client.query(up); await client.query('ROLLBACK');
      await send('REGISTER'); await client.query('BEGIN'); await expect(client.query(down)).rejects.toThrow('Retain WhatsApp onboarding');
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});
