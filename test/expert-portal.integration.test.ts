import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_IDENTITY_ROLE, FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, assertAccountDatabaseRole, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { buildAccountAssets } from '../src/accounts/build.js';
import { ChannelOutbox } from '../src/channels/outbox.js';
import { createFreeApiDomain } from '../src/runtime/free-api.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import { BaileysLinkInbox } from '../src/whatsapp/baileys/link-inbox.js';
import { WhatsAppConsultationService } from '../src/whatsapp/consultations.js';
import { WhatsAppControlNotices } from '../src/whatsapp/control-notices.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { WhatsAppInvitationService } from '../src/whatsapp/invitations.js';
import { WHATSAPP_CONSENT_VERSION, WhatsAppParticipationService } from '../src/whatsapp/participation.js';
import { digest } from '../src/interactions/privacy.js';
import type { ChannelSend } from '../src/channels/transport.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { CapturingMailer, TEST_SUPPORT_EMAIL, TEST_WHATSAPP_NUMBER, freshAddress, postJson, signInWithLink, startPortal, type RunningPortal } from './helpers/portal-server.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback EXPERT PORTAL TEST_DATABASE_URL ending in _test required');

const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
const token = 'synthetic_m215_owner_token_01234567890123456789012';
const operatingClock = () => new Date('2026-11-12T15:00:00Z');
const NUMBER = '5511999991234@s.whatsapp.net', OTHER_NUMBER = '5511988885678@s.whatsapp.net', CHAT_NUMBER = '771@lid';
const profile = { name: 'Dr. Synthetic Specialist', specialty: 'Research methods', education: 'PhD in synthetic studies (self-declared)',
  email: 'specialist@example.test', phone: '+55 11 99999-1234', linkedin: 'https://www.linkedin.com/in/synthetic-specialist/' };

let owner: DatabasePool, portalPool: DatabasePool, apiPool: DatabasePool, workerPool: DatabasePool;
let portal: RunningPortal;
let mailer: CapturingMailer;
let assetsDirectory: string;
const sends: ChannelSend[] = [];
const transport = { prepareMessageId: () => `AHB${randomBytes(16).toString('hex').toUpperCase()}`,
  send: vi.fn((input: ChannelSend) => { sends.push(input); return Promise.resolve({ state: 'accepted' as const, externalMessageId: input.externalMessageId! }); }) };
let inbox: WhatsAppInbox, controls: WhatsAppControlNotices, outbox: ChannelOutbox, invitations: WhatsAppInvitationService;
let consultations: WhatsAppConsultationService;

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const roleUrl = async (role: string) => {
  const password = randomBytes(32).toString('hex');
  await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
  const connection = new URL(url); connection.username = role; connection.password = password;
  return connection.toString();
};
// A pool error (a dropped connection at shutdown) must never reach the output: it can carry the connection string.
const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };

beforeAll(async () => {
  owner = track(createPool(url));
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  await installFreeDatabaseRoles(owner);
  portalPool = track(createPool(await roleUrl(PORTAL_ROLE)));
  apiPool = track(createPool(await roleUrl(FREE_API_ROLE)));
  workerPool = track(createPool(await roleUrl(FREE_WORKER_ROLE)));
  assetsDirectory = await mkdtemp(join(tmpdir(), 'askhuman-expert-assets-'));
  await buildAccountAssets(assetsDirectory);
  mailer = new CapturingMailer();
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  portal = await startPortal({ pool: portalPool, mailer, assets: pathToFileURL(`${assetsDirectory}/`) });
}, 120_000);
afterAll(async () => {
  await portal?.close();
  await Promise.all([portalPool?.end(), apiPool?.end(), workerPool?.end(), owner?.end()]);
  if (assetsDirectory) await rm(assetsDirectory, { recursive: true, force: true });
});
beforeEach(async () => {
  await owner.query('TRUNCATE "user","verification","rateLimit",public_request_limits,experts,investigations,baileys_accounts,channel_inbox_events CASCADE');
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
  sends.length = 0; transport.send.mockClear();
  invitations = new WhatsAppInvitationService(workerPool, syntheticPrivacy, () => ({ outbox, account }));
  consultations = new WhatsAppConsultationService(workerPool, account, invitations, () => outbox, syntheticPrivacy);
  outbox = new ChannelOutbox(workerPool, transport, syntheticPrivacy, (client, key, terms) => key.startsWith('whatsapp-invitation:')
    ? invitations.authorize(client, key, terms) : consultations.authorize(client, key, terms), account,
  (client, key) => consultations.claimed(client, key), (client, key) => consultations.lockOutput(client, key));
  inbox = new WhatsAppInbox(workerPool, account.namespace, account, new WhatsAppParticipationService(workerPool, account, invitations));
  controls = new WhatsAppControlNotices(workerPool, account, transport);
}, 60_000);

// ---------------------------------------------------------------- the worker side: authenticated WhatsApp events
async function drain() { for (let n = 0; n < 100; n++) if (!await inbox.processOne()) return; throw new Error('Inbox did not drain'); }
function waEvent(sender: string, text: string, reply?: string) {
  return normalizeBaileysMessages(account, account.accountJid, { type: 'notify', messages: [{
    key: { id: randomUUID(), remoteJid: sender, fromMe: false }, messageTimestamp: Math.floor(Date.now() / 1000),
    message: reply ? { extendedTextMessage: { text, contextInfo: { stanzaId: reply, participant: account.accountJid, remoteJid: sender } } } : { conversation: text },
  }] });
}
/** What the real socket does for an inbound message: persist the authenticated event, then the worker processes it. */
async function arrive(sender: string, text: string, reply?: string) {
  const result = await inbox.persist(waEvent(sender, text, reply)); await drain();
  for (let n = 0; n < 20; n++) if (!await controls.dispatchNext()) break;
  return result;
}
const lastReply = (sender: string): string => transport.send.mock.calls.filter(call => call[0].destination.externalUserId === sender).at(-1)?.[0].content ?? '';

// ---------------------------------------------------------------- the web side: a signed-in person
type Person = { email: string; cookie: string; userId: string };
async function person(email: string): Promise<Person> {
  const { cookie } = await signInWithLink(portal, mailer, email, '/expert');
  const userId = (await owner.query<{ id: string }>('SELECT id FROM "user" WHERE email=$1', [email])).rows[0]!.id;
  return { email, cookie, userId };
}
const get = (path: string, cookie?: string) => fetch(`${portal.origin}${path}`, { redirect: 'manual', headers: { 'x-real-ip': freshAddress(), ...(cookie ? { cookie } : {}) } });
const act = (path: string, who: Person, payload: unknown = {}) => postJson(portal.origin, path, payload, { cookie: who.cookie });
const page = async (path: string, who: Person) => (await get(path, who.cookie)).text();
async function requestCode(who: Person): Promise<string> {
  const response = await act('/expert/link', who);
  expect(response.status).toBe(201);
  return ((await response.json()) as { message: string }).message;
}
/** The whole link as a person lives it: the portal gives a code, the number sends it on WhatsApp, the worker links it. */
async function link(who: Person, sender = NUMBER) {
  const message = await requestCode(who);
  expect(await arrive(sender, message)).toMatchObject({ received: 1 });
  return message;
}
const expertOf = async (who: Person) => (await owner.query<{ id: string; name: string; review_status: string; charges: boolean; preferred_channel: string }>(
  `SELECT e.* FROM experts e JOIN expert_accounts a ON a.expert_id=e.id WHERE a.user_id=$1`, [who.userId])).rows[0];
const count = async (sql: string, parameters: unknown[] = []) => Number((await owner.query<{ n: string }>(sql, parameters)).rows[0]!.n);
const eligible = async (expertId: string) => (await owner.query<{ ok: boolean }>('SELECT expert_is_eligible($1,$2) AS ok', [expertId, account.namespace])).rows[0]!.ok;

/** A fully onboarded specialist through the portal: link, profile, and the terms with the free participation in one step. */
async function onboard(who: Person, sender = NUMBER) {
  await link(who, sender);
  expect((await act('/expert/profile', who, profile)).status).toBe(200);
  expect((await act('/expert/participation', who, { version: WHATSAPP_CONSENT_VERSION })).status).toBe(200);
  return (await expertOf(who))!;
}

