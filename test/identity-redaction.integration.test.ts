import { automaticSpecialist } from './helpers/specialist-session.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import type { IdentityDisclosure, ObservedIdentityPayment } from '../src/preferences/domain.js';
import { listPublicExperts } from '../src/preferences/public-expert.js';
import { PreferenceService, type IdentityPaymentVerifier } from '../src/preferences/service.js';
import type { ExpertMessenger } from '../src/telegram/client.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) throw new Error('TEST_DATABASE_URL is required to run integration tests');
if (!new URL(testDatabaseUrl).pathname.endsWith('_test'))
  throw new Error('TEST_DATABASE_URL must point to a database whose name ends with _test');

// Protected data. None of it may reach an agent-facing output or a log unless disclosed.
const NAME = 'Quintessa Varga';
const CONTACT = '@quintessa_private';
const TELEGRAM_ID = 918_273_645;
const SPECIALTY = 'Privacy Research';
const expertWallet = '11111111111111111111111111111113';
const feeRecipient = '11111111111111111111111111111114';
const mint = '11111111111111111111111111111115';
const DAY = 86_400;
const webhookSecret = 'test_webhook_secret_identity';

class FakeTelegramMessenger implements ExpertMessenger {
  private nextMessageId = 100;
  sendMessage(): Promise<number> {
    return Promise.resolve(this.nextMessageId++);
  }
  sendNotice(): Promise<void> {
    return Promise.resolve();
  }
}

// Test-only fake: never imported by src or selected from environment configuration.
class FakeIdentityPaymentVerifier implements IdentityPaymentVerifier {
  readonly payments = new Map<string, ObservedIdentityPayment>();
  async findByReference(reference: string) {
    await Promise.resolve();
    const payment = this.payments.get(reference);
    return payment ? { status: 'found' as const, payment } : { status: 'absent' as const };
  }
}

let pool: DatabasePool;
let app: FastifyInstance;
let appUrl: string;
let now: Date;
let verifier: FakeIdentityPaymentVerifier;
let preferences: PreferenceService;
const logs: string[] = [];
let nextUpdateId = 1;

beforeAll(async () => {
  pool = createPool(testDatabaseUrl);
  await runMigrations(pool);
  const messenger=new FakeTelegramMessenger();
  const install=automaticSpecialist(pool,messenger);
  app = buildApp({ privacy: syntheticPrivacy,
    pool,
    telegram: { messenger, webhookSecret },
    clock: () => now,
    logger: { level: 'trace', redact: [], stream: { write: (line) => void logs.push(line) } },
  });
  install(app);
  appUrl = await app.listen({ host: '127.0.0.1', port: 0 });
});

beforeEach(async () => {
  await pool.query('TRUNCATE telegram_updates, telegram_messages, messages, calls, experts CASCADE');
  now = new Date('2026-10-05T12:00:00.000Z');
  verifier = new FakeIdentityPaymentVerifier();
  preferences = new PreferenceService(pool, { paymentsEnabled: true, verifier, now: () => now });
  logs.length = 0;
});

afterAll(async () => {
  if (app) await app.close();
  if (pool) await pool.end();
});

async function insertExpert(): Promise<{ id: string; alias: string }> {
  return (
    await pool.query<{ id: string; alias: string }>(
      `INSERT INTO experts (name, specialty, telegram_user_id, wallet_address, contact)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, alias`,
      [NAME, SPECIALTY, TELEGRAM_ID, expertWallet, CONTACT],
    )
  ).rows[0]!;
}

/** Buys a window through the real credit path with a fake chain observation (D7). */
async function unlock(expertId: string): Promise<void> {
  const reference = randomBytes(16).toString('hex');
  const request = (
    await pool.query<{ id: string }>(
      `INSERT INTO expert_identity_payment_requests
         (expert_id, payer_wallet, reference, mint, amount, destination_owner, period_seconds, request_expires_at)
       VALUES ($1, $2, $3, $4, 1000000, $5, $6, $7) RETURNING id`,
      [expertId, expertWallet, reference, mint, feeRecipient, DAY, new Date(now.getTime() + 600_000)],
    )
  ).rows[0]!;
  verifier.payments.set(reference, {
    signature: `signature-${reference}`,
    finalized: true,
    succeeded: true,
    feePayer: expertWallet,
    unexpectedInstructions: 0,
    transfers: [{ sourceOwner: expertWallet, destinationOwner: feeRecipient, mint, amount: 1_000_000n }],
  });
  expect(await preferences.confirmPaymentRequest(request.id)).toMatchObject({ status: 'credited', effect: 'started' });
}

