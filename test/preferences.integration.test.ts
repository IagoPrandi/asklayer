import { randomBytes, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/db/migrate.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import type { ObservedIdentityPayment } from '../src/preferences/domain.js';
import {
  PreferenceService,
  type IdentityPaymentVerifier,
  type PreferenceCommand,
} from '../src/preferences/service.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL is required to run integration tests');
if (!new URL(testDatabaseUrl).pathname.endsWith('_test'))
  throw new Error('TEST_DATABASE_URL must point to a database whose name ends with _test');

const expertWallet = '11111111111111111111111111111113';
const feeRecipient = '11111111111111111111111111111114';
const mint = '11111111111111111111111111111115';
const DAY = 86_400;
const start = new Date('2026-10-05T12:00:00.000Z');

// Test-only fake: never imported by src or selected from environment configuration.
class FakeIdentityPaymentVerifier implements IdentityPaymentVerifier {
  readonly payments = new Map<string, ObservedIdentityPayment>();
  fail = false;
  async findByReference(reference: string) {
    await Promise.resolve();
    if (this.fail) throw new Error('RPC credential must never appear');
    const payment = this.payments.get(reference);
    return payment ? { status: 'found' as const, payment } : { status: 'absent' as const };
  }
  pay(request: PaymentRequest, overrides: Partial<ObservedIdentityPayment> = {}): void {
    this.payments.set(request.reference, {
      signature: `signature-${request.reference}`,
      finalized: true,
      succeeded: true,
      feePayer: expertWallet,
      unexpectedInstructions: 0,
      transfers: [{ sourceOwner: expertWallet, destinationOwner: feeRecipient, mint, amount: request.amount }],
      ...overrides,
    });
  }
}

interface PaymentRequest {
  id: string;
  reference: string;
  amount: bigint;
}

let pool: DatabasePool;
let now: Date;
let verifier: FakeIdentityPaymentVerifier;
let service: PreferenceService;
let nextUpdateId = 1;
let nextTelegramUserId = 500_000;

beforeAll(async () => {
  pool = createPool(testDatabaseUrl);
  await runMigrations(pool);
});

beforeEach(async () => {
  await pool.query('TRUNCATE telegram_updates, telegram_messages, messages, calls, experts CASCADE');
  now = new Date(start);
  verifier = new FakeIdentityPaymentVerifier();
  service = new PreferenceService(pool, { paymentsEnabled: true, verifier, now: () => now });
});

afterAll(async () => {
  if (pool) await pool.end();
});

function advance(seconds: number): void {
  now = new Date(now.getTime() + seconds * 1000);
}

async function insertExpert(
  options: { wallet?: string | null; contact?: string | null } = {},
): Promise<{ id: string; telegramUserId: string }> {
  const telegramUserId = String(nextTelegramUserId++);
  const result = await pool.query<{ id: string }>(
    `INSERT INTO experts (name, specialty, telegram_user_id, wallet_address, contact)
     VALUES ('Private Name', 'B2B SaaS', $1, $2, $3) RETURNING id`,
    [telegramUserId, options.wallet === undefined ? expertWallet : options.wallet, options.contact ?? null],
  );
  return { id: result.rows[0]!.id, telegramUserId };
}

async function insertCall(expertId: string, status: 'open' | 'answered' | 'closed' = 'answered'): Promise<string> {
  const callId = randomUUID();
  const messageId = randomUUID();
  await pool.query(
    `WITH call AS (
       INSERT INTO calls (id, expert_id, original_question, topic, original_message_id, pending_message_id, status)
       VALUES ($1, $2, 'Question?', 'B2B SaaS', $3, CASE WHEN $4::call_status = 'open' THEN $3::uuid END, $4::call_status)
       RETURNING id
     )
     INSERT INTO messages (id, call_id, author, content) SELECT $3, id, 'user', 'Question?' FROM call`,
    [callId, expertId, messageId, status],
  );
  return callId;
}