/** A specialist already complete in the database, for the eligibility matrix (no web account involved). */
async function seedEligible(jid = '15550000002@s.whatsapp.net', namespace = account.namespace) {
  const expert = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at)
    VALUES('Synthetic Specialist','Research',false,'whatsapp','Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id`)).rows[0]!.id;
  const identity = (await owner.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
    VALUES($1,'whatsapp',$2,$3,clock_timestamp(),$4) RETURNING id`, [expert, namespace, jid, WHATSAPP_CONSENT_VERSION])).rows[0]!.id;
  await owner.query(`INSERT INTO whatsapp_participation_events(identity_id,kind,policy,origin) VALUES($1,'opt_in',$2,'web')`, [identity, WHATSAPP_CONSENT_VERSION]);
  return { expert, identity };
}

describe('M21.5.1 migration 032 and the eligibility function', () => {
  it('lets only the roles that need it execute the eligibility functions', async () => {
    const may = async (role: string, fn: string) => (await owner.query<{ ok: boolean }>('SELECT has_function_privilege($1,$2,$3) AS ok', [role, fn, 'EXECUTE'])).rows[0]!.ok;
    for (const fn of ['expert_is_eligible(uuid,text)', 'expert_can_participate(uuid,text)']) {
      expect(await may(PORTAL_ROLE, fn)).toBe(true);
      expect(await may(FREE_API_ROLE, fn)).toBe(true);
      expect(await may(FREE_WORKER_ROLE, fn)).toBe(true);
      expect(await may(FREE_IDENTITY_ROLE, fn)).toBe(false);
      expect(await may('public', fn)).toBe(false);
    }
  });

  it('keeps review events append-only: no update and no delete, even for the table owner', async () => {
    const { expert } = await seedEligible();
    await owner.query(`INSERT INTO expert_review_events(expert_id,kind,actor) VALUES($1,'submitted','expert')`, [expert]);
    await expect(owner.query(`UPDATE expert_review_events SET kind='approved'`)).rejects.toThrow('append-only');
    await expect(owner.query('DELETE FROM expert_review_events')).rejects.toThrow('append-only');
    expect(await count('SELECT count(*) AS n FROM expert_review_events')).toBe(1);
  });

  it('gives every specialist, including one registered through the chat, the status pending_review and no pause', async () => {
    const { expert } = await seedEligible();
    expect((await owner.query('SELECT review_status,review_note,self_paused_at FROM experts WHERE id=$1', [expert])).rows[0])
      .toEqual({ review_status: 'pending_review', review_note: null, self_paused_at: null });
    await expect(owner.query(`UPDATE experts SET review_status='archived' WHERE id=$1`, [expert])).rejects.toMatchObject({ code: '23514' });
  });

  it('bounds the link challenge: one open code per account, a hash only, five attempts, consistent outcomes', async () => {
    const alice = await person('alice@example.org');
    const hash = sha256('a-code');
    await owner.query(`INSERT INTO expert_web_link_challenges(user_id,code_hash,account_hint) VALUES($1,$2,'a•••@example.org')`, [alice.userId, hash]);
    await expect(owner.query(`INSERT INTO expert_web_link_challenges(user_id,code_hash,account_hint) VALUES($1,$2,'x')`, [alice.userId, sha256('second')]))
      .rejects.toMatchObject({ code: '23505' });
    await expect(owner.query(`INSERT INTO expert_web_link_challenges(user_id,code_hash,account_hint,state) VALUES($1,'plain-code','x','revoked')`, [alice.userId]))
      .rejects.toMatchObject({ code: '23514' });
    await expect(owner.query('UPDATE expert_web_link_challenges SET attempts=6')).rejects.toMatchObject({ code: '23514' });
    await expect(owner.query(`UPDATE expert_web_link_challenges SET state='consumed'`)).rejects.toMatchObject({ code: '23514' });
    expect((await owner.query<{ minutes: number }>(`SELECT round(extract(epoch FROM expires_at-created_at)/60)::int AS minutes FROM expert_web_link_challenges`)).rows[0]!.minutes).toBe(10);
  });
});

describe('M21.5.3 linking the WhatsApp number from the web', () => {
  it('creates the specialist and the identity when the number has no registration, and tells the sender', async () => {
    const alice = await person('alice@example.org');
    const issued = await act('/expert/link', alice);
    expect(issued.status).toBe(201);
    const { message, url: whatsapp, expiresAt } = await issued.json() as { message: string; url: string; expiresAt: string };
    expect(message).toMatch(/^LINK [A-Za-z0-9_-]{32}$/);
    // The portal opens WhatsApp on the configured number with the code already typed, and the code lives ten minutes.
    expect(whatsapp).toBe(`https://wa.me/${TEST_WHATSAPP_NUMBER.slice(1)}?text=LINK%20${message.slice(5)}`);
    expect(Date.parse(expiresAt) - Date.now()).toBeGreaterThan(9 * 60_000);
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(10 * 60_000);
    const pending = await page('/expert', alice);
    expect(pending).toContain('Waiting for your message');
    expect(pending).toContain(`data-number="${TEST_WHATSAPP_NUMBER}"`);
    expect(pending).not.toContain(message.slice(5));
    expect(await owner.query('SELECT 1 FROM experts')).toHaveProperty('rowCount', 0);

    expect(await arrive(NUMBER, message)).toMatchObject({ received: 1 });
    const created = (await expertOf(alice))!;
    expect(created).toMatchObject({ review_status: 'pending_review', charges: true, preferred_channel: 'whatsapp' });
    expect((await owner.query('SELECT channel,business_account_id,external_user_id,active,invitation_consent_at FROM expert_channel_identities WHERE expert_id=$1', [created.id])).rows)
      .toEqual([{ channel: 'whatsapp', business_account_id: account.namespace, external_user_id: NUMBER, active: true, invitation_consent_at: null }]);
    expect((await owner.query('SELECT state,outcome,expert_id,attempts,destination_user_id FROM expert_web_link_challenges')).rows)
      .toEqual([{ state: 'consumed', outcome: 'linked', expert_id: created.id, attempts: 1, destination_user_id: NUMBER }]);
    expect((await owner.query('SELECT kind,actor FROM expert_review_events WHERE expert_id=$1', [created.id])).rows).toEqual([{ kind: 'linked', actor: 'expert' }]);
    expect(lastReply(NUMBER)).toContain('now linked to the AskHuman web account a•••@example.org');
    expect(await eligible(created.id)).toBe(false);
    const linked = await page('/expert', alice);
    expect(linked).toContain('WhatsApp linked <span class="micro">(••••1234)</span>');
    expect(linked).not.toContain(NUMBER);
    // Nothing in the database keeps the code, only its hash.
    expect(JSON.stringify((await owner.query('SELECT * FROM expert_web_link_challenges')).rows)).not.toContain(message.slice(5));
    expect(JSON.stringify((await owner.query('SELECT content,link_code_hash FROM channel_inbox_events')).rows)).not.toContain(message.slice(5));
    expect((await owner.query<{ code_hash: string }>('SELECT code_hash FROM expert_web_link_challenges')).rows[0]!.code_hash).toBe(digest(message.slice(5)));
  });

  it('claims the registration the person already made on the chat, without merging or changing it', async () => {
    const { expert } = await seedEligible(NUMBER);
    await owner.query(`UPDATE experts SET name='Chat Name',education='Chat education',phone='+5511999991234' WHERE id=$1`, [expert]);
    const alice = await person('alice@example.org');
    await link(alice, NUMBER);
    expect((await owner.query('SELECT expert_id FROM expert_accounts WHERE user_id=$1', [alice.userId])).rows).toEqual([{ expert_id: expert }]);
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(1);
    expect((await owner.query('SELECT name,education,charges,review_status FROM experts WHERE id=$1', [expert])).rows[0])
      .toEqual({ name: 'Chat Name', education: 'Chat education', charges: false, review_status: 'pending_review' });
    expect((await owner.query('SELECT outcome FROM expert_web_link_challenges')).rows).toEqual([{ outcome: 'claimed' }]);
    expect((await owner.query('SELECT kind FROM expert_review_events WHERE expert_id=$1', [expert])).rows).toEqual([{ kind: 'claimed' }]);
    expect(lastReply(NUMBER)).toContain('existing AskHuman specialist registration is now linked');
    expect(lastReply(NUMBER)).toContain('were not changed');
    // The profile, the terms and the free mode were already done on the chat: the checklist shows them as done.
    const html = await page('/expert', alice);
    expect(html).toContain('Available for invitations');
    expect(html).not.toContain('id="activation"');
    expect(await eligible(expert)).toBe(true);
  });

  it('refuses a number that is already linked to another web account, says so and changes nothing', async () => {
    const bob = await person('bob@example.org');
    await link(bob, NUMBER);
    const bobExpert = (await expertOf(bob))!;
    const alice = await person('alice@example.org');
    const message = await requestCode(alice);
    expect(await arrive(NUMBER, message)).toMatchObject({ received: 1 });
    expect(await expertOf(alice)).toBeUndefined();
    expect((await owner.query('SELECT state,outcome,conflict_code FROM expert_web_link_challenges WHERE user_id=$1', [alice.userId])).rows)
      .toEqual([{ state: 'revoked', outcome: 'conflict', conflict_code: 'number_linked_elsewhere' }]);
    expect(lastReply(NUMBER)).toContain('already linked to another AskHuman web account. Nothing was changed.');
    expect((await owner.query('SELECT user_id FROM expert_accounts WHERE expert_id=$1', [bobExpert.id])).rows).toEqual([{ user_id: bob.userId }]);
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(1);
    const html = await page('/expert', alice);
    expect(html).toContain('already linked to another AskHuman account');
    expect(html).toContain('role="alert"');
    // The refused code is spent: it cannot be tried again from another number either.
    expect(await arrive(OTHER_NUMBER, message)).toMatchObject({ received: 0, ignored: 1 });
    expect(await count('SELECT count(*) AS n FROM expert_channel_identities')).toBe(1);
  });

  it('refuses a destination whose saved identity is inactive and an account that is already linked', async () => {
    const { expert, identity } = await seedEligible(CHAT_NUMBER);
    await owner.query('UPDATE expert_channel_identities SET active=false WHERE id=$1', [identity]);
    const alice = await person('alice@example.org');
    await arrive(CHAT_NUMBER, await requestCode(alice));
    expect((await owner.query('SELECT conflict_code FROM expert_web_link_challenges')).rows).toEqual([{ conflict_code: 'identity_inactive' }]);
    expect(lastReply(CHAT_NUMBER)).toContain('inactive saved identity');
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(1);

    // A code that outlived the link of its own account (a race the portal itself refuses) is refused by the worker.
    const bob = await person('bob@example.org');
    await link(bob, NUMBER);
    await owner.query(`INSERT INTO expert_web_link_challenges(user_id,code_hash,account_hint) VALUES($1,$2,'b•••@example.org')`, [bob.userId, digest('b'.repeat(32))]);
    await arrive(OTHER_NUMBER, `LINK ${'b'.repeat(32)}`);
    expect((await owner.query(`SELECT conflict_code FROM expert_web_link_challenges WHERE user_id=$1 AND state='revoked'`, [bob.userId])).rows).toEqual([{ conflict_code: 'account_already_linked' }]);
    expect(lastReply(OTHER_NUMBER)).toContain('already linked to a specialist');
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(1);
    expect(expert).toBeTruthy();
  });

  it('shows an explicit unavailability when the code expires unclaimed or the worker is absent', async () => {
    const alice = await person('alice@example.org');
    const message = await requestCode(alice);
    // The worker is absent: nothing arrives, and the code simply runs out.
    await owner.query(`UPDATE expert_web_link_challenges SET expires_at=clock_timestamp()-interval '1 second'`);
    const html = await page('/expert', alice);
    expect(html).toContain('We did not receive your code before it expired');
    expect(html).toContain('may be unavailable right now');
    expect(html).toContain(`mailto:${TEST_SUPPORT_EMAIL}`);
    expect(html).toMatch(/<p class="callout warn" role="alert">We did not receive your code/);
    expect(html).toContain('Get a new code');
    expect(await arrive(NUMBER, message)).toMatchObject({ received: 1 });
    expect(lastReply(NUMBER)).toContain('generate a new code between 09:00 and 21:00');
    expect(lastReply(NUMBER)).toContain('https://www.useaskhuman.com/expert');
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(0);
    // Asking again works: the expired code is revoked and a new one waits.
    const second = await requestCode(alice);
    expect(second).not.toBe(message);
    expect(await page('/expert', alice)).toContain('Waiting for your message');
    expect((await owner.query('SELECT state FROM expert_web_link_challenges ORDER BY created_at')).rows).toEqual([{ state: 'revoked' }, { state: 'pending' }]);
  });

  it('recovers an offline LINK after failed persistence and restart, gives guidance once, and keeps the code expired', async () => {
    const alice = await person('alice@example.org');
    const message = await requestCode(alice);
    const timestamp = Math.floor(Date.now() / 1000);
    const offline = (id: string, content: string) => ({ key: { id, remoteJid: NUMBER, fromMe: false },
      messageTimestamp: timestamp, message: { conversation: content } });
    const events = normalizeBaileysMessages(account, account.accountJid, { type: 'append', messages: [
      offline('real-link', message), offline('unrelated', 'Private message'), offline('unknown-link', `LINK ${'A'.repeat(32)}`),
    ] }, undefined, true);
    expect(events.map(event => event.messageId)).toEqual(['real-link', 'unknown-link']);
    const dir = await mkdtemp(join(tmpdir(), 'askhuman-link-recovery-'));
    try {
      const original = new BaileysLinkInbox(dir, account.namespace);
      await original.initialize();
      await original.stage(events);
      const [folder] = await readdir(dir);
      const files = await readdir(join(dir, folder!));
      expect(files).toHaveLength(2);
      for (const file of files) expect(await readFile(join(dir, folder!, file), 'utf8')).not.toContain(message.slice(5));
      await expect(original.drain(() => Promise.reject(new Error('Database unavailable')))).rejects.toThrow('Database unavailable');
      expect(await readdir(join(dir, folder!))).toEqual(files);
      await owner.query(`UPDATE expert_web_link_challenges SET expires_at=clock_timestamp()-interval '1 second'`);
      const restarted = new BaileysLinkInbox(dir, account.namespace);
      await restarted.initialize();
      await restarted.drain(entry => inbox.persistStagedLink(entry));
      await restarted.stage(events);
      await restarted.drain(entry => inbox.persistStagedLink(entry));
      await drain();
      expect(await controls.dispatchNext()).toBe(true);
      expect(await controls.dispatchNext()).toBe(false);
      expect(lastReply(NUMBER)).toContain('send the full LINK message within 10 minutes');
      expect((await owner.query('SELECT reason,content FROM channel_inbox_events')).rows).toEqual([{ reason: 'link_rejected', content: null }]);
      expect(await expertOf(alice)).toBeUndefined();
      expect(await readdir(join(dir, folder!))).toEqual([]);
      const fresh = await requestCode(alice);
      await restarted.stage(waEvent(NUMBER, fresh));
      await restarted.drain(entry => inbox.persistStagedLink(entry));
      await drain();
      expect(await controls.dispatchNext()).toBe(true);
      expect(lastReply(NUMBER)).toContain('Return to the portal to finish your profile');
      expect(await expertOf(alice)).toBeDefined();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('refuses a code that expires between its arrival and its processing, and links nothing', async () => {
    const alice = await person('alice@example.org');
    const message = await requestCode(alice);
    expect(await inbox.persist(waEvent(NUMBER, message))).toMatchObject({ received: 1 });
    await owner.query(`UPDATE expert_web_link_challenges SET expires_at=clock_timestamp()-interval '1 second'`);
    await drain();
    expect((await owner.query('SELECT state FROM expert_web_link_challenges')).rows).toEqual([{ state: 'pending' }]);
    expect((await owner.query('SELECT reason FROM channel_inbox_events')).rows).toEqual([{ reason: 'link_rejected' }]);
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(0);
    expect((await owner.query<{ content: string }>('SELECT content FROM whatsapp_control_notices')).rows[0]!.content).toContain('invalid, expired or already used');
  });

  it('uses a code once: a repeat from the same number is answered without changes, any other use is refused', async () => {
    const alice = await person('alice@example.org');
    const message = await link(alice, NUMBER);
    const linked = (await expertOf(alice))!;
    expect(await arrive(NUMBER, message)).toMatchObject({ received: 1 });
    expect(lastReply(NUMBER)).toContain('already linked to the AskHuman web account a•••@example.org');
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(1);
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(1);
    expect(await count('SELECT count(*) AS n FROM expert_review_events')).toBe(1);
    expect((await expertOf(alice))!.id).toBe(linked.id);
    // The same code from another number links nothing and the sender is told why.
    expect(await arrive(OTHER_NUMBER, message)).toMatchObject({ received: 1 });
    expect(lastReply(OTHER_NUMBER)).toContain('invalid, expired or already used');
    expect(await count('SELECT count(*) AS n FROM expert_channel_identities')).toBe(1);
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(1);
  });

  it('counts the attempts on a code and stops answering after five', async () => {
    const alice = await person('alice@example.org');
    const message = await link(alice, NUMBER);
    // Every replay from the same number is answered (attempts 2 to 4), and the code stops being admitted at five.
    for (let attempt = 2; attempt <= 5; attempt++) expect(await arrive(NUMBER, message)).toMatchObject({ received: 1 });
    expect((await owner.query('SELECT attempts FROM expert_web_link_challenges')).rows).toEqual([{ attempts: 5 }]);
    expect(await arrive(NUMBER, message)).toMatchObject({ received: 0, ignored: 1 });
  });

  it('keeps the old Telegram-started link working next to the web link', async () => {
    const { expert, identity } = await seedEligible(NUMBER);
    expect(expert).toBeTruthy();
    const challenge = { code: 'T'.repeat(32) };
    await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id) VALUES($1,'telegram','legacy','900001')`, [expert]);
    const source = (await owner.query<{ id: string }>(`SELECT id FROM expert_channel_identities WHERE channel='telegram' AND expert_id=$1`, [expert])).rows[0]!.id;
    await owner.query(`INSERT INTO channel_link_challenges(source_identity_id,code_hash,target_channel) VALUES($1,$2,'whatsapp')`, [source, digest(challenge.code)]);
    expect(identity).toBeTruthy();
    expect(await arrive(CHAT_NUMBER, `LINK ${challenge.code}`)).toMatchObject({ received: 1 });
    expect((await owner.query('SELECT state,destination_user_id FROM channel_link_challenges')).rows).toEqual([{ state: 'claimed', destination_user_id: CHAT_NUMBER }]);
    expect(await count('SELECT count(*) AS n FROM expert_web_link_challenges')).toBe(0);
  });

  describe('a system error while the number is being linked (03/12/2026)', () => {
    // A real database fault: the link is resolved and the transaction fails when the event is closed, so nothing is kept.
    const FAULT = 'synthetic system fault';
    const inject = async (table: 'channel_inbox_events' | 'whatsapp_control_notices') => {
      await owner.query(`CREATE OR REPLACE FUNCTION m215_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION '${FAULT}'; END $$`);
      await owner.query(table === 'channel_inbox_events'
        ? `CREATE TRIGGER m215_fault_inbox BEFORE UPDATE ON channel_inbox_events FOR EACH ROW WHEN (starts_with(NEW.reason, 'link_')) EXECUTE FUNCTION m215_fault()`
        : `CREATE TRIGGER m215_fault_notices BEFORE INSERT ON whatsapp_control_notices FOR EACH ROW EXECUTE FUNCTION m215_fault()`);
    };
    const clear = async () => {
      await owner.query('DROP TRIGGER IF EXISTS m215_fault_inbox ON channel_inbox_events');
      await owner.query('DROP TRIGGER IF EXISTS m215_fault_notices ON whatsapp_control_notices');
      await owner.query('DROP FUNCTION IF EXISTS m215_fault()');
    };
    const inboxState = async () => (await owner.query<{ state: string; reason: string; attempts: number }>('SELECT state,reason,attempts FROM channel_inbox_events')).rows;
    const nothingLinked = async () => {
      expect(await count('SELECT count(*) AS n FROM experts')).toBe(0);
      expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(0);
    };

    it('keeps retrying without a word, then tells the sender in the language of the portal code that nothing changed', async () => {
      const alice = await person('alice@example.org');
      const message = await requestCode(alice);
      await owner.query(`UPDATE expert_web_link_challenges SET interaction_language='pt-BR'`);
      await inject('channel_inbox_events');
      try {
        expect(await inbox.persist(waEvent(NUMBER, message))).toMatchObject({ received: 1 });
        for (let attempt = 1; attempt <= 4; attempt++) {
          await expect(inbox.processOne()).rejects.toThrow(FAULT);
          expect(await count('SELECT count(*) AS n FROM whatsapp_control_notices')).toBe(0);
        }
        expect(await inboxState()).toEqual([{ state: 'pending', reason: 'processing_failed', attempts: 4 }]);
        await expect(inbox.processOne()).rejects.toThrow(FAULT);
        expect(await inboxState()).toEqual([{ state: 'needs_reconciliation', reason: 'processing_failed', attempts: 5 }]);
        expect(await inbox.processOne()).toBe(false);
      } finally { await clear(); }
      await nothingLinked();
      expect((await owner.query('SELECT state,attempts FROM expert_web_link_challenges')).rows).toEqual([{ state: 'pending', attempts: 0 }]);
      expect((await owner.query('SELECT state FROM whatsapp_control_notices')).rows).toEqual([{ state: 'pending' }]);
      expect(await controls.dispatchNext()).toBe(true);
      const told = lastReply(NUMBER);
      expect(told).toContain('erro no sistema do AskHuman');
      expect(told).toContain('Nada foi alterado');
      expect(told).toContain('Envie a mensagem LINK novamente');
      expect(told).toContain('https://www.useaskhuman.com/expert');
      expect(told).not.toContain('We could not');
      expect(told).not.toContain(message.slice(5));
      // The person sends the same code again, the system works, and the number is linked.
      expect(await arrive(NUMBER, message)).toMatchObject({ received: 1 });
      expect(await expertOf(alice)).toMatchObject({ preferred_channel: 'whatsapp' });
      expect(lastReply(NUMBER)).toContain('agora está vinculado');
    });

    it('answers in English for an English portal code', async () => {
      const alice = await person('alice@example.org');
      const message = await requestCode(alice);
      await inject('channel_inbox_events');
      try {
        expect(await inbox.persist(waEvent(NUMBER, message))).toMatchObject({ received: 1 });
        for (let attempt = 1; attempt <= 5; attempt++) await expect(inbox.processOne()).rejects.toThrow(FAULT);
      } finally { await clear(); }
      expect(await controls.dispatchNext()).toBe(true);
      expect(lastReply(NUMBER)).toContain('AskHuman system error');
      expect(lastReply(NUMBER)).toContain('Nothing was changed');
      expect(lastReply(NUMBER)).not.toContain('Nada foi alterado');
      await nothingLinked();
    });

    it('sends both languages when the code was not created by the portal', async () => {
      const { expert } = await seedEligible(NUMBER);
      await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id) VALUES($1,'telegram','legacy','900001')`, [expert]);
      const source = (await owner.query<{ id: string }>(`SELECT id FROM expert_channel_identities WHERE channel='telegram' AND expert_id=$1`, [expert])).rows[0]!.id;
      const code = 'T'.repeat(32);
      await owner.query(`INSERT INTO channel_link_challenges(source_identity_id,code_hash,target_channel) VALUES($1,$2,'whatsapp')`, [source, digest(code)]);
      await inject('channel_inbox_events');
      try {
        expect(await inbox.persist(waEvent(CHAT_NUMBER, `LINK ${code}`))).toMatchObject({ received: 1 });
        for (let attempt = 1; attempt <= 5; attempt++) await expect(inbox.processOne()).rejects.toThrow(FAULT);
      } finally { await clear(); }
      expect(await controls.dispatchNext()).toBe(true);
      expect(lastReply(CHAT_NUMBER)).toContain('Nada foi alterado');
      expect(lastReply(CHAT_NUMBER)).toContain('Nothing was changed');
      expect((await owner.query('SELECT state FROM channel_link_challenges')).rows).toEqual([{ state: 'pending' }]);
    });

    it('keeps the unnotified sender visible when the notice itself cannot be written', async () => {
      const alice = await person('alice@example.org');
      const message = await requestCode(alice);
      await inject('channel_inbox_events');
      await inject('whatsapp_control_notices');
      try {
        expect(await inbox.persist(waEvent(NUMBER, message))).toMatchObject({ received: 1 });
        for (let attempt = 1; attempt <= 5; attempt++) await expect(inbox.processOne()).rejects.toThrow(FAULT);
      } finally { await clear(); }
      expect(await inboxState()).toEqual([{ state: 'needs_reconciliation', reason: 'processing_failed_unnotified', attempts: 5 }]);
      expect(await count('SELECT count(*) AS n FROM whatsapp_control_notices')).toBe(0);
      await nothingLinked();
    });
  });
});

