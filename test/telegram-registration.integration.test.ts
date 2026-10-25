import { automaticSpecialist } from './helpers/specialist-session.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { FastifyInstance } from 'fastify';
import { readdir, readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { seedExperts } from '../src/db/seed.js';
import { TelegramNoticeService } from '../src/telegram/notices.js';
import { validateRegistrationField } from '../src/telegram/registration.js';

const db = process.env.TEST_DATABASE_URL;
if (!db || !new URL(db).pathname.endsWith('_test')) throw new Error('TEST_DATABASE_URL must name a _test database');
const user = 620001;
const secret = 'registration-test-secret';
const details = ['Renée Silva', 'Research', 'MSc in Epidemiology, Example University', 'renee@example.com', '+55 (11) 98765-4321'];
const phone = '+5511987654321';
let pool: DatabasePool;
let app: FastifyInstance;
let sequence = 100;
let notices: { user: string; content: string }[];
let logs: string[];
let failDelivery = false;
let attempts = 0;
const messenger = {
  sendMessage() { return Promise.resolve(1000); },
  sendNotice(target: string, content: string) {
    attempts++;
    if (failDelivery) return Promise.reject(new Error(details.join(' ')));
    notices.push({ user: target, content });
    return Promise.resolve();
  },
};
function makeApp() {
  const install=automaticSpecialist(pool,messenger);
  const instance=buildApp({ privacy: syntheticPrivacy, pool, telegram: { messenger, webhookSecret: secret },
    logger: { level: 'info', redact: [], stream: { write(line) { logs.push(line); } } } });
  install(instance);return instance;
}
beforeAll(async () => { pool = createPool(db); await runMigrations(pool); });
beforeEach(async () => {
  await pool.query('TRUNCATE expert_registration_drafts,telegram_updates,telegram_notices,telegram_messages,messages,calls,experts CASCADE');
  notices = []; logs = []; attempts = 0; failDelivery = false;
  app = makeApp();
});
afterEach(async () => {
  vi.restoreAllMocks(); await app.close();
  await pool.query('TRUNCATE expert_registration_drafts');
});
afterAll(async () => { await pool?.end(); });
function send(text: string | undefined, options: { user?: number; update?: number; message?: number;
  type?: string; chatId?: number; noChat?: boolean; secret?: string; reply?: number } = {}) {
  const sender = options.user ?? user;
  const id = options.update ?? ++sequence;
  return app.inject({ method: 'POST', url: '/telegram/webhook',
    headers: { 'x-telegram-bot-api-secret-token': options.secret ?? secret },
    payload: { update_id: id, message: { message_id: options.message ?? id, from: { id: sender },
      ...(!options.noChat ? { chat: { id: options.chatId ?? sender, type: options.type ?? 'private' } } : {}),
      ...(text !== undefined ? { text } : {}),
      ...(options.reply !== undefined ? { reply_to_message: { message_id: options.reply } } : {}) } } });
}
const lastNotice = () => notices.at(-1)!.content;
async function draft(sender = user) {
  return (await pool.query<{ step: number; name: string | null }>(
    'SELECT step,name FROM expert_registration_drafts WHERE telegram_user_id=$1', [sender])).rows[0];
}
async function completeDraft() {
  await send('/register');
  for (const value of details) expect((await send(value)).statusCode).toBe(200);
}
async function expert() {
  return (await pool.query<{ id: string; name: string; specialty: string; education: string; email: string;
    phone: string; charges: boolean; contact: string | null; identity_disclosure: string; alias: string;
    wallet_address: string | null; identity_window_id: string | null }>(
    'SELECT * FROM experts WHERE telegram_user_id=$1', [user])).rows[0]!;
}

describe('Telegram specialist registration', () => {
  it.each(['Hello', '/settings', '/wallet 11111111111111111111111111111112', '/unknown', undefined])(
    'invites an unregistered private sender for message %j without storing their message or creating a draft', async text => {
      await send(text);
      expect(notices).toHaveLength(1); expect(notices[0]!.user).toBe(String(user));
      expect(lastNotice()).toContain('/register'); expect(lastNotice()).toContain('Welcome to AskHuman');
      expect(await draft()).toBeUndefined();
      expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
      expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
      expect(logs.join('')).toContain('registration_invited');
      expect(logs.join('')).not.toContain(String(user));
    });

  it('deduplicates automatic invitations across concurrent delivery and restart, then begins only on /register', async () => {
    const id = ++sequence;
    await Promise.all([send('Hello', { update: id }), send('Hello', { update: id })]);
    await app.close(); app = makeApp();
    await send('Hello', { update: id });
    expect(attempts).toBe(1); expect(await draft()).toBeUndefined();
    await send('/register'); expect(await draft()).toMatchObject({ step: 0 });
    await send(details[0]); expect(await draft()).toMatchObject({ step: 1, name: details[0] });
  });

  it('invites on an unknown sender Reply without leaking consultation data or accepting an answer', async () => {
    await send('A message replying to a question', { reply: 1000 });
    expect(lastNotice()).toContain('/register');
    expect(lastNotice()).not.toContain('question');
    expect((await pool.query('SELECT 1 FROM messages')).rowCount).toBe(0);
    expect(await draft()).toBeUndefined();
  });

  it('preserves standalone guidance for registered specialists instead of inviting them to register', async () => {
    await completeDraft(); await send('/confirm');
    await send('Hello'); expect(lastNotice()).toContain('no active consultation session');
    expect(lastNotice()).not.toContain('Welcome to AskHuman');
    expect(await draft()).toBeUndefined();
  });

  it('collects five fields and activates only after confirmation, without exposing private fields through HTTP or MCP', async () => {
    await send('/start'); expect(lastNotice()).toContain('/register');
    await completeDraft();
    expect(await draft()).toMatchObject({ step: 5, name: details[0] });
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    expect(lastNotice()).toContain('/confirm'); expect(lastNotice()).toContain(details[2]);
    expect(lastNotice()).toContain('charging on');
    expect((await send('/confirm')).statusCode).toBe(200);
    const saved = await expert();
    expect(saved).toMatchObject({ name: details[0], specialty: details[1], education: details[2], email: details[3],
      phone, charges: true, contact: null, wallet_address: null, identity_disclosure: 'hidden' });
    expect(await draft()).toBeUndefined();
    const context = await app.inject({ method: 'GET', url: '/consultation-context' });
    expect(context.statusCode).toBe(200);
    expect(context.body).toContain(saved.alias);
    const call = await app.inject({ method: 'POST', url: '/calls',
      payload: { expertId: saved.id, question: 'What should we consider?', topic: 'Research' } });
    expect(call.statusCode).toBe(201);
    const answer = await app.inject({ method: 'GET', url: `/calls/${call.json<{ callId: string }>().callId}` });
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const client = new Client({ name: 'registration-test', version: '1' });
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', origin)) as Transport);
      const result = await client.callTool({ name: 'get_consultation_context', arguments: {} });
      for (const value of [details[0]!, details[2]!, details[3]!, phone, String(user)]) {
        expect(context.body + call.body + answer.body + JSON.stringify(result) + logs.join('')).not.toContain(value);
      }
      for (const key of ['education', 'email', 'phone']) expect(JSON.stringify(result)).not.toContain(`"${key}"`);
    } finally { await client.close(); }
    expect((await pool.query('SELECT action FROM expert_profile_events')).rows).toEqual([{ action: 'created' }]);
    await send('/profile'); expect(lastNotice()).toContain(phone); expect(lastNotice()).toContain(details[2]);
  });

  it('persists and resumes drafts after restart, supports back and explicit restart', async () => {
    await send('/register'); await send(details[0]); await send(details[1]);
    await app.close(); app = makeApp();
    await send('/start'); expect(lastNotice()).toContain('Step 3 of 5');
    await send('/back'); expect(lastNotice()).toContain('Step 2 of 5');
    await send('Data Science'); expect(await draft()).toMatchObject({ step: 2 });
    await send('/register'); expect(lastNotice()).toContain('Step 3 of 5');
    await send('/register restart'); expect(await draft()).toEqual({ step: 0, name: null });
  });

  it('deduplicates concurrent field updates and confirmation, including replay after restart', async () => {
    await send('/register'); const id = ++sequence;
    await Promise.all([send(details[0], { update: id }), send(details[0], { update: id })]);
    expect(await draft()).toMatchObject({ step: 1 }); expect(attempts).toBe(2);
    for (const value of details.slice(1)) await send(value);
    const confirmation = ++sequence;
    await Promise.all([send('/confirm', { update: confirmation }), send('/confirm', { update: confirmation })]);
    const before = attempts;
    await app.close(); app = makeApp();
    await send('/confirm', { update: confirmation });
    await send('/confirm');
    expect(attempts).toBe(before + 1); expect(lastNotice()).toContain('No registration draft');
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(1);
    expect((await pool.query('SELECT 1 FROM expert_profile_events')).rowCount).toBe(1);
  });

  it('rejects invalid values without advancing and requires all fields before activation', async () => {
    await send('/register'); await send('/confirm');
    expect(await draft()).toMatchObject({ step: 0 });
    const invalids = [ ['', 'x'.repeat(121), 'Name\n'], ['x'.repeat(121)],
      ['x'.repeat(1001), 'Degree\u200b'], ['missing-at', 'name@example.com\n'], ['123456789', '+012345678', '+1234567', '+1234567890123456'] ];
    for (let step = 0; step < 5; step++) {
      for (const value of invalids[step]!) {
        await send(value); expect(await draft()).toMatchObject({ step });
      }
      await send(details[step]);
    }
    await send('Unconfirmed text'); expect(await draft()).toMatchObject({ step: 5 });
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
  }, 15_000);

  it('does not collect account data in groups, mismatched or absent private chats or without the secret', async () => {
    for (const options of [{ type: 'group', chatId: -1 }, { chatId: user + 1 }, { noChat: true }]) {
      await send('/register', options); await send(details[0], options);
    }
    expect((await send('/register', { secret: 'wrong' })).statusCode).toBe(401);
    expect(await draft()).toBeUndefined(); expect(notices).toHaveLength(0);
    await send('/register');
    await send(details[0], { type: 'group', chatId: -1 });
    await send('/profile', { type: 'group', chatId: -1 });
    expect(await draft()).toMatchObject({ step: 0 }); expect(notices).toHaveLength(1);
  });

  it('isolates simultaneous registrations by sender and cancels only the caller draft', async () => {
    await Promise.all([send('/register'), send('/register', { user: user + 1 })]);
    await send(details[0]); await send('Other Person', { user: user + 1 });
    await send('/cancel');
    expect(await draft()).toBeUndefined(); expect(await draft(user + 1)).toMatchObject({ name: 'Other Person', step: 1 });
    await send('/profile'); expect(lastNotice()).not.toContain('Other Person');
  });

  it('rejects out-of-order messages instead of saving a previous field in the next step', async () => {
    const first = ++sequence;
    await send('/register', { message: first });
    await send(details[0], { message: first + 2 });
    await send(details[1], { message: first + 1 });
    expect(lastNotice()).toContain('older message'); expect(await draft()).toMatchObject({ step: 1 });
    sequence = first + 3;
    await send(details[1]); expect(await draft()).toMatchObject({ step: 2 });
  });

  it('updates an existing expert without resetting preferences, alias, wallet, window or past calls; seed cannot overwrite edits', async () => {
    await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,wallet_address,contact,charges)
      VALUES ('Original Name','Research',$1,'11111111111111111111111111111112','@old_contact',false)`, [user]);
    const original = await expert();
    const window = (await pool.query<{ id: string }>(`INSERT INTO expert_identity_windows(expert_id,starts_at,expires_at)
      VALUES ($1,now(),now()+interval '1 day') RETURNING id`, [original.id])).rows[0]!;
    await pool.query(`UPDATE experts SET identity_window_id=$2,identity_window_expires_at=now()+interval '1 day',
      identity_disclosure='name' WHERE id=$1`, [original.id, window.id]);
    await completeDraft(); await send('/confirm');
    expect(await expert()).toMatchObject({ id: original.id, alias: original.alias, charges: false,
      wallet_address: original.wallet_address, identity_window_id: window.id, identity_disclosure: 'name', contact: '@old_contact' });
    await seedExperts(pool, { SEED_EXPERT_1_TELEGRAM_ID: String(user) });
    expect(await expert()).toMatchObject({ name: details[0], specialty: details[1] });
    await send('/register'); await send('/cancel'); expect((await expert()).name).toBe(details[0]);
    const context = await app.inject({ method: 'GET', url: '/consultation-context' });
    expect(context.body).toContain(details[0]);
    for (const value of [details[2]!, details[3]!, phone]) expect(context.body).not.toContain(value);
  });

  it('continues to route call replies during profile editing and does not interpret profile commands as answers', async () => {
    await completeDraft(); await send('/confirm');
    const call = await app.inject({ method: 'POST', url: '/calls',
      payload: { expertId: (await expert()).id, question: 'An existing question?', topic: 'Research' } });
    expect(call.statusCode).toBe(201);
    await send('/register');
    await send('A call answer', { reply: 1000 });
    expect(await draft()).toMatchObject({ step: 0 });
    expect((await pool.query("SELECT content FROM messages WHERE author='expert'")).rows).toEqual([{ content: 'A call answer' }]);
    await send('/profile', { reply: 1000 }); expect(lastNotice()).toContain('without Reply');
    expect(await draft()).toMatchObject({ step: 0 });
    await send('/settings'); expect(lastNotice()).toContain('Specialist settings');
    await send(details[0], { reply: 99999 }); expect(await draft()).toMatchObject({ step: 1 });
  });

  it('rolls back activation, draft deletion and update claim if its notice cannot be queued', async () => {
    await completeDraft(); const id = ++sequence;
    vi.spyOn(TelegramNoticeService.prototype, 'enqueue').mockRejectedValueOnce(new Error(details[3]));
    expect((await send('/confirm', { update: id })).statusCode).toBe(500);
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM expert_profile_events')).rowCount).toBe(0);
    expect(await draft()).toMatchObject({ step: 5 });
    expect((await pool.query('SELECT 1 FROM telegram_updates WHERE telegram_update_id=$1', [id])).rowCount).toBe(0);
    expect(logs.join('')).not.toContain(details[3]);
    expect((await send('/confirm', { update: id })).statusCode).toBe(200);
    expect((await pool.query('SELECT 1 FROM experts')).rowCount).toBe(1);
  });

  it('records uncertain notice delivery without replaying it or advancing a field twice', async () => {
    await send('/register'); failDelivery = true; const id = ++sequence;
    expect((await send(details[0], { update: id })).statusCode).toBe(502);
    expect(await draft()).toMatchObject({ step: 1 });
    const before = attempts; failDelivery = false;
    await send(details[0], { update: id }); expect(attempts).toBe(before);
    expect((await pool.query('SELECT status FROM telegram_notices WHERE telegram_update_id=$1', [id])).rows).toEqual([{ status: 'uncertain' }]);
    await send('/register'); expect(lastNotice()).toContain('Step 2 of 5');
    expect(logs.join('')).not.toContain(details[0]);
  });

  it('recognizes bot-addressed commands and guides unsupported media without losing progress', async () => {
    await send('/register@AskHumanBot'); await send(undefined);
    expect(lastNotice()).toContain('Step 1 of 5'); expect(await draft()).toMatchObject({ step: 0 });
    await send('/register extra'); expect(lastNotice()).toContain('Use /start');
    await send('/registr'); expect(lastNotice()).toContain('Unknown registration command');
    expect(await draft()).toMatchObject({ step: 0 });
    await send('/back'); expect(await draft()).toMatchObject({ step: 0 });
    await send('/cancel@AskHumanBot'); expect(await draft()).toBeUndefined();
  });

  it('migrates existing experts additively and permits rollback only without private data or history', async () => {
    const client = await pool.connect();
    const schema = `registration_${randomBytes(6).toString('hex')}`;
    const directory = new URL('../src/db/migrations/', import.meta.url);
    try {
      await client.query('BEGIN');
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET LOCAL search_path TO ${schema}`);
      const earlier = (await readdir(directory)).filter(file => file.endsWith('.up.sql') && file < '013').sort();
      for (const file of earlier) await client.query(await readFile(new URL(file, directory), 'utf8'));
      await client.query("INSERT INTO experts(name,specialty,telegram_user_id,charges) VALUES ('Legacy','Research',1,false)");
      const before = (await client.query<Record<string, unknown>>('SELECT * FROM experts')).rows[0]!;
      const up = await readFile(new URL('013_telegram_registration.up.sql', directory), 'utf8');
      const down = await readFile(new URL('013_telegram_registration.down.sql', directory), 'utf8');
      await client.query(up);
      expect((await client.query('SELECT * FROM experts')).rows[0]).toEqual({ ...before,
        education: null, email: null, phone: null, profile_updated_at: null });
      await client.query(down); await client.query(up);
      await client.query('INSERT INTO expert_registration_drafts(telegram_user_id,last_message_id) VALUES (1,1)');
      await client.query('SAVEPOINT rollback_draft');
      await expect(client.query(down)).rejects.toThrow('TELEGRAM_REGISTRATION_ROLLBACK_REQUIRES_PROFILE_REMOVAL');
      await client.query('ROLLBACK TO SAVEPOINT rollback_draft');
      await client.query('DELETE FROM expert_registration_drafts');
      await client.query("UPDATE experts SET education='Private education'");
      await client.query('SAVEPOINT rollback_profile');
      await expect(client.query(down)).rejects.toThrow('TELEGRAM_REGISTRATION_ROLLBACK_REQUIRES_PROFILE_REMOVAL');
      await client.query('ROLLBACK TO SAVEPOINT rollback_profile');
      expect((await client.query('SELECT education FROM experts')).rows[0]).toEqual({ education: 'Private education' });
    } finally { await client.query('ROLLBACK'); client.release(); }
  });
});

describe('registration input boundaries', () => {
  it.each(['name', 'specialty', 'education', 'email', 'phone'] as const)('rejects controls for %s before trimming', field => {
    for (const value of ['\n', 'value\t', 'value\u0000', 'value\u200b'])
      expect(validateRegistrationField(field, value)).toHaveProperty('error');
  });
  it('supports accented names, exact length limits and formatted international phones', () => {
    expect(validateRegistrationField('name', '  Renée Silva  ')).toEqual({ value: 'Renée Silva' });
    expect(validateRegistrationField('education', 'a'.repeat(1000))).toHaveProperty('value');
    expect(validateRegistrationField('education', 'a'.repeat(1001))).toHaveProperty('error');
    expect(validateRegistrationField('phone', details[4]!)).toEqual({ value: phone });
  });
});