async function setIdentity(value: IdentityDisclosure, callId?: string): Promise<void> {
  const outcome = await preferences.apply(
    { updateId: nextUpdateId++, telegramUserId: String(TELEGRAM_ID), ...(callId ? { callId } : {}) },
    { setting: 'identity', value },
  );
  expect(outcome).toMatchObject({ status: 'applied' });
}

/** Puts the expert in the requested state through the real preference paths. */
async function prepare(state: IdentityDisclosure): Promise<{ id: string; alias: string }> {
  const expert = await insertExpert();
  if (state === 'hidden') return expert;
  await unlock(expert.id); // D7: contact is registered, so this starts at name_and_contact.
  if (state === 'name') await setIdentity('name');
  return expert;
}

function expectedExpert(expert: { id: string; alias: string }, identity: IdentityDisclosure) {
  return {
    id: expert.id,
    alias: expert.alias,
    specialty: SPECIALTY,
    identity,
    ...(identity === 'hidden' ? {} : { name: NAME }),
    ...(identity === 'name_and_contact' ? { contact: CONTACT } : {}),
  };
}

function reply(updateId: number, replyToMessageId: number) {
  return app.inject({
    method: 'POST',
    url: '/telegram/webhook',
    headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
    payload: {
      update_id: updateId,
      message: {
        message_id: updateId,
        from: { id: TELEGRAM_ID },
        chat: { id: TELEGRAM_ID, type: 'private' },
        text: 'Expert answer',
        reply_to_message: { message_id: replyToMessageId },
      },
    },
  });
}

async function telegramMessageId(callId: string): Promise<number> {
  return Number(
    (
      await pool.query<{ id: string }>(
        'SELECT telegram_message_id AS id FROM telegram_messages WHERE call_id = $1 ORDER BY telegram_message_id DESC LIMIT 1',
        [callId],
      )
    ).rows[0]!.id,
  );
}

interface Output {
  label: string;
  text: string;
}

function collectExperts(value: unknown, found: Record<string, unknown>[] = []): Record<string, unknown>[] {
  if (Array.isArray(value)) value.forEach((item) => collectExperts(item, found));
  else if (typeof value === 'object' && value !== null) {
    if ('alias' in value) found.push(value);
    Object.values(value).forEach((item) => collectExperts(item, found));
  }
  return found;
}

/** Context rows add planning fields; the rest must match the expert contract exactly. */
function identityPart(found: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(found).filter(([key]) => !['available', 'billing', 'paymentReady','invitationRequired'].includes(key)));
}