describe('M21.5.2 profile, terms and free mode', () => {
  it('uses the Portuguese portal language for a new WhatsApp link and subsequent management replies', async () => {
    const who = await person('portuguese@example.org');
    const response = await act('/expert/link?lang=pt-BR', who);
    expect(response.status).toBe(201);
    const { message } = await response.json() as { message: string };
    await arrive(NUMBER, message);
    expect(lastReply(NUMBER)).toContain('Seu número do WhatsApp agora está vinculado');
    expect(lastReply(NUMBER)).toContain('https://www.useaskhuman.com/expert');
    expect(await page('/expert/settings?lang=en', who)).toMatch(/<option value="pt-BR" selected/);
    await arrive(NUMBER, 'HELP');
    expect(lastReply(NUMBER)).toMatch(/comandos|use|envie/i);
    expect(lastReply(NUMBER)).toContain('https://www.useaskhuman.com/expert');
    expect(lastReply(NUMBER)).not.toContain('REGISTER');
  });

  it('refuses every action before the number is linked', async () => {
    const alice = await person('alice@example.org');
    for (const [path, payload] of [['/expert/profile', profile], ['/expert/professional', {}],
      ['/expert/participation', { version: WHATSAPP_CONSENT_VERSION }], ['/expert/pause', {}], ['/expert/resume', {}], ['/expert/settings', { interactionLanguage: 'en' }]] as const) {
      const response = await act(path, alice, payload);
      expect(response.status, path).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'EXPERT_LINK_REQUIRED' } });
    }
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(0);
    const html = await page('/expert', alice);
    expect(html).toContain('Link your WhatsApp number first.');
    expect(html).not.toContain('<form id="about-form"');
  });

  it('validates the profile with the rules of the chat registration and saves LinkedIn only when it is a profile address', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    const invalid = await act('/expert/profile', alice, { name: '', specialty: 'x'.repeat(121), education: 'ok', email: 'not-an-email', phone: '12345', linkedin: 'https://example.com/in/someone' });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({ error: { code: 'PROFILE_INVALID' },
      fields: { name: 'length', specialty: 'length', email: 'email', phone: 'phone', linkedin: 'linkedin' } });
    expect((await act('/expert/profile', alice, { ...profile, name: 'Line\nbreak' })).status).toBe(400);
    expect((await expertOf(alice))!.name).toBe('Pending profile');

    const saved = await act('/expert/profile', alice, { ...profile, country: 'Brasil', phone: '11907274827', linkedin: 'www.linkedin.com/in/synthetic-specialist/' });
    expect(saved.status).toBe(200);
    expect((await owner.query('SELECT name,specialty,education,email,phone,linkedin_url,profile_updated_at IS NOT NULL AS saved FROM experts WHERE id=$1', [(await expertOf(alice))!.id])).rows[0])
      .toEqual({ name: profile.name, specialty: profile.specialty, education: profile.education, email: profile.email,
        phone: '+5511907274827', linkedin_url: 'https://www.linkedin.com/in/synthetic-specialist/', saved: true });
    expect((await owner.query(`SELECT kind,origin,input_event_id FROM whatsapp_participation_events WHERE kind='profile_updated'`)).rows)
      .toEqual([{ kind: 'profile_updated', origin: 'web', input_event_id: null }]);
    // LinkedIn is optional: emptying it clears the address.
    expect((await act('/expert/profile', alice, { ...profile, linkedin: '' })).status).toBe(200);
    expect((await owner.query('SELECT linkedin_url FROM experts')).rows).toEqual([{ linkedin_url: null }]);
    // The form is prefilled with the saved values, escaped.
    await owner.query(`UPDATE experts SET name='A "quoted" <b>name</b>'`);
    const html = await page('/expert', alice);
    expect(html).toContain('value="A &quot;quoted&quot; &lt;b&gt;name&lt;/b&gt;"');
    expect(html).not.toContain('<b>name</b>');
    expect(html).toMatch(/<form id="about-form"[\s\S]*name="country"[^>]*value="Brasil"[\s\S]*<\/form>/);
  });

  it('saves the optional public profile in the existing schema and publishes exactly what was saved', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    const expert = (await expertOf(alice))!;
    const bad = await act('/expert/professional', alice, { specializations: ['Astrology'], country: 'Brazil' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toMatchObject({ error: { code: 'PROFESSIONAL_INVALID' } });
    expect(await act('/expert/professional', alice, { country: 'Bra\u0007zil' })).toHaveProperty('status', 400);
    expect(await count('SELECT count(*) AS n FROM expert_professional_profiles')).toBe(0);
    const input = { specializations: ['Operations', 'Security'], country: 'Brazil', region: ' São Paulo ', practiceContexts: ['Consulting', ''],
      publicEducation: 'Doctorate in a technical field', languages: ['Portuguese', 'English'] };
    expect((await act('/expert/professional', alice, input)).status).toBe(200);
    const row = (await owner.query<{ draft: unknown; published: unknown; version: number }>('SELECT draft,published,version FROM expert_professional_profiles WHERE expert_id=$1', [expert.id])).rows[0]!;
    const expected = { specializations: ['Operations', 'Security'], country: 'Brazil', region: 'São Paulo', practiceContexts: ['Consulting'],
      publicEducation: 'Doctorate in a technical field', languages: ['Portuguese', 'English'] };
    expect(row).toEqual({ draft: expected, published: expected, version: 2 });
    expect((await owner.query('SELECT version,action,fields FROM professional_profile_events WHERE expert_id=$1', [expert.id])).rows)
      .toEqual([{ version: 2, action: 'publish', fields: Object.keys(expected) }]);
    expect(await page('/expert', alice)).not.toContain('value="São Paulo"');
    // Emptying the form hides everything again and the version moves.
    expect((await act('/expert/professional', alice, {})).status).toBe(200);
    expect((await owner.query('SELECT published,version FROM expert_professional_profiles')).rows).toEqual([{ published: {}, version: 3 }]);
  });

  it('publishes and clears the multiline description independently of the existing professional fields', async () => {
    const alice = await person('alice@example.org');
    for (const path of ['/app', '/app/keys', '/app/apps', '/app/activity', '/app/account'])
      expect(await page(path, alice)).toContain('href="/expert?lang=en">Specialist portal');
    const expert = await onboard(alice);
    expect(await page('/app', alice)).toContain('href="/expert?lang=en">Specialist portal');
    expect((await act('/expert/professional', alice, { country: 'Brazil', publicEducation: 'Original public education' })).status).toBe(200);
    await owner.query(`UPDATE expert_professional_profiles SET draft=draft || '{"region":"Unpublished region"}' WHERE expert_id=$1`, [expert.id]);

    const description = 'I can advise on logistics.\nEight years of inventory planning.';
    const form = await page('/expert', alice);
    expect(form).toMatch(/<form id="about-form"[\s\S]*name="additionalInformation"[\s\S]*Save changes<\/button>[\s\S]*<\/form>/);
    expect(form).not.toContain('Save additional information');
    const rejected = await act('/expert/profile', alice, { ...profile, name: 'Should not save', additionalInformation: 'Spoofed\u202e text' });
    expect(rejected.status).toBe(400);
    expect((await expertOf(alice))?.name).not.toBe('Should not save');
    expect((await act('/expert/profile', alice, { ...profile, additionalInformation: description.replace('\n', '\r\n') })).status).toBe(200);

    expect((await act('/expert/professional', alice, { additionalInformation: 'Spoofed\u202e text' })).status).toBe(400);
    expect((await act('/expert/professional', alice, { additionalInformation: description.replace('\n', '\r\n') })).status).toBe(200);
    expect((await act('/expert/profile', alice, { ...profile, country: 'Portugal', phone: '912345678' })).status).toBe(200);
    const directory = async () => (await (await createFreeApiDomain(apiPool, account, syntheticPrivacy, () => new Date('2026-11-18T15:00:00Z'))).api().getConsultationContext({ subject: 'Research methods' })).experts;
    expect((await directory()).find(entry => entry.id === expert.id)?.professional).toMatchObject({
      source: 'Self-declared',
    });
    expect((await directory()).find(entry => entry.id === expert.id)?.professional).not.toHaveProperty('region');
    expect((await directory()).find(entry => entry.id === expert.id)?.professional).not.toHaveProperty('additionalInformation');
    expect((await directory()).find(entry => entry.id === expert.id)?.professional).not.toHaveProperty('country');
    expect(await page('/expert', alice)).toContain(description);
    expect((await owner.query('SELECT draft,published,additional_information FROM expert_professional_profiles WHERE expert_id=$1', [expert.id])).rows[0])
      .toEqual({ draft: { country: 'Portugal', publicEducation: 'Original public education', region: 'Unpublished region' },
        published: { country: 'Portugal', publicEducation: 'Original public education' }, additional_information: description });
    expect((await act('/expert/profile', alice, { ...profile, additionalInformation: '' })).status).toBe(200);
    expect((await directory()).find(entry => entry.id === expert.id)?.professional).not.toHaveProperty('additionalInformation');
  });

  it('records the terms with the web origin, once, and refuses another version', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    const expert = (await expertOf(alice))!;
    // The notice is on the last step of the activation: it opens once the profile is saved, and goes with the panel (D-E24-8).
    expect(await page('/expert', alice)).not.toContain('AskHuman participation notice:');
    expect((await act('/expert/profile', alice, profile)).status).toBe(200);
    const html = await page('/expert', alice);
    expect(html).toContain('AskHuman participation notice:');
    expect(html).toContain('You may receive consultation invitations.');
    const refused = await act('/expert/participation', alice, { version: 'web-participation-1' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'TERMS_VERSION_CHANGED' } });
    expect(await count(`SELECT count(*) AS n FROM whatsapp_participation_events WHERE kind='opt_in'`)).toBe(0);

    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ accepted: true, changed: { terms: true } });
    expect((await owner.query('SELECT consent_version,invitation_consent_at IS NOT NULL AS at FROM expert_channel_identities WHERE expert_id=$1', [expert.id])).rows)
      .toEqual([{ consent_version: WHATSAPP_CONSENT_VERSION, at: true }]);
    expect((await owner.query(`SELECT kind,policy,origin,input_event_id FROM whatsapp_participation_events WHERE kind='opt_in'`)).rows)
      .toEqual([{ kind: 'opt_in', policy: WHATSAPP_CONSENT_VERSION, origin: 'web', input_event_id: null }]);
    // Repeating the confirmation is a no-op: a second opt-in would invalidate invitations already open.
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ changed: { terms: false } });
    expect(await count(`SELECT count(*) AS n FROM whatsapp_participation_events WHERE kind='opt_in'`)).toBe(1);
  });

  it('shows a single versioned notice in the Portuguese interface', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    expect((await act('/expert/profile', alice, profile)).status).toBe(200);
    const html = await (await get('/expert?lang=pt-BR', alice.cookie)).text();
    expect(html).toContain('lang="pt-BR"');
    expect(html).toContain('Aceite os termos e participe gratuitamente');
    expect(html.match(/<blockquote\b[^>]*>/g)).toEqual(['<blockquote>']);
    expect(html).toContain('<blockquote>Aviso de participação do AskHuman:');
    expect(html).toContain('Você pode receber convites para consultas.</blockquote>');
    expect(html).not.toContain('AskHuman participation notice');
    expect(html).toContain(`data-version="${WHATSAPP_CONSENT_VERSION}"`);
  });

  it('turns charging off once and records it as a preference event', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    const expert = (await expertOf(alice))!;
    expect(expert.charges).toBe(true);
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ accepted: true, changed: { free: true } });
    expect((await owner.query('SELECT charges FROM experts WHERE id=$1', [expert.id])).rows).toEqual([{ charges: false }]);
    expect((await owner.query('SELECT setting,old_value,new_value,origin,telegram_update_id FROM expert_preference_events WHERE expert_id=$1', [expert.id])).rows)
      .toEqual([{ setting: 'charges', old_value: 'on', new_value: 'off', origin: 'expert', telegram_update_id: null }]);
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ changed: { free: false } });
    expect(await count('SELECT count(*) AS n FROM expert_preference_events')).toBe(1);
  });
});

