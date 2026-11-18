import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as BaileysModule from '@whiskeysockets/baileys';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { loadFreeWorkerConfig, startFreeWorker } from '../src/runtime/free-worker.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { runDailyRuntime } from '../src/runtime/operating-hours.js';

// Replace only the external socket and key store. Product composition, filesystem locks,
// lease, PostgreSQL role login, inbox, timers and dispatcher remain real.
const fixture = vi.hoisted((): { socket: unknown; jid: string } => ({ socket: undefined, jid: '15550000001@s.whatsapp.net' }));
vi.mock('@whiskeysockets/baileys', async importOriginal => ({
  ...await importOriginal<typeof BaileysModule>(),
  default: () => fixture.socket,
  useMultiFileAuthState: () => Promise.resolve({ state: {
    creds: { me: { id: fixture.jid }, account: { details: new Uint8Array([1]), accountSignatureKey: new Uint8Array([1]),
      accountSignature: new Uint8Array([1]), deviceSignature: new Uint8Array([1]) } },
    keys: { set: () => Promise.resolve() },
  }, saveCreds: () => Promise.resolve() }),
}));

const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Isolated loopback TEST_DATABASE_URL ending in _test required');
const account = { namespace: `baileys:${randomUUID()}`, accountJid: fixture.jid };
let owner: DatabasePool, worker: DatabasePool, authDir: string;
let running: Awaited<ReturnType<typeof startFreeWorker>> | undefined;
let ev: EventEmitter;
const diagnostics: string[] = [];
const operatingClock = () => new Date('2026-11-12T15:00:00Z');
beforeAll(async () => {
  owner = createPool(url);
  await runMigrations(owner);
  await installFreeDatabaseRoles(owner);
  await owner.query(`ALTER ROLE ${FREE_WORKER_ROLE} LOGIN PASSWORD 'synthetic_worker_password'`);
  const connection = new URL(url);
  connection.username = FREE_WORKER_ROLE; connection.password = 'synthetic_worker_password';
  worker = createPool(connection.toString(), { max: 4 });
});
beforeEach(async () => {
  await owner.query('TRUNCATE experts, investigations, baileys_accounts, channel_inbox_events CASCADE');
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
  authDir = await mkdtemp(join(tmpdir(), 'askhuman-worker-test-'));
  await writeFile(join(authDir, 'askhuman-account.json'), JSON.stringify(account));
  diagnostics.length = 0;
  ev = new EventEmitter();
  fixture.socket = { ev, user: { id: fixture.jid }, end: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn().mockRejectedValue(new Error('NO_EXTERNAL_SEND_IN_STARTUP_TEST')) };
});
afterEach(async () => {
  await running?.stop(); running = undefined;
  await rm(authDir, { recursive: true, force: true });
});
afterAll(async () => { await worker?.end(); await owner?.end(); });
function config() {
  return loadFreeWorkerConfig({ FREE_WORKER_DATABASE_URL: url!,
    PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false', WHATSAPP_ENABLED: 'true', WHATSAPP_PROVIDER: 'baileys',
    WHATSAPP_BAILEYS_AUTH_DIR: authDir, WHATSAPP_ACCOUNT_NAMESPACE: account.namespace, WHATSAPP_ACCOUNT_JID: account.accountJid });
}
async function start() {
  running = await startFreeWorker(worker, config(), code => diagnostics.push(code), syntheticPrivacy, operatingClock);
  ev.emit('connection.update', { connection: 'open' });
  await vi.waitFor(() => expect(running?.healthy()).toBe(true), { timeout: 5000 });
  return running;
}
describe('M3 real worker role, lock and lease (synthetic WhatsApp socket)', () => {
  it('cancels an unsent question from yesterday before authorization or external send', async () => {
    const expert = (await owner.query<{ id: string }>("INSERT INTO experts(name,specialty,charges,preferred_channel,education,email,phone,profile_updated_at) VALUES('Synthetic Hours Specialist','Research',false,'whatsapp','Synthetic education','specialist@example.test','+15550000010',clock_timestamp()) RETURNING id")).rows[0]!;
    const identity = (await owner.query<{ id: string }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
      VALUES($1,'whatsapp',$2,'15550000002@s.whatsapp.net',clock_timestamp(),'whatsapp-participation-1') RETURNING id`, [expert.id, account.namespace])).rows[0]!;
    await owner.query(`INSERT INTO channel_outbox(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy,created_at)
      VALUES($1,'synthetic-overnight','whatsapp-question:synthetic-overnight','question','Synthetic question',repeat('0',64),$2,'synthetic-v1','2026-11-11T15:00:00Z')`, [identity.id, randomUUID()]);
    await start();
    await vi.waitFor(async () => expect((await owner.query<{ state: string; failure_code: string }>('SELECT state,failure_code FROM channel_outbox')).rows[0])
      .toEqual({ state: 'cancelled', failure_code: 'OPERATING_WINDOW_EXPIRED' }));
    expect((fixture.socket as { sendMessage: ReturnType<typeof vi.fn> }).sendMessage).not.toHaveBeenCalled();
    expect((await owner.query('SELECT 1 FROM consultation_response_windows')).rowCount).toBe(0);
  });
  it('releases the real lease and local lock on scheduled close and reacquires them on next opening', async () => {
    let time = new Date('2026-11-12T23:59:58Z');
    const controller = new AbortController();
    let starts = 0, stops = 0;
    const task = runDailyRuntime({ signal: controller.signal, now: () => time, onChange: () => {}, start: async () => {
      const value = await startFreeWorker(worker, config(), code => diagnostics.push(code), syntheticPrivacy, () => time);
      ev.emit('connection.update', { connection: 'open' }); starts++;
      return { healthy: () => value.healthy(), stop: async () => { await value.stop(); stops++; } };
    } });
    try {
      await vi.waitFor(() => expect(starts).toBe(1));
      time = new Date('2026-11-13T00:00:00Z');
      await vi.waitFor(() => expect(stops).toBe(1), { timeout: 5000 });
      await expect(readFile(join(authDir, 'askhuman-session.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await owner.query(`SELECT 1 FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
        WHERE l.locktype='advisory' AND a.usename=$1`, [FREE_WORKER_ROLE])).rowCount).toBe(0);
      time = new Date('2026-11-13T12:00:00Z');
      await vi.waitFor(() => expect(starts).toBe(2), { timeout: 5000 });
    } finally { controller.abort(); await task; }
    expect(stops).toBe(2);
  });
  it('runs the dedicated lifecycle with restricted login, restarts and does no financial writes', async () => {
    const first = await start();
    expect((await worker.query<{ name: string }>('SELECT current_user AS name')).rows[0]?.name).toBe(FREE_WORKER_ROLE);
    expect(diagnostics).not.toContain('BAILEYS_WORKER_FAILED');
    await first.stop(); running = undefined;
    await expect(readFile(join(authDir, 'askhuman-session.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
    await start();
    expect((await owner.query('SELECT 1 FROM call_escrows')).rowCount).toBe(0);
    await expect(worker.query('CREATE TABLE forbidden_worker_table(id int)')).rejects.toMatchObject({ code: '42501' });
  });
  it('refuses an owner credential, missing pin, a changed session and a residual lock before opening a socket', async () => {
    await expect(startFreeWorker(owner, config(), () => {}, syntheticPrivacy, operatingClock)).rejects.toThrow('FREE_WORKER_ROLE_REQUIRED');
    await expect(startFreeWorker(worker, { ...config(), account: { ...account, namespace: `baileys:${randomUUID()}` } }, () => {}, syntheticPrivacy, operatingClock))
      .rejects.toThrow('FREE_WORKER_ACCOUNT_BINDING_REQUIRED');
    await writeFile(join(authDir, 'askhuman-account.json'), JSON.stringify({ ...account, namespace: `baileys:${randomUUID()}` }));
    await expect(startFreeWorker(worker, config(), () => {}, syntheticPrivacy, operatingClock)).rejects.toThrow('FREE_WORKER_ACCOUNT_MISMATCH');
    await writeFile(join(authDir, 'askhuman-account.json'), JSON.stringify(account));
    await writeFile(join(authDir, 'askhuman-session.lock'), 'residual');
    await expect(startFreeWorker(worker, config(), () => {}, syntheticPrivacy, operatingClock)).rejects.toThrow('BAILEYS_SESSION_LOCK_UNAVAILABLE');
    expect(await readFile(join(authDir, 'askhuman-session.lock'), 'utf8')).toBe('residual');
  });
  it('refuses a copied session while a second host owns the PostgreSQL lease', async () => {
    const holder = await owner.connect();
    try {
      await holder.query('SELECT pg_advisory_lock(hashtextextended($1,0))', [account.namespace]);
      await expect(startFreeWorker(worker, config(), () => {}, syntheticPrivacy, operatingClock)).rejects.toThrow('BAILEYS_ACCOUNT_RUNTIME_LOCKED');
      await expect(readFile(join(authDir, 'askhuman-session.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
    } finally { await holder.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [account.namespace]); holder.release(); }
  });
  it('stops processing after actual lease connection loss and releases its local lock on shutdown', async () => {
    const value = await start();
    const lease = (await owner.query<{ pid: number }>(`SELECT a.pid FROM pg_locks l JOIN pg_stat_activity a ON a.pid=l.pid
      WHERE l.locktype='advisory' AND a.usename=$1`, [FREE_WORKER_ROLE])).rows;
    expect(lease).toHaveLength(1);
    await owner.query('SELECT pg_terminate_backend($1)', [lease[0]!.pid]);
    await vi.waitFor(() => expect(diagnostics).toContain('BAILEYS_DATABASE_LEASE_LOST'));
    expect(value.healthy()).toBe(false);
    await value.stop(); running = undefined;
    await expect(readFile(join(authDir, 'askhuman-session.lock'))).rejects.toMatchObject({ code: 'ENOENT' });
    await start();
  });
});