/** Drives every agent-facing surface: HTTP bodies, errors, MCP structured content and text mirrors. */
async function exerciseOutputs(expertId: string): Promise<{ outputs: Output[]; experts: Record<string, unknown>[] }> {
  const outputs: Output[] = [];
  const experts: Record<string, unknown>[] = [];
  const http = async (label: string, request: InjectOptions, status: number) => {
    const response = await app.inject(request);
    expect(response.statusCode, label).toBe(status);
    outputs.push({ label, text: response.body });
    collectExperts(response.json(), experts);
    return response.json<Record<string, unknown>>();
  };

  await http('context', { method: 'GET', url: '/consultation-context' }, 200);
  const created = await http(
    'create call',
    { method: 'POST', url: '/calls', payload: { expertId, question: 'Original?', topic: SPECIALTY } },
    201,
  );
  const callId = created.callId as string;
  await http('busy expert error', { method: 'POST', url: '/calls', payload: { expertId, question: 'Again?', topic: SPECIALTY } }, 409);
  await http('busy topic error', { method: 'POST', url: '/calls', payload: { question: 'Again?', topic: SPECIALTY } }, 409);
  await http('awaiting answer error', { method: 'POST', url: `/calls/${callId}/messages`, payload: { message: 'More?' } }, 409);
  expect((await reply(nextUpdateId++, await telegramMessageId(callId))).statusCode).toBe(200);
  await http('read answer', { method: 'GET', url: `/calls/${callId}` }, 200);
  await http('follow-up', { method: 'POST', url: `/calls/${callId}/messages`, payload: { message: 'Follow-up?' } }, 201);
  await http('stop responses', { method: 'POST', url: `/calls/${callId}/stop-responses` }, 200);
  await http('closed call error', { method: 'POST', url: `/calls/${callId}/messages`, payload: { message: 'Late?' } }, 409);
  await http('read closed call', { method: 'GET', url: `/calls/${callId}` }, 200);
  await http('unknown call error', { method: 'GET', url: `/calls/${randomUUID()}` }, 404);
  await http('unknown expert error', { method: 'POST', url: '/calls', payload: { expertId: randomUUID(), question: 'Q?', topic: SPECIALTY } }, 404);
  await http('validation error', { method: 'POST', url: '/calls', payload: { expertId, question: ' ', topic: SPECIALTY } }, 400);

  const client = new Client({ name: 'identity-redaction-test', version: '1.0.0' });
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', appUrl)) as Transport);
    const tool = async (label: string, name: string, args: Record<string, unknown>, isError = false) => {
      const result = await client.callTool({ name, arguments: args });
      expect(result.isError === true, label).toBe(isError);
      outputs.push({ label: `mcp ${label}`, text: JSON.stringify(result) });
      collectExperts(result.structuredContent, experts);
      for (const block of result.content as { type: string; text?: string }[])
        if (block.type === 'text' && block.text?.includes('{'))
          collectExperts(JSON.parse(block.text.slice(block.text.indexOf('{'))), experts);
      return result.structuredContent as Record<string, unknown> | undefined;
    };
    await tool('context', 'get_consultation_context', {});
    const asked = await tool('ask', 'ask_expert', { question: 'MCP question?', topic: SPECIALTY, expertId });
    const mcpCallId = asked!.callId as string;
    await tool('busy ask error', 'ask_expert', { question: 'Again?', topic: SPECIALTY, expertId }, true);
    await tool('awaiting follow-up error', 'send_followup', { callId: mcpCallId, message: 'More?' }, true);
    expect((await reply(nextUpdateId++, await telegramMessageId(mcpCallId))).statusCode).toBe(200);
    await tool('answer', 'get_answer', { callId: mcpCallId });
    await tool('follow-up', 'send_followup', { callId: mcpCallId, message: 'Follow-up?' });
    await tool('stop', 'stop_responses', { callId: mcpCallId });
    await tool('unknown answer error', 'get_answer', { callId: randomUUID() }, true);
  } finally {
    await client.close();
  }
  return { outputs, experts };
}

function expectAbsent(outputs: Output[], secret: string): void {
  for (const { label, text } of outputs) expect(text.includes(secret), `${label} must not contain ${secret}`).toBe(false);
}

describe('identity redaction in every output', () => {
  it.each(['hidden', 'name', 'name_and_contact'] as const)(
    'exposes exactly the %s disclosure in HTTP, MCP, errors and logs',
    async (state) => {
      const expert = await prepare(state);
      const { outputs, experts } = await exerciseOutputs(expert.id);

      const contract = expectedExpert(expert, state);
      expect(experts).toHaveLength(13);
      for (const found of experts) expect(identityPart(found)).toStrictEqual(contract);

      expectAbsent(outputs, String(TELEGRAM_ID));
      if (state === 'hidden') expectAbsent(outputs, NAME);
      if (state !== 'name_and_contact') expectAbsent(outputs, CONTACT);
      if (state !== 'hidden') expect(outputs.some(({ text }) => text.includes(NAME))).toBe(true);

      // Logs record outcomes only, whatever the disclosure.
      const logText = logs.join('');
      expect(logs.length).toBeGreaterThan(0);
      for (const secret of [NAME, CONTACT, String(TELEGRAM_ID)]) expect(logText).not.toContain(secret);
    },
  );
});