describe('M21.5.4 status, review note, pause and the activity', () => {
  it('turns the finished checklist into an eligible specialist pending review, and marks the submission once', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    const expert = (await expertOf(alice))!;
    expect(await eligible(expert.id)).toBe(false);
    expect(await page('/expert', alice)).toContain('Complete the steps below to start receiving invitations.');
    // The terms alone (here, a consent already on file) do not complete the checklist: charging is still on.
    await owner.query(`UPDATE expert_channel_identities SET invitation_consent_at=clock_timestamp(),consent_version=$2 WHERE expert_id=$1`, [expert.id, WHATSAPP_CONSENT_VERSION]);
    await act('/expert/profile', alice, profile);
    expect(await eligible(expert.id)).toBe(false);
    expect(await count(`SELECT count(*) AS n FROM expert_review_events WHERE kind='submitted'`)).toBe(0);
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ changed: { terms: false, free: true } });
    expect(await eligible(expert.id)).toBe(true);
    expect((await expertOf(alice))!.review_status).toBe('pending_review');
    expect((await owner.query(`SELECT actor,to_status FROM expert_review_events WHERE kind='submitted'`)).rows).toEqual([{ actor: 'expert', to_status: 'pending_review' }]);
    // Editing the profile later does not queue the specialist again.
    await act('/expert/profile', alice, { ...profile, specialty: 'Another specialty' });
    expect(await count(`SELECT count(*) AS n FROM expert_review_events WHERE kind='submitted'`)).toBe(1);
    const html = await page('/expert', alice);
    expect(html).toContain('Available for invitations');
    expect(html).toContain('Profile review: Pending review');
    expect(html).not.toContain('id="activation"');
  });

  it('keeps a specialist who needs to give more information eligible, with the note visible; only suspension removes them', async () => {
    const alice = await person('alice@example.org');
    const expert = await onboard(alice);
    await owner.query(`UPDATE experts SET review_status='needs_information',review_note='Please add your <b>license</b> number.' WHERE id=$1`, [expert.id]);
    expect(await eligible(expert.id)).toBe(true);
    const html = await page('/expert', alice);
    expect(html).toContain('More information requested');
    expect(html).toContain('Message from AskHuman: Please add your &lt;b&gt;license&lt;/b&gt; number.');
    expect(html).not.toContain('<b>license</b>');
    expect(html).toContain('You keep receiving invitations while you provide it.');
    expect(html).toContain('Available for invitations');
    await owner.query(`UPDATE experts SET review_status='approved',review_note=NULL WHERE id=$1`, [expert.id]);
    expect(await eligible(expert.id)).toBe(true);
    expect(await page('/expert', alice)).toContain('Profile review: Approved');
    await owner.query(`UPDATE experts SET review_status='suspended' WHERE id=$1`, [expert.id]);
    expect(await eligible(expert.id)).toBe(false);
    const suspended = await page('/expert', alice);
    expect(suspended).toContain('Your participation is suspended by AskHuman.');
    expect(suspended).not.toContain('Available for invitations');
    expect(suspended).toMatch(/<span class="chip warn">Suspended<\/span>/);
  });

  it('pauses and resumes invitations, records both, and never touches a suspension', async () => {
    const alice = await person('alice@example.org');
    const expert = await onboard(alice);
    expect(await (await act('/expert/pause', alice)).json()).toMatchObject({ paused: true, changed: true });
    expect(await eligible(expert.id)).toBe(false);
    expect(await page('/expert', alice)).toContain('You paused invitations.');
    const paused = await page('/expert/settings', alice);
    expect(paused).toMatch(/<input type="checkbox" role="switch" id="s-invites" aria-describedby="invites-hint">/);
    expect(paused).toContain('data-off="Off">Off</span>');
    expect(await (await act('/expert/pause', alice)).json()).toMatchObject({ changed: false });
    expect(await (await act('/expert/resume', alice)).json()).toMatchObject({ paused: false, changed: true });
    expect(await eligible(expert.id)).toBe(true);
    expect(await page('/expert/settings', alice)).toMatch(/<input type="checkbox" role="switch" id="s-invites" aria-describedby="invites-hint" checked>/);
    expect((await owner.query(`SELECT kind FROM expert_review_events WHERE kind IN ('paused','resumed') ORDER BY created_at,id`)).rows).toEqual([{ kind: 'paused' }, { kind: 'resumed' }]);
    await owner.query(`UPDATE experts SET review_status='suspended' WHERE id=$1`, [expert.id]);
    await act('/expert/resume', alice);
    expect((await owner.query('SELECT review_status FROM experts WHERE id=$1', [expert.id])).rows).toEqual([{ review_status: 'suspended' }]);
    expect(await eligible(expert.id)).toBe(false);
  });

  it('shows the STOP sent on WhatsApp as a pending step and resumes after the terms are accepted again', async () => {
    const alice = await person('alice@example.org');
    const expert = await onboard(alice);
    expect(await eligible(expert.id)).toBe(true);
    await arrive(NUMBER, 'STOP');
    expect(await eligible(expert.id)).toBe(false);
    const html = await page('/expert', alice);
    expect(html).toContain('You sent STOP on WhatsApp. Accept the terms again to receive invitations.');
    expect(html).toContain('Resume your invitations');
    expect(html.match(/<li class="step/g)).toHaveLength(1);
    expect(html).toContain('id="participate"');
    expect(await page('/expert/settings', alice)).toContain('You sent STOP on WhatsApp, so invitations are off. Accept the terms again to resume.');
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ changed: { terms: true, free: false } });
    expect(await eligible(expert.id)).toBe(true);
    const resumed = await page('/expert', alice);
    expect(resumed).toContain('Available for invitations');
    expect(resumed).not.toContain('id="activation"');
    expect(await count(`SELECT count(*) AS n FROM whatsapp_participation_events WHERE kind='opt_in'`)).toBe(2);
  });

  it('shows no counters: the page neither reads nor shows invitations received or consultations answered', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    for (const path of ['/expert', '/expert/settings']) {
      const html = await page(`${path}?lang=en`, alice);
      expect(html, path).not.toMatch(/Invitations received|Consultations answered|class="row-value">\d+</);
      expect(await page(`${path}?lang=pt-BR`, alice), path).not.toMatch(/Convites recebidos|Consultas respondidas|Visão geral/);
    }
  });
});