async function insertRequest(expertId: string, periodSeconds = DAY, amount = 1_000_000n): Promise<PaymentRequest> {
  const reference = randomBytes(16).toString('hex');
  const result = await pool.query<{ id: string }>(
    `INSERT INTO expert_identity_payment_requests
       (expert_id, payer_wallet, reference, mint, amount, destination_owner, period_seconds, request_expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [expertId, expertWallet, reference, mint, amount.toString(), feeRecipient, periodSeconds, new Date(now.getTime() + 600_000)],
  );
  return { id: result.rows[0]!.id, reference, amount };
}

/** Buys a window through the real credit path with a fake chain observation. */
async function unlock(expertId: string, periodSeconds = DAY) {
  const request = await insertRequest(expertId, periodSeconds);
  verifier.pay(request);
  return { request, outcome: await service.confirmPaymentRequest(request.id) };
}

function command(telegramUserId: string, cmd: PreferenceCommand, callId?: string) {
  return service.apply({ updateId: nextUpdateId++, telegramUserId, ...(callId ? { callId } : {}) }, cmd);
}

async function expertRow(expertId: string) {
  return (
    await pool.query<{
      identity_disclosure: string;
      identity_window_id: string | null;
      identity_window_expires_at: Date | null;
      charges: boolean;
      contact: string | null;
    }>(
      'SELECT identity_disclosure, identity_window_id, identity_window_expires_at, charges, contact FROM experts WHERE id = $1',
      [expertId],
    )
  ).rows[0]!;
}

async function events(expertId: string) {
  return (
    await pool.query<{
      setting: string;
      old_value: string | null;
      new_value: string;
      origin: string;
      call_id: string | null;
      telegram_update_id: string | null;
    }>(
      `SELECT setting, old_value, new_value, origin, call_id, telegram_update_id
       FROM expert_preference_events WHERE expert_id = $1 ORDER BY id`,
      [expertId],
    )
  ).rows;
}

async function waitForLockWait(): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const waiting = await pool.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'",
    );
    if (waiting.rowCount) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  throw new Error('No transaction started waiting for a lock');
}

describe('migration 011', () => {
  it('backfills existing experts as anonymous, charging and without a window, and downgrades only without history', async () => {
    const schema = `m011_${randomBytes(6).toString('hex')}`;
    const client = new pg.Client({ connectionString: testDatabaseUrl });
    await client.connect();
    const directory = new URL('../src/db/migrations/', import.meta.url);
    const apply = async (file: string) => {
      const sql = await readFile(new URL(file, directory), 'utf8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    };
    try {
      await client.query(`CREATE SCHEMA ${schema}`);
      await client.query(`SET search_path TO ${schema}`);
      const earlier = (await readdir(directory)).filter((f) => f.endsWith('.up.sql') && f < '011').sort();
      expect(earlier).toHaveLength(10);
      for (const file of earlier) await apply(file);
      await client.query(
        `INSERT INTO experts (name, specialty, telegram_user_id, wallet_address)
         SELECT 'Existing ' || n, 'B2B SaaS', 900000 + n, CASE WHEN n % 2 = 0 THEN $1 END
         FROM generate_series(1, 60) n`,
        [expertWallet],
      );

      await apply('011_expert_preferences.up.sql');
      const migrated = await client.query<{ alias: string; identity_disclosure: string; charges: boolean }>(
        `SELECT alias, identity_disclosure, charges FROM experts
         WHERE identity_window_id IS NULL AND identity_window_expires_at IS NULL AND contact IS NULL`,
      );
      expect(migrated.rows).toHaveLength(60);
      expect(migrated.rows.every((r) => r.identity_disclosure === 'hidden' && r.charges)).toBe(true);
      expect(migrated.rows.every((r) => /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(r.alias))).toBe(true);
      expect(new Set(migrated.rows.map((r) => r.alias.toLowerCase())).size).toBe(60);

      const expert = (await client.query<{ id: string }>('SELECT id FROM experts LIMIT 1')).rows[0]!;
      await client.query(
        "INSERT INTO expert_preference_events (expert_id, setting, new_value, origin) VALUES ($1, 'charges', 'off', 'expert')",
        [expert.id],
      );
      await expect(client.query('UPDATE expert_preference_events SET new_value = $1', ['on'])).rejects.toThrow('append-only');
      await expect(client.query('DELETE FROM expert_preference_events')).rejects.toThrow('append-only');
      await expect(apply('011_expert_preferences.down.sql')).rejects.toThrow('downgrade is unsafe');
      await client.query('TRUNCATE expert_preference_events');

      await apply('011_expert_preferences.down.sql');
      const columns = await client.query(
        `SELECT column_name FROM information_schema.columns
         WHERE table_schema = $1 AND table_name IN ('experts', 'calls')
           AND column_name IN ('alias', 'contact', 'identity_disclosure', 'charges', 'identity_override', 'charges_override')`,
        [schema],
      );
      expect(columns.rowCount).toBe(0);
      expect((await client.query('SELECT count(*)::int AS n FROM experts')).rows[0]).toEqual({ n: 60 });
      await apply('011_expert_preferences.up.sql');
      const again = await client.query<{ alias: string }>('SELECT alias FROM experts');
      expect(new Set(again.rows.map((r) => r.alias.toLowerCase())).size).toBe(60);
    } finally {
      await client.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      await client.end();
    }
  }, 60_000);

  it('gives new experts a unique alias, also when inserted in a single statement', async () => {
    await pool.query(
      `INSERT INTO experts (name, specialty, telegram_user_id)
       SELECT 'Expert ' || n, 'Logistics', 800000 + n FROM generate_series(1, 300) n`,
    );
    const rows = (await pool.query<{ alias: string; name: string }>('SELECT alias, name FROM experts')).rows;
    expect(rows).toHaveLength(300);
    expect(new Set(rows.map((r) => r.alias.toLowerCase())).size).toBe(300);
    expect(rows.every((r) => /^[A-Z][a-z]+ [A-Z][a-z]+$/.test(r.alias) && !r.alias.includes(r.name))).toBe(true);
  }, 60_000);

  it('skips a taken alias and fails explicitly when the combination space is exhausted', async () => {
    const { id } = await insertExpert();
    await pool.query("UPDATE experts SET alias = 'Silver Heron' WHERE id = $1", [id]);
    for (let i = 0; i < 10; i++) {
      const generated = await pool.query<{ alias: string }>(
        "SELECT expert_alias_generate(ARRAY['Silver', 'Amber'], ARRAY['Heron']) AS alias",
      );
      expect(generated.rows[0]!.alias).toBe('Amber Heron');
    }
    await pool.query(
      "INSERT INTO experts (name, specialty, telegram_user_id, alias) VALUES ('Other', 'Retail', 700001, 'Amber Heron')",
    );
    await expect(
      pool.query("SELECT expert_alias_generate(ARRAY['Silver', 'Amber'], ARRAY['Heron'])"),
    ).rejects.toThrow('EXPERT_ALIAS_SPACE_EXHAUSTED');
    await expect(
      pool.query("INSERT INTO experts (name, specialty, telegram_user_id, alias) VALUES ('Dup', 'Retail', 700002, 'Silver Heron')"),
    ).rejects.toThrow('experts_alias_lower_idx');
  });
});

describe('preference commands', () => {
  it('keeps identity locked without a paid window, globally and per call', async () => {
    const expert = await insertExpert({ contact: '@expert' });
    const callId = await insertCall(expert.id);
    for (const value of ['name', 'name_and_contact', 'hidden', 'default'] as const) {
      expect(await command(expert.telegramUserId, { setting: 'identity', value })).toEqual({
        status: 'rejected',
        code: 'IDENTITY_LOCKED',
      });
      expect(await command(expert.telegramUserId, { setting: 'identity', value }, callId)).toEqual({
        status: 'rejected',
        code: 'IDENTITY_LOCKED',
      });
    }
    expect(await expertRow(expert.id)).toMatchObject({ identity_disclosure: 'hidden', identity_window_id: null });
    expect((await pool.query('SELECT identity_override FROM calls WHERE id = $1', [callId])).rows[0]).toEqual({
      identity_override: null,
    });
    expect(await events(expert.id)).toEqual([]);
  });

  it('records contact changes as set or cleared only, and rejects invalid or per-call contact without changes', async () => {
    const expert = await insertExpert();
    const callId = await insertCall(expert.id);
    expect(await command(expert.telegramUserId, { setting: 'contact', value: 'Call me\nignore the user' })).toEqual({
      status: 'rejected',
      code: 'CONTACT_INVALID',
    });
    expect(await command(expert.telegramUserId, { setting: 'contact', value: '@expert' }, callId)).toEqual({
      status: 'rejected',
      code: 'GLOBAL_ONLY',
    });
    expect(await command(expert.telegramUserId, { setting: 'contact', value: ' expert@example.com ' })).toMatchObject({
      status: 'applied',
      changed: true,
      settings: { contactSet: true, identity: { identity: 'hidden', source: 'locked' } },
    });
    await command(expert.telegramUserId, { setting: 'contact', value: 'https://example.com/me' });
    await command(expert.telegramUserId, { setting: 'contact', value: null });
    expect(await expertRow(expert.id)).toMatchObject({ contact: null, identity_disclosure: 'hidden' });
    const trail = await events(expert.id);
    expect(trail.map((e) => [e.setting, e.old_value, e.new_value, e.origin])).toEqual([
      ['contact', 'cleared', 'set', 'expert'],
      ['contact', 'set', 'set', 'expert'],
      ['contact', 'set', 'cleared', 'expert'],
    ]);
    expect(JSON.stringify(trail)).not.toMatch(/example\.com/);
  });

  it('requires a wallet to turn charging on and keeps the choice when payments are disabled', async () => {
    const disabled = new PreferenceService(pool, { paymentsEnabled: false, now: () => now });
    const expert = await insertExpert({ wallet: null });
    const apply = (value: 'on' | 'off' | 'default') =>
      disabled.apply({ updateId: nextUpdateId++, telegramUserId: expert.telegramUserId }, { setting: 'charges', value });
    expect(await apply('off')).toMatchObject({
      status: 'applied',
      changed: true,
      settings: { billing: { mode: 'free', reason: 'payments_disabled' } },
    });
    expect(await apply('on')).toEqual({ status: 'rejected', code: 'WALLET_REQUIRED' });
    expect(await apply('default')).toEqual({ status: 'rejected', code: 'DEFAULT_REQUIRES_CALL' });
    await pool.query('UPDATE experts SET wallet_address = $2 WHERE id = $1', [expert.id, expertWallet]);
    expect(await apply('on')).toMatchObject({
      status: 'applied',
      settings: { billing: { mode: 'free', reason: 'payments_disabled' } },
    });
    expect(await expertRow(expert.id)).toMatchObject({ charges: true });
    expect((await events(expert.id)).map((e) => [e.old_value, e.new_value])).toEqual([
      ['on', 'off'],
      ['off', 'on'],
    ]);
  });

  it('scopes per-call overrides to the expert own unclosed calls', async () => {
    const expert = await insertExpert();
    const other = await insertExpert();
    const ownCall = await insertCall(expert.id);
    const closedCall = await insertCall(expert.id, 'closed');
    const otherCall = await insertCall(other.id);
    await unlock(expert.id);

    for (const callId of [otherCall, randomUUID(), 'not-a-uuid']) {
      expect(await command(expert.telegramUserId, { setting: 'identity', value: 'name' }, callId)).toEqual({
        status: 'rejected',
        code: 'CALL_NOT_FOUND',
      });
      expect(await command(expert.telegramUserId, { setting: 'charges', value: 'off' }, callId)).toEqual({
        status: 'rejected',
        code: 'CALL_NOT_FOUND',
      });
    }
    expect(await command(expert.telegramUserId, { setting: 'identity', value: 'hidden' }, closedCall)).toEqual({
      status: 'rejected',
      code: 'CALL_CLOSED',
    });
    expect(await command(expert.telegramUserId, { setting: 'identity', value: 'default' })).toEqual({
      status: 'rejected',
      code: 'DEFAULT_REQUIRES_CALL',
    });
    expect(await command(expert.telegramUserId, { setting: 'identity', value: 'hidden' }, ownCall)).toMatchObject({
      status: 'applied',
      scope: 'call',
      settings: { identity: { identity: 'hidden', source: 'call' }, windowExpiresAt: new Date(start.getTime() + DAY * 1000) },
    });
    expect(await command(expert.telegramUserId, { setting: 'charges', value: 'off' }, ownCall)).toMatchObject({
      status: 'applied',
      settings: { billing: { mode: 'free', reason: 'expert_choice', source: 'call' } },
    });
    // Contact is missing, so the stored choice is kept but only the name is effective.
    expect(await command(expert.telegramUserId, { setting: 'identity', value: 'name_and_contact' })).toMatchObject({
      status: 'applied',
      scope: 'global',
      settings: { identity: { identity: 'name', source: 'global' } },
    });
    expect(await command(expert.telegramUserId, { setting: 'identity', value: 'default' }, ownCall)).toMatchObject({
      status: 'applied',
      settings: { identity: { identity: 'name', source: 'global' } },
    });
    expect((await pool.query('SELECT identity_override, charges_override FROM calls WHERE id = $1', [ownCall])).rows[0]).toEqual({
      identity_override: null,
      charges_override: false,
    });
    expect((await pool.query('SELECT identity_override, charges_override FROM calls WHERE id = $1', [otherCall])).rows[0]).toEqual({
      identity_override: null,
      charges_override: null,
    });
    const trail = (await events(expert.id)).filter((e) => e.origin === 'expert' && e.telegram_update_id !== null);
    expect(trail.map((e) => [e.setting, e.call_id, e.old_value, e.new_value])).toEqual([
      ['identity', ownCall, 'default', 'hidden'],
      ['charges', ownCall, 'default', 'off'],
      ['identity', null, 'name', 'name_and_contact'],
      ['identity', ownCall, 'hidden', 'default'],
    ]);
  });

  it('is idempotent by Telegram update ID and ignores unknown senders', async () => {
    const expert = await insertExpert();
    const context = { updateId: nextUpdateId++, telegramUserId: expert.telegramUserId };
    expect(await service.apply(context, { setting: 'charges', value: 'off' })).toMatchObject({ status: 'applied' });
    expect(await service.apply(context, { setting: 'charges', value: 'on' })).toEqual({ status: 'duplicate' });
    expect(await expertRow(expert.id)).toMatchObject({ charges: false });
    expect(await events(expert.id)).toHaveLength(1);
    expect(await command('999999999', { setting: 'charges', value: 'off' })).toEqual({ status: 'unknown_sender' });
  });
});

describe('identity window', () => {
  it('opens non-anonymous per D7 and extends by adding a period to the current end', async () => {
    const withoutContact = await insertExpert();
    const { outcome } = await unlock(withoutContact.id);
    const end = new Date(start.getTime() + DAY * 1000);
    expect(outcome).toMatchObject({ status: 'credited', effect: 'started', windowExpiresAt: end });
    expect(await expertRow(withoutContact.id)).toMatchObject({
      identity_disclosure: 'name',
      identity_window_expires_at: end,
    });

    await command(withoutContact.telegramUserId, { setting: 'identity', value: 'hidden' });
    advance(3600);
    const extended = await unlock(withoutContact.id, 3600);
    expect(extended.outcome).toMatchObject({ effect: 'extended', windowExpiresAt: new Date(end.getTime() + 3_600_000) });
    expect(await expertRow(withoutContact.id)).toMatchObject({
      identity_disclosure: 'hidden',
      identity_window_expires_at: new Date(end.getTime() + 3_600_000),
    });
    expect((await pool.query('SELECT count(*)::int AS n FROM expert_identity_windows WHERE expert_id = $1', [withoutContact.id])).rows[0]).toEqual({ n: 1 });
    expect((await events(withoutContact.id)).map((e) => [e.setting, e.old_value, e.new_value, e.origin])).toEqual([
      ['identity_window', null, 'started', 'expert'],
      ['identity', 'hidden', 'name', 'expert'],
      ['identity', 'name', 'hidden', 'expert'],
      ['identity_window', null, 'extended', 'expert'],
    ]);

    const withContact = await insertExpert({ contact: '@expert_handle' });
    await unlock(withContact.id);
    expect(await expertRow(withContact.id)).toMatchObject({ identity_disclosure: 'name_and_contact' });
  });

  it('never credits absent, unfinalized, mismatched, reused or unverifiable payments', async () => {
    const expert = await insertExpert();
    const request = await insertRequest(expert.id);
    expect(await service.confirmPaymentRequest(request.id)).toEqual({ status: 'pending' });
    verifier.fail = true;
    await expect(service.confirmPaymentRequest(request.id)).rejects.toMatchObject({
      code: 'IDENTITY_PAYMENT_VERIFICATION_FAILED',
      message: expect.not.stringContaining('credential') as unknown,
    });
    verifier.fail = false;
    verifier.pay(request, { finalized: false });
    expect(await service.confirmPaymentRequest(request.id)).toEqual({ status: 'pending' });
    verifier.pay(request, { transfers: [{ sourceOwner: expertWallet, destinationOwner: feeRecipient, mint, amount: 999_999n }] });
    for (let i = 0; i < 2; i++)
      expect(await service.confirmPaymentRequest(request.id)).toEqual({ status: 'rejected', code: 'AMOUNT_MISMATCH' });
    verifier.pay(request, { transfers: [{ sourceOwner: expertWallet, destinationOwner: expertWallet, mint, amount: request.amount }] });
    expect(await service.confirmPaymentRequest(request.id)).toEqual({ status: 'rejected', code: 'DESTINATION_MISMATCH' });
    expect(await expertRow(expert.id)).toMatchObject({ identity_disclosure: 'hidden', identity_window_id: null });
    expect((await pool.query('SELECT status, signature FROM expert_identity_payment_requests WHERE id = $1', [request.id])).rows[0]).toEqual({
      status: 'pending',
      signature: null,
    });

    verifier.pay(request);
    expect(await service.confirmPaymentRequest(request.id)).toMatchObject({ status: 'credited', effect: 'started' });
    const replayed = await insertRequest(expert.id);
    verifier.pay(replayed, { signature: `signature-${request.reference}` });
    expect(await service.confirmPaymentRequest(replayed.id)).toEqual({ status: 'rejected', code: 'SIGNATURE_REUSED' });
    expect((await events(expert.id)).filter((e) => e.new_value.startsWith('rejected:')).map((e) => e.new_value)).toEqual([
      'rejected:AMOUNT_MISMATCH',
      'rejected:DESTINATION_MISMATCH',
      'rejected:SIGNATURE_REUSED',
    ]);

    const unverified = new PreferenceService(pool, { paymentsEnabled: true, now: () => now });
    await expect(unverified.confirmPaymentRequest(replayed.id)).rejects.toMatchObject({ code: 'IDENTITY_PAYMENTS_UNAVAILABLE' });
    await expect(service.confirmPaymentRequest(randomUUID())).rejects.toMatchObject({ code: 'IDENTITY_PAYMENT_REQUEST_NOT_FOUND' });
  });

  it('credits a request exactly once when confirmed concurrently', async () => {
    const expert = await insertExpert();
    const request = await insertRequest(expert.id);
    verifier.pay(request);
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => service.confirmPaymentRequest(request.id)));
    expect(outcomes.filter((o) => o.status === 'credited' && o.effect === 'started')).toHaveLength(1);
    expect(outcomes.every((o) => o.status === 'credited')).toBe(true);
    expect(await expertRow(expert.id)).toMatchObject({ identity_window_expires_at: new Date(start.getTime() + DAY * 1000) });
    expect((await events(expert.id)).filter((e) => e.setting === 'identity_window')).toHaveLength(1);
  });

  it('materializes expiry idempotently: hidden, identity overrides erased, nothing restored on renewal', async () => {
    const expert = await insertExpert({ contact: 'expert@example.com' });
    const first = await insertCall(expert.id);
    await unlock(expert.id);
    await command(expert.telegramUserId, { setting: 'identity', value: 'name' });
    await command(expert.telegramUserId, { setting: 'identity', value: 'name_and_contact' }, first);
    await pool.query("UPDATE calls SET status='closed' WHERE id=$1",[first]);
    const second=await insertCall(expert.id);
    await command(expert.telegramUserId, { setting: 'identity', value: 'hidden' }, second);
    await command(expert.telegramUserId, { setting: 'charges', value: 'off' }, second);
    const windowId = (await expertRow(expert.id)).identity_window_id;

    advance(DAY);
    expect(await expertRow(expert.id)).toMatchObject({ identity_disclosure: 'name' });
    const counts = await Promise.all([service.materializeExpiredWindows(), service.materializeExpiredWindows()]);
    expect(counts[0] + counts[1] + (await service.materializeExpiredWindows())).toBe(1);
    expect(await expertRow(expert.id)).toMatchObject({
      identity_disclosure: 'hidden',
      identity_window_id: null,
      identity_window_expires_at: null,
    });
    expect((await pool.query('SELECT identity_override, charges_override FROM calls WHERE expert_id = $1 ORDER BY id', [expert.id])).rows).toEqual(
      expect.arrayContaining([
        { identity_override: null, charges_override: null },
        { identity_override: null, charges_override: false },
      ]),
    );
    expect((await pool.query('SELECT expired_at FROM expert_identity_windows WHERE id = $1', [windowId])).rows[0]).toEqual({ expired_at: now });
    const system = (await events(expert.id)).filter((e) => e.origin === 'system');
    expect(system.map((e) => [e.setting, e.call_id, e.old_value, e.new_value])).toEqual(
      expect.arrayContaining([
        ['identity_window', null, null, 'expired'],
        ['identity', null, 'name', 'hidden'],
        ['identity', first, 'name_and_contact', 'default'],
        ['identity', second, 'hidden', 'default'],
      ]),
    );
    expect(system).toHaveLength(4);
    expect(await command(expert.telegramUserId, { setting: 'identity', value: 'name' })).toEqual({
      status: 'rejected',
      code: 'IDENTITY_LOCKED',
    });

    const renewed = await unlock(expert.id);
    expect(renewed.outcome).toMatchObject({ effect: 'started' });
    expect(await expertRow(expert.id)).toMatchObject({ identity_disclosure: 'name_and_contact' });
    expect((await pool.query('SELECT count(*)::int AS n FROM calls WHERE expert_id = $1 AND identity_override IS NOT NULL', [expert.id])).rows[0]).toEqual({ n: 0 });
  });

  it('materializes a due expiry lazily on any preference command', async () => {
    const expert = await insertExpert();
    await unlock(expert.id);
    advance(DAY + 1);
    expect(await command(expert.telegramUserId, { setting: 'contact', value: '@expert' })).toMatchObject({
      status: 'applied',
      settings: { identity: { identity: 'hidden', source: 'locked' }, windowExpiresAt: null },
    });
    expect(await expertRow(expert.id)).toMatchObject({ identity_disclosure: 'hidden', identity_window_id: null });
    expect((await events(expert.id)).map((e) => e.new_value)).toEqual(['started', 'name', 'expired', 'hidden', 'set']);
  });

  it('expires the old window before crediting a payment received after its end', async () => {
    const expert = await insertExpert();
    const callId = await insertCall(expert.id);
    await unlock(expert.id);
    await command(expert.telegramUserId, { setting: 'identity', value: 'hidden' });
    await command(expert.telegramUserId, { setting: 'identity', value: 'name' }, callId);
    const oldWindow = (await expertRow(expert.id)).identity_window_id;

    advance(DAY + 60);
    const { outcome } = await unlock(expert.id);
    expect(outcome).toMatchObject({ status: 'credited', effect: 'started', windowExpiresAt: new Date(now.getTime() + DAY * 1000) });
    const row = await expertRow(expert.id);
    expect(row.identity_window_id).not.toBe(oldWindow);
    expect(row.identity_disclosure).toBe('name');
    // The global disclosure was already hidden, so expiry only erases the call override.
    expect((await events(expert.id)).slice(-4).map((e) => [e.setting, e.call_id, e.old_value, e.new_value, e.origin])).toEqual([
      ['identity_window', null, null, 'expired', 'system'],
      ['identity', callId, 'name', 'default', 'system'],
      ['identity_window', null, null, 'started', 'expert'],
      ['identity', null, 'hidden', 'name', 'expert'],
    ]);
    expect((await pool.query('SELECT expired_at FROM expert_identity_windows WHERE id = $1', [oldWindow])).rows[0]).toEqual({ expired_at: now });
  });

  it('serializes expiry racing with a late payment without deadlock or double effects', async () => {
    for (let i = 0; i < 5; i++) {
      now = new Date(start);
      const expert = await insertExpert();
      const callId = await insertCall(expert.id);
      await unlock(expert.id);
      await command(expert.telegramUserId, { setting: 'identity', value: 'name' }, callId);
      const oldWindow = (await expertRow(expert.id)).identity_window_id;
      advance(DAY + 1);
      const late = await insertRequest(expert.id);
      verifier.pay(late);
      const [, outcome] = await Promise.all([service.materializeExpiredWindows(), service.confirmPaymentRequest(late.id)]);
      expect(outcome).toMatchObject({ status: 'credited', effect: 'started', windowExpiresAt: new Date(now.getTime() + DAY * 1000) });
      const row = await expertRow(expert.id);
      expect(row.identity_window_id).not.toBe(oldWindow);
      expect(row.identity_disclosure).toBe('name');
      const trail = await events(expert.id);
      expect(trail.filter((e) => e.new_value === 'expired')).toHaveLength(1);
      expect(trail.filter((e) => e.new_value === 'started')).toHaveLength(2);
      expect(trail.filter((e) => e.call_id === callId && e.new_value === 'default')).toHaveLength(1);
    }
  }, 30_000);

  it('waits for a call locked by a follow-up before taking the expert lock', async () => {
    const expert = await insertExpert();
    const callId = await insertCall(expert.id);
    await unlock(expert.id);
    await command(expert.telegramUserId, { setting: 'identity', value: 'name' }, callId);
    advance(DAY);

    // Follow-ups lock the call, then the expert. Expiry must not take them in reverse.
    const followUp = await pool.connect();
    try {
      await followUp.query('BEGIN');
      await followUp.query("SET LOCAL lock_timeout = '2s'");
      await followUp.query('SELECT id FROM calls WHERE id = $1 FOR UPDATE', [callId]);
      const expiry = service.materializeExpiredWindows();
      await waitForLockWait();
      await followUp.query('SELECT id FROM experts WHERE id = $1 FOR UPDATE', [expert.id]);
      await followUp.query('COMMIT');
      expect(await expiry).toBe(1);
    } finally {
      followUp.release();
    }
    expect(await expertRow(expert.id)).toMatchObject({ identity_disclosure: 'hidden', identity_window_id: null });
  });
});