describe('window end on read', () => {
  it('hides the expert the instant the window ends, with no worker or materialization', async () => {
    const expert = await prepare('name');
    const created = (
      await app.inject({ method: 'POST', url: '/calls', payload: { expertId: expert.id, question: 'Q?', topic: SPECIALTY } })
    ).json<{ callId: string; expert: unknown }>();
    expect(created.expert).toStrictEqual(expectedExpert(expert, 'name'));
    const { expires_at: expiresAt } = (
      await pool.query<{ expires_at: Date }>('SELECT identity_window_expires_at AS expires_at FROM experts WHERE id = $1', [expert.id])
    ).rows[0]!;

    const readExpert = async () =>
      (await app.inject({ method: 'GET', url: `/calls/${created.callId}` })).json<{ expert: unknown }>().expert;
    const contextExpert = async () => {
      const { experts } = (await app.inject({ method: 'GET', url: '/consultation-context' })).json<{ experts: Record<string, unknown>[] }>();
      return identityPart(experts[0]!);
    };

    now = new Date(expiresAt.getTime() - 1);
    expect(await readExpert()).toStrictEqual(expectedExpert(expert, 'name'));
    expect(await contextExpert()).toStrictEqual(expectedExpert(expert, 'name'));

    now = new Date(expiresAt.getTime());
    expect(await readExpert()).toStrictEqual(expectedExpert(expert, 'hidden'));
    now = new Date(expiresAt.getTime() + DAY * 1000);
    expect(await readExpert()).toStrictEqual(expectedExpert(expert, 'hidden'));
    expect(await contextExpert()).toStrictEqual(expectedExpert(expert, 'hidden'));
    const stopped = (await app.inject({ method: 'POST', url: `/calls/${created.callId}/stop-responses` })).json<{ expert: unknown }>();
    expect(stopped.expert).toStrictEqual(expectedExpert(expert, 'hidden'));

    // Nothing was materialized: the stored choice is still `name`, so only the read-time check hid it.
    expect(
      (await pool.query('SELECT identity_disclosure, identity_window_id IS NOT NULL AS open FROM experts WHERE id = $1', [expert.id])).rows[0],
    ).toEqual({ identity_disclosure: 'name', open: true });
    expect((await pool.query("SELECT 1 FROM expert_preference_events WHERE new_value = 'expired'")).rowCount).toBe(0);
  });
});

describe('per-call disclosure', () => {
  it('applies the call override only to that call and ends it when the call closes', async () => {
    const expert = await prepare('name_and_contact');
    await setIdentity('hidden');
    const created = (
      await app.inject({ method: 'POST', url: '/calls', payload: { expertId: expert.id, question: 'Q?', topic: SPECIALTY } })
    ).json<{ callId: string; expert: unknown }>();
    expect(created.expert).toStrictEqual(expectedExpert(expert, 'hidden'));
    await setIdentity('name', created.callId);

    const call = async () => (await app.inject({ method: 'GET', url: `/calls/${created.callId}` })).json<{ expert: unknown }>();
    expect((await call()).expert).toStrictEqual(expectedExpert(expert, 'name'));
    const { experts } = (await app.inject({ method: 'GET', url: '/consultation-context' })).json<{ experts: { identity: string }[] }>();
    expect(experts.map(({ identity }) => identity)).toEqual(['hidden']);

    await app.inject({ method: 'POST', url: `/calls/${created.callId}/stop-responses` });
    expect((await call()).expert).toStrictEqual(expectedExpert(expert, 'hidden'));
  });
});

describe('consultation directory', () => {
  it('reports billing and nullable payment readiness and orders by alias, never by name', async () => {
    const insert = (name: string, alias: string, wallet: string | null, charges: boolean) =>
      pool.query(
        `INSERT INTO experts (name, specialty, telegram_user_id, wallet_address, charges, alias)
         VALUES ($1, 'Research', $2, $3, $4, $5)`,
        [name, Math.floor(Math.random() * 1e9) + 1, wallet, charges, alias],
      );
    await insert('Aaron First', 'Wise Wombat', expertWallet, true);
    await insert('Zed Last', 'Agile Badger', null, true);
    await insert('Mia Middle', 'Lunar Otter', null, false);

    const enabled = await withTransaction(pool, (client) => listPublicExperts(client, true, () => now));
    expect(enabled.map(({ alias, billing, paymentReady }) => ({ alias, billing, paymentReady }))).toEqual([
      { alias: 'Agile Badger', billing: { mode: 'paid' }, paymentReady: false },
      { alias: 'Lunar Otter', billing: { mode: 'free', reason: 'expert_choice' }, paymentReady: null },
      { alias: 'Wise Wombat', billing: { mode: 'paid' }, paymentReady: true },
    ]);
    const disabled = await withTransaction(pool, (client) => listPublicExperts(client, false, () => now));
    expect(disabled.every(({ billing, paymentReady, identity }) =>
      billing.mode === 'free' && billing.reason === 'payments_disabled' && paymentReady === null && identity === 'hidden',
    )).toBe(true);
    expect(JSON.stringify([enabled, disabled])).not.toMatch(/Aaron|Zed|Mia/);
  });
});