describe('M21.5 criterion: suspended, paused, without consent or charging, a specialist is neither in the catalog nor invited', () => {
  const invitationInput = (investigationId: string, expertId: string) => ({ investigationId, expertId, requestId: randomUUID(), investigationVersion: 1, summary: 'Compare research methods', question: 'Which approach should we compare?' });
  let investigationId: string;
  beforeEach(async () => {
    investigationId = (await owner.query<{ id: string }>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
      VALUES($1,$2,'synthetic','Compare approaches','{}','active',10,clock_timestamp()+interval '1 hour') RETURNING id`, [digest(token), randomUUID()])).rows[0]!.id;
  });
  const api = async () => (await createFreeApiDomain(apiPool, account, syntheticPrivacy, operatingClock)).api(token);
  const catalog = async () => (await (await api()).getConsultationContext({ subject: 'Research methods' })).experts.map(expert => expert.id);

  // [name, statement, whether the new rule is the only gate at the dispatch (the older gates also catch the others)]
  const mutations: [string, string, boolean][] = [
    ['suspended', `UPDATE experts SET review_status='suspended' WHERE id=$1`, true],
    ['paused by the specialist', `UPDATE experts SET self_paused_at=clock_timestamp() WHERE id=$1`, true],
    ['charging', `UPDATE experts SET charges=true WHERE id=$1`, false],
    ['with a blank name', `UPDATE experts SET name='   ' WHERE id=$1`, true],
    ['with a blank specialty', `UPDATE experts SET specialty='   ' WHERE id=$1`, true],
    ['without education', `UPDATE experts SET education=NULL WHERE id=$1`, true],
    ['without email', `UPDATE experts SET email=NULL WHERE id=$1`, true],
    ['without phone', `UPDATE experts SET phone=NULL WHERE id=$1`, true],
    ['a profile never saved', `UPDATE experts SET profile_updated_at=NULL WHERE id=$1`, true],
    ['another preferred channel', `UPDATE experts SET preferred_channel='telegram' WHERE id=$1`, false],
    ['without consent', `UPDATE expert_channel_identities SET invitation_consent_at=NULL,consent_version=NULL WHERE expert_id=$1`, false],
    ['an outdated consent version', `UPDATE expert_channel_identities SET consent_version='whatsapp-participation-0' WHERE expert_id=$1`, false],
    ['an inactive identity', `UPDATE expert_channel_identities SET active=false WHERE expert_id=$1`, false],
  ];

  it('offers and invites an eligible specialist (the control for every case below)', async () => {
    const { expert } = await seedEligible();
    expect(await eligible(expert)).toBe(true);
    expect(await catalog()).toContain(expert);
    const created = await (await api()).interaction!('invite_expert', invitationInput(investigationId, expert));
    expect(created).toMatchObject({ status: 'awaiting_expert_acceptance' });
    expect(await count('SELECT count(*) AS n FROM whatsapp_invitations')).toBe(1);
  });

  it('uses the saved interaction language through a full WhatsApp consultation, even if the profile changes', async () => {
    inbox = new WhatsAppInbox(workerPool, account.namespace, account,
      new WhatsAppParticipationService(workerPool, account, invitations, consultations));
    const specialist = await person('language@example.org');
    const { id: expertId } = await onboard(specialist);
    expect((await act('/expert/settings', specialist, { interactionLanguage: 'es' })).status).toBe(400);
    expect((await act('/expert/settings', specialist, { interactionLanguage: 'pt-BR' })).status).toBe(200);
    // Saving the profile never carries the language: whatever the body says, the stored choice stays.
    expect((await act('/expert/profile', specialist, { ...profile, interactionLanguage: 'en' })).status).toBe(200);
    expect((await owner.query('SELECT interaction_language FROM experts WHERE id=$1', [expertId])).rows).toEqual([{ interaction_language: 'pt-BR' }]);
    expect(await page('/expert/settings?lang=en', specialist)).toMatch(/<option value="pt-BR" selected/);
    const service = await api();
    expect((await service.getConsultationContext({ subject: 'Research methods' })).experts).toMatchObject([{ id: expertId, interactionLanguage: 'pt-BR' }]);

    const question = { version: 1 as const, objective: 'Comparar métodos.', questions: ['Qual método você recomenda?'] };
    const invitation = { ...invitationInput(investigationId, expertId), summary: 'Comparar m\u00e9todos de pesquisa', question };
    const invited = await service.interaction!('invite_expert', invitation);
    expect(invited).toMatchObject({ interactionLanguage: 'pt-BR' });
    expect((await act('/expert/settings', specialist, { interactionLanguage: 'en' })).status).toBe(200);
    expect(await service.interaction!('invite_expert', invitation)).toEqual(invited);
    expect(await outbox.dispatchNext()).toBe(true);
    expect(lastReply(NUMBER)).toContain(invitation.summary);
    expect(lastReply(NUMBER)).toMatch(/consulta.*ACEITAR.*RECUSAR/s);
    await arrive(NUMBER, 'ACCEPT');
    expect(lastReply(NUMBER)).toMatch(/convite aceit|sessão reserv/i);

    const options = { investigationId, expertId, requestId: randomUUID() };
    const call = await service.askExpert(question, profile.specialty, options);
    expect(call.expert.interactionLanguage).toBe('pt-BR');
    expect((await service.askExpert(question, profile.specialty, options)).callId).toBe(call.callId);
    expect(await outbox.dispatchNext()).toBe(true);
    expect(lastReply(NUMBER)).toContain(question.questions[0]);
    expect(lastReply(NUMBER)).not.toContain('Objetivo');
    expect(lastReply(NUMBER)).toContain(question.objective);
    expect(lastReply(NUMBER)).toContain('Perguntas');
    expect(lastReply(NUMBER)).toMatch(/resposta.*RECUSAR/s);
    await arrive(NUMBER, 'Recomendo comparar os dois métodos.');
    expect(lastReply(NUMBER)).toMatch(/resposta.*ENVIAR.*EDITAR/s);
    await arrive(NUMBER, 'enviar');
    const { messages } = await service.getAnswer(call.callId);
    expect(messages).toMatchObject([{ content: 'Recomendo comparar os dois métodos.' }]);
    const feedback = await service.interaction!('record_answer_feedback', { investigationId, requestId: randomUUID(),
      answerId: messages[0]!.id, answerVersion: 1, origin: 'agent',
      criteria: { clarity: 'met', completeness: 'met', relevance: 'met', usefulness: 'met' }, comment: 'A explicação foi clara.' }) as { feedbackId: string };
    await service.interaction!('share_answer_feedback', { investigationId, feedbackId: feedback.feedbackId,
      requestId: randomUUID(), consent: true, dimensions: ['clarity'], comment: 'A explicação foi clara.' });
    expect(await outbox.dispatchNext()).toBe(true);
    expect(lastReply(NUMBER)).toContain('Clareza: Atendido');
    expect(lastReply(NUMBER)).toContain('A explicação foi clara.');

    const followup = { version: 1 as const, objective: 'Detalhar a comparação.', questions: ['Por onde começar?'] };
    await service.sendFollowup(call.callId, followup, { requestId: randomUUID(), investigationId });
    expect(await outbox.dispatchNext()).toBe(true);
    expect(lastReply(NUMBER)).toContain('Perguntas\n1. Por onde começar?');
    expect(lastReply(NUMBER)).toContain('Envie sua resposta aqui.');
  });

  it.each(mutations)('does not list or invite a specialist who is %s', async (_name, statement) => {
    const { expert } = await seedEligible();
    await owner.query(statement, [expert]);
    expect(await eligible(expert)).toBe(false);
    expect(await catalog()).not.toContain(expert);
    // Creation point: the invitation is refused and nothing is stored or queued.
    await expect((await api()).interaction!('invite_expert', invitationInput(investigationId, expert))).rejects.toMatchObject({ code: 'WHATSAPP_PARTICIPATION_REQUIRED' });
    expect(await count('SELECT count(*) AS n FROM whatsapp_invitations')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM channel_outbox')).toBe(0);
  });

  it.each(mutations)('does not dispatch an invitation to a specialist who becomes %s after it was created, and the sweep closes it', async (_name, statement, onlyTheNewRule) => {
    const { expert } = await seedEligible();
    await (await api()).interaction!('invite_expert', invitationInput(investigationId, expert));
    expect(await count(`SELECT count(*) AS n FROM channel_outbox WHERE state='pending'`)).toBe(1);
    await owner.query(statement, [expert]);
    // Dispatch point: the worker claims and sends nothing.
    const attempt = outbox.dispatchNext();
    await expect(attempt).rejects.toThrow();
    if (onlyTheNewRule) await expect(attempt).rejects.toMatchObject({ code: 'WHATSAPP_INVITATION_INVALID' });
    expect(sends).toHaveLength(0);
    expect(await count(`SELECT count(*) AS n FROM channel_outbox WHERE state IN ('sending','accepted','delivery_unknown')`)).toBe(0);
    await invitations.sweep();
    expect(await count(`SELECT count(*) AS n FROM whatsapp_invitations WHERE state IN ('pending','accepted')`)).toBe(0);
    expect(await count(`SELECT count(*) AS n FROM channel_outbox WHERE state='pending'`)).toBe(0);
  });

  it('does not list or invite a specialist whose identity belongs to another WhatsApp account', async () => {
    await owner.query(`INSERT INTO baileys_accounts(namespace,account_jid) VALUES($1,'15550000077@s.whatsapp.net')`, [`baileys:${randomUUID()}`]);
    const other = (await owner.query<{ namespace: string }>(`SELECT namespace FROM baileys_accounts WHERE namespace<>$1`, [account.namespace])).rows[0]!.namespace;
    const { expert } = await seedEligible('15550000003@s.whatsapp.net', other);
    expect(await eligible(expert)).toBe(false);
    expect((await owner.query<{ ok: boolean }>('SELECT expert_is_eligible($1,$2) AS ok', [expert, other])).rows[0]!.ok).toBe(true);
    expect(await catalog()).not.toContain(expert);
    await expect((await api()).interaction!('invite_expert', invitationInput(investigationId, expert))).rejects.toMatchObject({ code: 'WHATSAPP_PARTICIPATION_REQUIRED' });
  });

  it('removes a specialist from the catalog at once when suspended, and lists them again once reactivated', async () => {
    const { expert } = await seedEligible();
    expect(await catalog()).toContain(expert);
    await owner.query(`UPDATE experts SET review_status='suspended' WHERE id=$1`, [expert]);
    expect(await catalog()).not.toContain(expert);
    await owner.query(`UPDATE experts SET review_status='approved' WHERE id=$1`, [expert]);
    expect(await catalog()).toContain(expert);
  });

  it('stops an accepted invitation from being consumed once the specialist is paused', async () => {
    const { expert } = await seedEligible();
    const created = await (await api()).interaction!('invite_expert', invitationInput(investigationId, expert)) as { invitationId: string };
    await outbox.dispatchNext();
    // Explicit synthetic acceptance fixture, as the free-api tests use: this is not a real WhatsApp ACCEPT receipt.
    await owner.query(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,external_user_id,state,processed_at)
      VALUES($1,'accept','text','accept','15550000002@s.whatsapp.net','processed',clock_timestamp())`, [account.namespace]);
    await owner.query(`UPDATE whatsapp_invitations SET state='accepted',accepted_at=clock_timestamp(),
      accepted_event_id=(SELECT id FROM channel_inbox_events WHERE event_key='accept') WHERE id=$1`, [created.invitationId]);
    await owner.query(`UPDATE experts SET self_paused_at=clock_timestamp() WHERE id=$1`, [expert]);
    await expect((await api()).askExpert('Which approach should we compare?', 'Research', { investigationId, expertId: expert, requestId: randomUUID() })).rejects.toMatchObject({ code: 'WHATSAPP_ACCEPTED_INVITATION_REQUIRED' });
    expect(await count('SELECT count(*) AS n FROM calls')).toBe(0);
  });
});

describe('M21.5 / D-E24-12 a specialist registered earlier by chat keeps working, and the chat no longer registers', () => {
  it('ignores REGISTER, and a specialist saved before the removal still opts in and turns charging off on the chat, becoming pending_review and eligible', async () => {
    await arrive(CHAT_NUMBER, 'REGISTER');
    expect(await count('SELECT count(*) AS n FROM experts')).toBe(0);
    expect(await count('SELECT count(*) AS n FROM whatsapp_workflow_sessions')).toBe(0);
    // What the removed chat flow produced: a saved profile and a linked WhatsApp identity, without any web account.
    const id = (await owner.query<{ id: string }>(`INSERT INTO experts(name,specialty,education,email,phone,profile_updated_at,preferred_channel)
      VALUES('Synthetic Chat Specialist','Research','Self-declared laboratory experience','chat@example.test','+15550000002',clock_timestamp(),'whatsapp') RETURNING id`)).rows[0]!.id;
    await owner.query(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id) VALUES($1,'whatsapp',$2,$3)`, [id, account.namespace, CHAT_NUMBER]);
    const reply = async (text: string, sender = CHAT_NUMBER) => {
      const prompt = (await owner.query<{ external_message_id: string }>(`SELECT n.external_message_id FROM whatsapp_workflow_sessions s
        JOIN whatsapp_control_notices n ON n.id=s.prompt_id WHERE s.business_account_id=$1 AND s.external_user_id=$2`, [account.namespace, sender])).rows[0]?.external_message_id;
      if (!prompt) throw new Error('Current prompt required');
      return arrive(sender, text, prompt);
    };
    await arrive(CHAT_NUMBER, 'CHARGE OFF'); await reply('CONFIRM');
    await arrive(CHAT_NUMBER, 'START'); await reply('CONFIRM');
    const expert = (await owner.query<{ id: string; review_status: string; charges: boolean; profile_updated_at: Date | null }>(
      `SELECT e.* FROM experts e JOIN expert_channel_identities i ON i.expert_id=e.id WHERE i.external_user_id=$1`, [CHAT_NUMBER])).rows[0]!;
    expect(expert).toMatchObject({ review_status: 'pending_review', charges: false });
    expect(expert.profile_updated_at).not.toBeNull();
    expect(await eligible(expert.id)).toBe(true);
    expect((await owner.query<{ origin: string }>(`SELECT origin FROM whatsapp_participation_events ORDER BY created_at,id`)).rows.every(row => row.origin === 'whatsapp')).toBe(true);
    expect(await count('SELECT count(*) AS n FROM expert_accounts')).toBe(0);
  });
});

describe('M21.5 every account sees and changes only its own specialist', () => {
  it('keeps two specialists apart in every page and action', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    const aliceExpert = await onboard(alice, NUMBER);
    const bobExpert = await onboard(bob, OTHER_NUMBER);
    expect(aliceExpert.id).not.toBe(bobExpert.id);
    expect(await act('/expert/profile', bob, { ...profile, name: 'Bob Specialist', email: 'bob@example.test', phone: '+5511988885678' })).toHaveProperty('status', 200);
    await act('/expert/pause', bob);
    const aliceRow = (await owner.query<{ name: string }>('SELECT name,email,self_paused_at FROM experts WHERE id=$1', [aliceExpert.id])).rows[0];
    expect(aliceRow).toMatchObject({ name: profile.name, email: profile.email, self_paused_at: null });
    const alicePage = await page('/expert', alice), bobPage = await page('/expert', bob);
    expect(alicePage).toContain(profile.email);
    expect(alicePage).not.toContain('bob@example.test');
    expect(bobPage).toContain('bob@example.test');
    expect(bobPage).not.toContain(profile.email);
    expect(await page('/expert/settings', alice)).toContain('••••1234');
    expect(await page('/expert/settings', bob)).toContain('••••5678');
    expect(await page('/expert/settings', alice)).not.toContain('••••5678');
    expect(await eligible(aliceExpert.id)).toBe(true);
    expect(await eligible(bobExpert.id)).toBe(false);
  });

  it('refuses a request without a session, from another origin, that is not JSON, or from a deactivated account', async () => {
    const alice = await person('alice@example.org');
    for (const path of ['/expert', '/expert/settings']) {
      const response = await get(path);
      expect(response.status, path).toBe(302);
      expect(response.headers.get('location')).toBe(`/sign-in?next=${encodeURIComponent(path)}`);
    }
    for (const path of ['/expert/link', '/expert/profile', '/expert/professional', '/expert/participation', '/expert/pause', '/expert/resume', '/expert/settings', '/expert/account/deactivate']) {
      const anonymous = await postJson(portal.origin, path, {});
      expect(anonymous.status, `${path} without a session`).toBe(401);
      const foreign = await postJson(portal.origin, path, {}, { cookie: alice.cookie, origin: 'https://evil.example' });
      expect(foreign.status, `${path} from another origin`).toBe(403);
      const plain = await fetch(`${portal.origin}${path}`, { method: 'POST', headers: { 'content-type': 'text/plain', origin: portal.origin, cookie: alice.cookie, 'x-real-ip': freshAddress() }, body: '{}' });
      expect(plain.status, `${path} as text`).toBe(415);
    }
    expect(await count('SELECT count(*) AS n FROM expert_web_link_challenges')).toBe(0);
    await owner.query('UPDATE public_owners SET disabled_at=clock_timestamp()');
    expect((await get('/expert', alice.cookie)).status).toBe(403);
    expect((await act('/expert/link', alice)).status).toBe(403);
    expect(await count('SELECT count(*) AS n FROM expert_web_link_challenges')).toBe(0);
  });

  it('renders the pages in English and Portuguese under the strict CSP with one external script', async () => {
    const alice = await person('alice@example.org');
    for (const [path, lang, heading] of [['/expert', 'en', 'Specialist profile'], ['/expert', 'pt-BR', 'Perfil do especialista'],
      ['/expert/settings', 'en', 'Settings'], ['/expert/settings', 'pt-BR', 'Configurações']] as const) {
      const response = await get(`${path}?lang=${lang}`, alice.cookie);
      const html = await response.text();
      expect(response.status).toBe(200);
      expect(response.headers.get('content-security-policy')).toContain("script-src 'self'");
      expect(response.headers.get('content-security-policy')).not.toContain('unsafe-inline');
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(html).toContain(`<html lang="${lang}">`);
      expect(html).toMatch(new RegExp(`<h1[^>]*>${heading}</h1>`));
      expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
      expect(html).not.toMatch(/\son[a-z]+=/i);
    }
    const script = await get('/portal-assets/expert.js');
    expect(script.status).toBe(200);
    expect(script.headers.get('content-type')).toContain('application/javascript');
    expect((await script.text()).length).toBeGreaterThan(1000);
  });
});

describe('M24.2 Settings, the redirect of the old profile address and the shared frame', () => {
  const interactionOf = async (who: Person) => (await owner.query<{ interaction_language: string }>(
    'SELECT e.interaction_language FROM experts e JOIN expert_accounts a ON a.expert_id=e.id WHERE a.user_id=$1', [who.userId])).rows[0]!.interaction_language;

  it('sends /expert/profile to /expert with the language and every other parameter, with or without a session', async () => {
    const alice = await person('alice@example.org');
    for (const cookie of [undefined, alice.cookie]) {
      const response = await get('/expert/profile?lang=pt-BR&utm=a%20b', cookie);
      expect(response.status).toBe(302);
      expect(response.headers.get('location')).toBe('/expert?lang=pt-BR&utm=a%20b');
    }
    expect((await get('/expert/profile')).headers.get('location')).toBe('/expert');
  });

  it('changes the conversation language on its own, and only for the signed-in account', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    await onboard(alice, NUMBER);
    await onboard(bob, OTHER_NUMBER);
    expect(await interactionOf(alice)).toBe('en');
    const changed = await act('/expert/settings', alice, { interactionLanguage: 'pt-BR' });
    expect(changed.status).toBe(200);
    expect(await changed.json()).toEqual({ saved: true });
    expect(await interactionOf(alice)).toBe('pt-BR');
    expect(await interactionOf(bob)).toBe('en');
    expect(await page('/expert/settings?lang=en', alice)).toMatch(/<option value="pt-BR" selected>Portuguese \(Brazil\)<\/option>/);
    // The rest of the specialist is not written: only the language.
    expect(await expertOf(alice)).toMatchObject({ name: profile.name, charges: false });
    await act('/expert/settings', bob, { interactionLanguage: 'pt-BR' });
    await act('/expert/settings', alice, { interactionLanguage: 'en' });
    expect([await interactionOf(alice), await interactionOf(bob)]).toEqual(['en', 'pt-BR']);
  });

  it('refuses an unsupported language, extra fields and an account without a number, and writes nothing', async () => {
    const alice = await person('alice@example.org');
    const unlinked = await person('unlinked@example.org');
    await onboard(alice);
    for (const payload of [{ interactionLanguage: 'fr' }, { interactionLanguage: 'pt' }, { interactionLanguage: '' }, { interactionLanguage: null }, { interactionLanguage: 1 }, {},
      { interactionLanguage: 'pt-BR', charges: true }, { interactionLanguage: 'pt-BR', name: 'Other' }, { language: 'pt-BR' }]) {
      const response = await act('/expert/settings', alice, payload);
      expect(response.status, JSON.stringify(payload)).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'INTERACTION_LANGUAGE_INVALID' } });
    }
    expect(await interactionOf(alice)).toBe('en');
    const refused = await act('/expert/settings', unlinked, { interactionLanguage: 'pt-BR' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ error: { code: 'EXPERT_LINK_REQUIRED' } });
    expect((await postJson(portal.origin, '/expert/settings', { interactionLanguage: 'pt-BR' })).status).toBe(401);
    expect(await interactionOf(alice)).toBe('en');
  });

  it('shows the real state of the invitations switch: on, paused, suspended and stopped', async () => {
    const alice = await person('alice@example.org');
    const expert = await onboard(alice);
    const state = async () => page('/expert/settings?lang=en', alice);
    const switchOf = (html: string) => html.match(/<input type="checkbox" role="switch" id="s-invites"[^>]*>/)![0];
    expect(switchOf(await state())).toContain(' checked');
    expect(switchOf(await state())).not.toContain('disabled');
    await act('/expert/pause', alice);
    expect(switchOf(await state())).not.toContain('checked');
    await act('/expert/resume', alice);
    await owner.query(`UPDATE experts SET review_status='suspended' WHERE id=$1`, [expert.id]);
    const suspended = await state();
    expect(switchOf(suspended)).toContain(' disabled');
    expect(switchOf(suspended)).not.toContain('checked');
    expect(suspended).toContain('Your participation is suspended by AskHuman.');
    await owner.query(`UPDATE experts SET review_status='pending_review' WHERE id=$1`, [expert.id]);
    await arrive(NUMBER, 'STOP');
    const stopped = await state();
    expect(switchOf(stopped)).toContain(' disabled');
    expect(stopped).toContain('You sent STOP on WhatsApp, so invitations are off.');
  });

  it('shows an account without a number only the notice, the e-mail and the deactivation', async () => {
    const alice = await person('alice@example.org');
    const html = await page('/expert/settings?lang=pt-BR', alice);
    expect(html).toContain('Vincule seu número de WhatsApp primeiro.');
    expect(html).toContain('href="/expert">Ir para o perfil</a>');
    expect(html).not.toContain('id="s-invites"');
    expect(html).not.toContain('id="s-language"');
    expect(html).toContain('<p>alice@example.org</p>');
    expect(html).toContain('id="deactivate-form"');
  });

  it('deactivates the account only when the e-mail is typed, ends the session and touches no other account', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    await onboard(alice, NUMBER);
    const disabled = async (who: Person) => (await owner.query<{ disabled_at: Date | null }>('SELECT disabled_at FROM public_owners WHERE user_id=$1', [who.userId])).rows[0]?.disabled_at ?? null;
    for (const payload of [{}, { email: '' }, { email: 'bob@example.org' }, { email: 'alice@example.org.evil' }, { email: 7 }]) {
      const refused = await act('/expert/account/deactivate', alice, payload);
      expect(refused.status, JSON.stringify(payload)).toBe(400);
      expect(await refused.json()).toMatchObject({ error: { code: 'EMAIL_CONFIRMATION_MISMATCH' } });
    }
    expect(await disabled(alice)).toBeNull();
    expect((await get('/expert/settings', alice.cookie)).status).toBe(200);
    const done = await act('/expert/account/deactivate', alice, { email: ' Alice@Example.org ' });
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ deactivated: true });
    expect(await disabled(alice)).not.toBeNull();
    expect(await disabled(bob)).toBeNull();
    expect(await count('SELECT count(*) AS n FROM session s JOIN "user" u ON u.id=s."userId" WHERE u.email=$1', ['alice@example.org'])).toBe(0);
    expect((await get('/expert/settings', alice.cookie)).status).toBe(302);
    expect((await act('/expert/account/deactivate', alice, { email: 'alice@example.org' })).status).toBe(401);
    expect((await get('/expert/settings', bob.cookie)).status).toBe(200);
    // An account with no number can deactivate too.
    const unlinked = await person('unlinked@example.org');
    expect((await act('/expert/account/deactivate', unlinked, { email: 'unlinked@example.org' })).status).toBe(200);
    expect(await disabled(unlinked)).not.toBeNull();
  });

  it('pauses the invitations when the specialist deactivates the account (D-E24-9), once, in the same transaction', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    const expert = await onboard(alice, NUMBER);
    const bobExpert = await onboard(bob, OTHER_NUMBER);
    const row = async (id: string) => (await owner.query<{ self_paused_at: Date | null; review_status: string }>('SELECT self_paused_at,review_status FROM experts WHERE id=$1', [id])).rows[0]!;
    const paused = (id: string) => count(`SELECT count(*) AS n FROM expert_review_events WHERE expert_id=$1 AND kind='paused'`, [id]);
    expect(await eligible(expert.id)).toBe(true);
    // A wrong e-mail writes nothing: no pause, no deactivation.
    expect((await act('/expert/account/deactivate', alice, { email: 'bob@example.org' })).status).toBe(400);
    expect((await row(expert.id)).self_paused_at).toBeNull();
    expect(await paused(expert.id)).toBe(0);
    expect((await get('/expert/settings', alice.cookie)).status).toBe(200);
    // Atomicity: a failure in the revocation (an owner that is not this account's) leaves the pause undone.
    const { deactivateExpertAccount } = await import('../src/expert-portal/service.js');
    await expect(deactivateExpertAccount(portalPool, alice.userId, randomUUID(), alice.email, alice.email)).rejects.toMatchObject({ code: 'ACCOUNT_DEACTIVATED' });
    expect((await row(expert.id)).self_paused_at).toBeNull();
    expect(await paused(expert.id)).toBe(0);
    expect(await count('SELECT count(*) AS n FROM public_owners WHERE user_id=$1 AND disabled_at IS NOT NULL', [alice.userId])).toBe(0);
    // The real thing: paused once, ineligible, the other specialist untouched.
    expect((await act('/expert/account/deactivate', alice, { email: alice.email })).status).toBe(200);
    expect((await row(expert.id)).self_paused_at).not.toBeNull();
    expect(await paused(expert.id)).toBe(1);
    expect(await eligible(expert.id)).toBe(false);
    expect((await owner.query(`SELECT actor FROM expert_review_events WHERE expert_id=$1 AND kind='paused'`, [expert.id])).rows).toEqual([{ actor: 'expert' }]);
    expect((await row(bobExpert.id)).self_paused_at).toBeNull();
    expect(await eligible(bobExpert.id)).toBe(true);
  });

  it('does not duplicate the pause event, does not touch a suspension, and deactivates an account with no number', async () => {
    const alice = await person('alice@example.org');
    const carol = await person('carol@example.org');
    const unlinked = await person('unlinked@example.org');
    const expert = await onboard(alice, NUMBER);
    const suspended = await onboard(carol, OTHER_NUMBER);
    await act('/expert/pause', alice);
    expect((await act('/expert/account/deactivate', alice, { email: alice.email })).status).toBe(200);
    expect(await count(`SELECT count(*) AS n FROM expert_review_events WHERE expert_id=$1 AND kind='paused'`, [expert.id])).toBe(1);
    await owner.query(`UPDATE experts SET review_status='suspended' WHERE id=$1`, [suspended.id]);
    expect((await act('/expert/account/deactivate', carol, { email: carol.email })).status).toBe(200);
    expect((await owner.query('SELECT review_status,self_paused_at FROM experts WHERE id=$1', [suspended.id])).rows[0]).toMatchObject({ review_status: 'suspended' });
    expect((await act('/expert/account/deactivate', unlinked, { email: unlinked.email })).status).toBe(200);
    expect(await count('SELECT count(*) AS n FROM public_owners WHERE disabled_at IS NOT NULL')).toBe(3);
  });

  it('gives every portal page the monogram, the landing language picker and the footer, in English and Portuguese', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    const pages: [string, string | undefined][] = [['/expert', alice.cookie], ['/expert/history', alice.cookie], ['/expert/settings', alice.cookie], ['/app', alice.cookie], ['/app/account', alice.cookie],
      ['/sign-in', undefined], ['/consent?client_id=x', undefined]];
    for (const [path, cookie] of pages) for (const lang of ['en', 'pt-BR']) {
      const label = `${path} ${lang}`;
      const response = await get(`${path}${path.includes('?') ? '&' : '?'}lang=${lang}`, cookie);
      const html = await response.text();
      expect([200, 400], label).toContain(response.status);
      expect(html, label).toContain('<img class="brand-monogram" src="/experts/assets/askhuman-monogram.svg" alt="" width="27" height="27">');
      expect(html, label).toContain('<form class="language-picker" method="get"');
      expect(html, label).toContain(`<option value="${lang}" lang="${lang}"`);
      expect(html, label).toContain('<footer class="container landing-footer">');
      expect(html, label).toContain(`mailto:${TEST_SUPPORT_EMAIL}`);
      expect(html, label).toContain('src="/experts/assets/askhuman-logo.svg"');
      expect(html, label).not.toMatch(/Overview|Visão geral|Your agent|Seu agente/);
      expect(html.match(/<script\b[^>]*>/g)?.length, label).toBe(1);
    }
  });

  it('serves the script of the language picker next to the others', async () => {
    for (const file of ['language.js', 'sign-in.js', 'consent.js', 'app.js', 'expert.js', 'admin.js']) {
      const response = await get(`/portal-assets/${file}`);
      expect(response.status, file).toBe(200);
      expect(await response.text(), file).toContain('language-picker');
    }
  });
});

describe('M24.3 the privacy route with e-mail and LinkedIn', () => {
  const full = { discloseName: true, discloseLocation: false, discloseOrganization: false, publicOrganization: '', acceptDocuments: false, acceptImages: false,
    acceptAudio: false, discloseEmail: true, discloseLinkedin: true };
  const stored = async (who: Person) => (await owner.query<Record<string, boolean | number>>(
    `SELECT p.disclose_name,p.disclose_email,p.disclose_linkedin,p.version FROM expert_privacy_settings p JOIN expert_accounts a ON a.expert_id=p.expert_id WHERE a.user_id=$1`, [who.userId])).rows[0];

  it('saves the new keys, refuses missing, extra and non-boolean keys, and refuses contact without the name, writing nothing', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    expect(await stored(alice)).toMatchObject({ disclose_name: true, disclose_email: true, disclose_linkedin: true, version: 1 });
    const saved = await act('/expert/privacy', alice, { ...full, discloseLinkedin: false });
    expect(saved.status).toBe(200);
    expect(await stored(alice)).toMatchObject({ disclose_email: true, disclose_linkedin: false, version: 2 });
    const missing: Record<string, unknown> = { ...full };
    delete missing.discloseEmail;
    for (const payload of [missing, { ...full, extra: true }, { ...full, discloseEmail: 'yes' }, { ...full, discloseLinkedin: 1 }]) {
      const response = await act('/expert/privacy', alice, payload);
      expect(response.status, JSON.stringify(payload)).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'PRIVACY_INVALID' } });
    }
    const forbidden = await act('/expert/privacy', alice, { ...full, discloseName: false });
    expect(forbidden.status).toBe(400);
    const body = JSON.stringify(await forbidden.json());
    expect(body).toContain('PRIVACY_CONTACT_REQUIRES_NAME');
    expect(body).not.toContain(profile.name);
    expect(await stored(alice)).toMatchObject({ disclose_name: true, disclose_email: true, disclose_linkedin: false, version: 2 });
  });

  it('renders the two boxes, enabled only with the name checked, and the translated message', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    const box = (html: string, name: string) => html.match(new RegExp(`<input type="checkbox" role="switch" id="v-[a-z]+" name="${name}"[^>]*>`))![0];
    const on = await page('/expert?lang=en', alice);
    expect(box(on, 'discloseEmail')).toContain(' checked');
    expect(box(on, 'discloseEmail')).not.toContain('disabled');
    await act('/expert/privacy', alice, { ...full, discloseName: false, discloseEmail: false, discloseLinkedin: false });
    const off = await page('/expert?lang=pt-BR', alice);
    expect(box(off, 'discloseEmail')).toContain(' disabled');
    expect(box(off, 'discloseLinkedin')).toContain(' disabled');
    expect(off).toContain('compartilhado junto com o nome');
  });
});

describe('M24.4 the last step of the activation: POST /expert/participation', () => {
  const events = async (expertId: string) => ({
    optIns: await count(`SELECT count(*) AS n FROM whatsapp_participation_events e JOIN expert_channel_identities i ON i.id=e.identity_id WHERE i.expert_id=$1 AND e.kind='opt_in' AND e.origin='web'`, [expertId]),
    charges: await count(`SELECT count(*) AS n FROM expert_preference_events WHERE expert_id=$1 AND setting='charges'`, [expertId]),
    submitted: await count(`SELECT count(*) AS n FROM expert_review_events WHERE expert_id=$1 AND kind='submitted'`, [expertId]),
  });
  const consent = async (expertId: string) => (await owner.query<{ at: Date | null; version: string | null }>(
    `SELECT invitation_consent_at AS at,consent_version AS version FROM expert_channel_identities WHERE expert_id=$1`, [expertId])).rows[0]!;
  const ready = async (who: Person) => { await link(who); expect((await act('/expert/profile', who, profile)).status).toBe(200); return (await expertOf(who))!; };

  it('records the terms and the free participation together, once, with the audit of each and the submission for review', async () => {
    const alice = await person('alice@example.org');
    const expert = await ready(alice);
    expect(await eligible(expert.id)).toBe(false);
    const response = await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ accepted: true, changed: { terms: true, free: true } });
    expect(await eligible(expert.id)).toBe(true);
    expect((await consent(expert.id)).version).toBe(WHATSAPP_CONSENT_VERSION);
    expect(await events(expert.id)).toEqual({ optIns: 1, charges: 1, submitted: 1 });
    expect((await owner.query(`SELECT old_value,new_value,origin FROM expert_preference_events WHERE expert_id=$1`, [expert.id])).rows).toEqual([{ old_value: 'on', new_value: 'off', origin: 'expert' }]);
    const page1 = await page('/expert', alice);
    expect(page1).toContain('Available for invitations');
    expect(page1).not.toMatch(/id="activation"|id="participate"/);
    // Repeating it changes nothing and records nothing (a newer opt-in would invalidate open invitations).
    const first = (await consent(expert.id)).at;
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toEqual({ accepted: true, changed: { terms: false, free: false } });
    expect((await consent(expert.id)).at).toEqual(first);
    expect(await events(expert.id)).toEqual({ optIns: 1, charges: 1, submitted: 1 });
  });

  it('refuses a version that is not the current one, an absent one, and an account with no number, writing nothing', async () => {
    const alice = await person('alice@example.org');
    expect((await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).status).toBe(409);
    const expert = await ready(alice);
    for (const payload of [{ version: 'whatsapp-participation-0' }, {}, { version: 1 }, { version: null }]) {
      const response = await act('/expert/participation', alice, payload);
      expect(response.status, JSON.stringify(payload)).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'TERMS_VERSION_CHANGED' } });
    }
    expect((await consent(expert.id)).at).toBeNull();
    expect((await expertOf(alice))!.charges).toBe(true);
    expect(await events(expert.id)).toEqual({ optIns: 0, charges: 0, submitted: 0 });
  });

  it('is all or nothing: a failure in the free choice leaves no consent behind', async () => {
    const alice = await person('alice@example.org');
    const expert = await ready(alice);
    await owner.query(`CREATE FUNCTION m244_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'm244 injected failure'; END $$`);
    await owner.query(`CREATE TRIGGER m244_fail BEFORE INSERT ON expert_preference_events FOR EACH ROW EXECUTE FUNCTION m244_fail()`);
    try {
      const failed = await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION });
      expect(failed.status).toBeGreaterThanOrEqual(500);
    } finally {
      await owner.query('DROP TRIGGER m244_fail ON expert_preference_events');
      await owner.query('DROP FUNCTION m244_fail()');
    }
    expect((await consent(expert.id)).at).toBeNull();
    expect((await expertOf(alice))!.charges).toBe(true);
    expect(await events(expert.id)).toEqual({ optIns: 0, charges: 0, submitted: 0 });
    expect(await eligible(expert.id)).toBe(false);
    expect((await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).status).toBe(200);
    expect(await eligible(expert.id)).toBe(true);
  });

  it('records only the part that is missing: after a STOP the terms, after CHARGE ON the free choice', async () => {
    const alice = await person('alice@example.org');
    const expert = await onboard(alice);
    await arrive(NUMBER, 'STOP');
    expect(await eligible(expert.id)).toBe(false);
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ changed: { terms: true, free: false } });
    expect(await eligible(expert.id)).toBe(true);
    expect(await events(expert.id)).toMatchObject({ optIns: 2, charges: 1 });
    await owner.query(`UPDATE experts SET charges=true WHERE id=$1`, [expert.id]);
    const charging = await page('/expert', alice);
    expect(charging).toContain('id="participate"');
    expect(charging).toContain('2 of 3 steps done');
    expect(await (await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).json()).toMatchObject({ changed: { terms: false, free: true } });
    expect(await eligible(expert.id)).toBe(true);
    expect(await events(expert.id)).toMatchObject({ optIns: 2, charges: 2 });
  });

  it('never lets one account record the participation of another', async () => {
    const alice = await person('alice@example.org');
    const bob = await person('bob@example.org');
    const first = await ready(alice);
    const second = await (async () => { await link(bob, OTHER_NUMBER); expect((await act('/expert/profile', bob, profile)).status).toBe(200); return (await expertOf(bob))!; })();
    expect((await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).status).toBe(200);
    expect((await consent(first.id)).at).not.toBeNull();
    expect((await consent(second.id)).at).toBeNull();
    expect((await expertOf(bob))!.charges).toBe(true);
  });
});

describe('M24.4 the availability chip follows the real eligibility', () => {
  const chip = async (who: Person) => (await page('/expert?lang=en', who)).match(/<span class="chip[^"]*">([^<]+)<\/span>/)![1]!;

  it('shows Available exactly when expert_is_eligible says so, for each reason that withdraws it', async () => {
    const alice = await person('alice@example.org');
    expect(await chip(alice)).toBe('Activation pending');
    await link(alice);
    const expert = (await expertOf(alice))!;
    expect(await chip(alice)).toBe('Activation pending');
    await act('/expert/profile', alice, profile);
    expect(await chip(alice)).toBe('Activation pending');
    await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION });

    const matrix: [string, string | undefined, string, string | undefined][] = [
      ['eligible', undefined, 'Available for invitations', undefined],
      ['paused', `UPDATE experts SET self_paused_at=clock_timestamp() WHERE id=$1`, 'Invitations paused', `UPDATE experts SET self_paused_at=NULL WHERE id=$1`],
      ['suspended', `UPDATE experts SET review_status='suspended' WHERE id=$1`, 'Suspended', `UPDATE experts SET review_status='approved' WHERE id=$1`],
      ['paused and suspended', `UPDATE experts SET review_status='suspended',self_paused_at=clock_timestamp() WHERE id=$1`, 'Suspended', `UPDATE experts SET review_status='approved',self_paused_at=NULL WHERE id=$1`],
      ['charging', `UPDATE experts SET charges=true WHERE id=$1`, 'Activation pending', `UPDATE experts SET charges=false WHERE id=$1`],
      ['needs information', `UPDATE experts SET review_status='needs_information' WHERE id=$1`, 'Available for invitations', `UPDATE experts SET review_status='approved' WHERE id=$1`],
    ];
    for (const [name, apply, expected, undo] of matrix) {
      if (apply) await owner.query(apply, [expert.id]);
      expect(await chip(alice), name).toBe(expected);
      expect(await eligible(expert.id), name).toBe(expected === 'Available for invitations');
      if (undo) await owner.query(undo, [expert.id]);
    }
    await arrive(NUMBER, 'STOP');
    expect(await eligible(expert.id)).toBe(false);
    expect(await chip(alice)).toBe('Activation pending');
    expect((await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION })).status).toBe(200);
    expect(await chip(alice)).toBe('Available for invitations');
    // The pause the person chooses in Settings shows on the profile, and resuming brings the chip back.
    await act('/expert/pause', alice);
    expect(await chip(alice)).toBe('Invitations paused');
    await act('/expert/resume', alice);
    expect(await chip(alice)).toBe('Available for invitations');
  });

  it('removes the activation panel for good once complete and brings back only the step a STOP took away', async () => {
    const alice = await person('alice@example.org');
    await link(alice);
    const early = await page('/expert', alice);
    expect(early).toContain('id="activation"');
    expect(early).toContain('id="about-form"');
    await act('/expert/profile', alice, profile);
    await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION });
    expect(await page('/expert', alice)).not.toContain('id="activation"');
    expect(await page('/expert?lang=pt-BR', alice)).not.toContain('id="activation"');
    await arrive(NUMBER, 'STOP');
    const stopped = await page('/expert', alice);
    expect(stopped).toContain('id="activation"');
    expect(stopped.match(/<li class="step/g)).toHaveLength(1);
    expect(stopped).toContain('id="step-participation"');
    await act('/expert/participation', alice, { version: WHATSAPP_CONSENT_VERSION });
    expect(await page('/expert', alice)).not.toContain('id="activation"');
  });
});

describe('M24.4 saving the details and the visibility with one click', () => {
  const full = { discloseName: true, discloseLocation: false, discloseOrganization: false, publicOrganization: '', acceptDocuments: false, acceptImages: false,
    acceptAudio: false, discloseEmail: true, discloseLinkedin: true };
  const stored = async (who: Person) => (await owner.query<Record<string, string | boolean>>(`SELECT p.disclose_name,p.disclose_email,p.disclose_linkedin,p.disclose_organization,p.public_organization,e.name,e.email
    FROM experts e JOIN expert_accounts a ON a.expert_id=e.id JOIN expert_privacy_settings p ON p.expert_id=e.id WHERE a.user_id=$1`, [who.userId])).rows[0];

  it('saves both parts when both are valid, and each part on its own when the other has nothing to save', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    expect((await act('/expert/profile', alice, { ...profile, name: 'New Name', country: 'Brasil' })).status).toBe(200);
    expect((await act('/expert/privacy', alice, { ...full, discloseOrganization: true, publicOrganization: 'Acme', discloseLinkedin: false })).status).toBe(200);
    expect(await stored(alice)).toMatchObject({ name: 'New Name', disclose_organization: true, public_organization: 'Acme', disclose_linkedin: false, disclose_email: true });
    const html = await page('/expert', alice);
    expect(html).toContain('<p id="a-line">Research methods · Acme</p>');
    expect(html).toContain('<div id="a-email">specialist@example.test</div>');
    expect(html).toContain('<div id="a-linkedin" hidden></div>');
    expect(html).toContain('value="New Name"');
    expect(html).toMatch(/name="discloseOrganization"[^>]* checked/);
  });

  it('keeps the part that is valid when the other is refused: invalid data does not undo the visibility, and the refusal names its field', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    const privacy = await act('/expert/privacy', alice, { ...full, discloseOrganization: true, publicOrganization: 'Acme' });
    const data = await act('/expert/profile', alice, { ...profile, name: 'Changed', email: 'not-an-email' });
    expect(privacy.status).toBe(200);
    expect(data.status).toBe(400);
    expect(await data.json()).toMatchObject({ error: { code: 'PROFILE_INVALID' }, fields: { email: 'email' } });
    expect(await stored(alice)).toMatchObject({ name: profile.name, disclose_organization: true, public_organization: 'Acme' });
  });

  it('keeps the data that is valid when the visibility is refused, and says which rule refused it', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    const data = await act('/expert/profile', alice, { ...profile, name: 'Changed' });
    const bad = [
      [{ ...full, discloseName: false }, 'PRIVACY_CONTACT_REQUIRES_NAME'],
      [{ ...full, discloseOrganization: true, publicOrganization: '' }, 'PRIVACY_INVALID'],
      [{ ...full, publicOrganization: 'write me at ana@example.test' }, 'PERSONAL_CONTACT_NOT_ALLOWED'],
    ] as const;
    expect(data.status).toBe(200);
    for (const [payload, code] of bad) {
      const response = await act('/expert/privacy', alice, payload);
      expect(response.status, code).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code } });
    }
    expect(await stored(alice)).toMatchObject({ name: 'Changed', disclose_name: true, disclose_email: true, disclose_organization: false });
  });

  it('renders the saved attachment choices as hidden values that the next save carries, with no control for them', async () => {
    const alice = await person('alice@example.org');
    await onboard(alice);
    await act('/expert/privacy', alice, { ...full, acceptDocuments: true, acceptAudio: true });
    const html = await page('/expert', alice);
    expect(html).toContain('<input type="hidden" name="acceptDocuments" value="true">');
    expect(html).toContain('<input type="hidden" name="acceptImages" value="false">');
    expect(html).toContain('<input type="hidden" name="acceptAudio" value="true">');
    expect(html).not.toMatch(/type="checkbox"[^>]*name="accept/);
  });
});

describe('M21.5 the privileges of the three runtime roles', () => {
  const denied = (pool: DatabasePool, sql: string, parameters: unknown[] = []) => expect(pool.query(sql, parameters)).rejects.toMatchObject({ code: '42501' });

  it('keeps the link code write-only and the review, wallet and message text out of the portal role', async () => {
    const alice = await person('alice@example.org');
    await requestCode(alice);
    await denied(portalPool, 'SELECT code_hash FROM expert_web_link_challenges');
    await denied(portalPool, 'SELECT * FROM expert_web_link_challenges');
    await denied(portalPool, 'SELECT wallet_address FROM experts');
    await denied(portalPool, 'SELECT alias FROM experts');
    await denied(portalPool, 'SELECT telegram_user_id FROM experts');
    await denied(portalPool, `UPDATE experts SET review_status='approved'`);
    await denied(portalPool, `UPDATE experts SET review_note='x'`);
    await denied(portalPool, 'INSERT INTO experts(name,specialty) VALUES($1,$1)', ['x']);
    await denied(portalPool, 'DELETE FROM experts');
    await denied(portalPool, 'INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [alice.userId, randomUUID()]);
    await denied(portalPool, 'SELECT content FROM messages');
    await denied(portalPool, 'SELECT * FROM channel_outbox');
    await denied(portalPool, 'UPDATE expert_channel_identities SET external_user_id=$1', ['1@lid']);
    await denied(portalPool, 'UPDATE expert_channel_identities SET active=false');
    await denied(portalPool, 'DELETE FROM expert_review_events');
    await denied(portalPool, `UPDATE expert_review_events SET kind='approved'`);
    await denied(portalPool, `UPDATE expert_web_link_challenges SET attempts=0`);
    await denied(portalPool, `INSERT INTO whatsapp_participation_events(identity_id,input_event_id,kind,policy) VALUES($1,$2,'stop','x')`, [randomUUID(), randomUUID()]);
    expect((await portalPool.query('SELECT state FROM expert_web_link_challenges')).rows).toEqual([{ state: 'pending' }]);
    await assertAccountDatabaseRole(portalPool, PORTAL_ROLE);
  });

  it('lets the worker settle a challenge and bind the account, but never create a challenge, and keeps the API role away from the portal tables', async () => {
    await denied(workerPool, `INSERT INTO expert_web_link_challenges(user_id,code_hash,account_hint) VALUES('u','${sha256('x')}','x')`);
    await denied(workerPool, 'DELETE FROM expert_accounts');
    await denied(workerPool, 'UPDATE expert_accounts SET user_id=$1', ['x']);
    await denied(workerPool, `UPDATE expert_review_events SET kind='approved'`);
    await denied(apiPool, 'SELECT 1 FROM expert_accounts');
    await denied(apiPool, 'SELECT 1 FROM expert_review_events');
    await denied(apiPool, 'SELECT 1 FROM expert_web_link_challenges');
    await denied(apiPool, `UPDATE experts SET review_status='approved'`);
    await denied(apiPool, `UPDATE experts SET self_paused_at=NULL`);
    expect((await apiPool.query('SELECT expert_is_eligible($1,$2) AS ok', [randomUUID(), account.namespace])).rows).toEqual([{ ok: false }]);
  });
});

describe('M21.5.1 migration 032 against a scratch database', () => {
  const scratchName = 'askhuman_expert032_test';
  let scratch: DatabasePool;
  const scratchUrl = () => { const target = new URL(url); target.pathname = `/${scratchName}`; return target.toString(); };
  beforeAll(async () => {
    await owner.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`);
    await owner.query(`CREATE DATABASE ${scratchName}`);
    scratch = createPool(scratchUrl());
    scratch.on('error', () => undefined);
    await runMigrations(scratch);
  }, 120_000);
  // DROP DATABASE forces a checkpoint that syncs every file the whole suite created (about 30,000 after the per-test TRUNCATEs):
  // 50 to 70 s on Docker for Windows, so the former 60 s limit failed by chance and failed more as tests were added.
  afterAll(async () => { await scratch?.end(); await owner.query(`DROP DATABASE IF EXISTS ${scratchName} WITH (FORCE)`); }, 180_000);

  it('protects the rollback while portal data exists and removes everything when none does', async () => {
    const down = await readFile(new URL('../src/db/migrations/032_expert_portal.down.sql', import.meta.url), 'utf8');
    const up = await readFile(new URL('../src/db/migrations/032_expert_portal.up.sql', import.meta.url), 'utf8');
    const expert = (await scratch.query<{ id: string }>(`INSERT INTO experts(name,specialty,telegram_user_id) VALUES('n','s',1) RETURNING id`)).rows[0]!.id;
    for (const [name, change, undo] of [
      ['a suspension', `UPDATE experts SET review_status='suspended'`, `UPDATE experts SET review_status='pending_review'`],
      ['a pause', `UPDATE experts SET self_paused_at=now()`, `UPDATE experts SET self_paused_at=NULL`],
      ['a review event', `INSERT INTO expert_review_events(expert_id,kind,actor) SELECT id,'submitted','expert' FROM experts`, null],
    ] as const) {
      await scratch.query(change);
      await expect(scratch.query(down), name).rejects.toThrow('EXPERT_PORTAL_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN');
      if (undo) await scratch.query(undo);
    }
    // The event is append-only, so the rollback check is repeated on a clean database for the removal itself.
    await scratch.query('TRUNCATE experts CASCADE');
    expect(expert).toBeTruthy();
    await scratch.query(down);
    const left = (await scratch.query<{ name: string }>(`SELECT table_name AS name FROM information_schema.tables WHERE table_schema='public'
      AND table_name IN ('expert_accounts','expert_review_events','expert_web_link_challenges')`)).rows;
    expect(left).toEqual([]);
    expect((await scratch.query(`SELECT 1 FROM pg_proc WHERE proname IN ('expert_is_eligible','expert_can_participate')`)).rowCount).toBe(0);
    expect((await scratch.query(`SELECT 1 FROM information_schema.columns WHERE table_name='experts' AND column_name IN ('review_status','review_note','self_paused_at','linkedin_url')`)).rowCount).toBe(0);
    expect((await scratch.query(`SELECT is_nullable FROM information_schema.columns WHERE table_name='whatsapp_participation_events' AND column_name='input_event_id'`)).rows).toEqual([{ is_nullable: 'NO' }]);
    // And the migration applies again on top of the rolled-back schema.
    await scratch.query(up);
    expect((await scratch.query(`SELECT 1 FROM information_schema.columns WHERE table_name='experts' AND column_name='review_status'`)).rowCount).toBe(1);
  });
});
