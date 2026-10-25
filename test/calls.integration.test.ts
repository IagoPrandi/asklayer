import { automaticSpecialist } from './helpers/specialist-session.js';
import { freeQuestionEnvelope } from '../src/interactions/privacy.js';
import { syntheticPrivacy } from './helpers/privacy.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { runMigrations } from '../src/db/migrate.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import type { ExpertMessenger } from '../src/telegram/client.js';

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl) {
  throw new Error('TEST_DATABASE_URL is required to run integration tests');
}
if (!new URL(testDatabaseUrl).pathname.endsWith('_test')) {
  throw new Error('TEST_DATABASE_URL must point to a database whose name ends with _test');
}

let pool: DatabasePool;
let app: FastifyInstance;
let appUrl: string;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getToolText(content: unknown): string {
  if (!Array.isArray(content)) throw new Error('Expected MCP tool content to be an array');

  const textBlock = content.find(
    (block: unknown): block is { type: 'text'; text: string } =>
      isRecord(block) &&
      block.type === 'text' &&
      typeof block.text === 'string',
  );
  if (!textBlock) throw new Error('Expected MCP tool result to contain a text block');

  return textBlock.text;
}

function getMirroredStructuredContent(text: string): unknown {
  const separatorIndex = text.indexOf('\n\n');
  if (separatorIndex < 0) throw new Error('Expected MCP tool text to include structured JSON');

  return JSON.parse(text.slice(separatorIndex + 2)) as unknown;
}

class FakeTelegramMessenger implements ExpertMessenger {
  readonly deliveries: {
    telegramUserId: string;
    content: string;
    messageId?: number;
    kind: 'question' | 'notice';
  }[] = [];
  shouldFail = false;
  private nextMessageId = 100;

  sendMessage(telegramUserId: string, content: string): Promise<number> {
    if (this.shouldFail) return Promise.reject(new Error('Simulated Telegram failure'));
    const messageId = this.nextMessageId++;
    this.deliveries.push({ telegramUserId, content, messageId, kind: 'question' });
    return Promise.resolve(messageId);
  }

  sendNotice(telegramUserId: string, content: string): Promise<void> {
    if (this.shouldFail) return Promise.reject(new Error('Simulated Telegram failure'));
    this.deliveries.push({ telegramUserId, content, kind: 'notice' });
    return Promise.resolve();
  }

  reset(): void {
    this.deliveries.length = 0;
    this.shouldFail = false;
    this.nextMessageId = 100;
  }
}

const telegram = new FakeTelegramMessenger();
const webhookSecret = 'test_webhook_secret_123';

beforeAll(async () => {
  pool = createPool(testDatabaseUrl);
  await runMigrations(pool);
  const installSpecialist=automaticSpecialist(pool,telegram);
  app = buildApp({ privacy: syntheticPrivacy,
    pool,
    telegram: { messenger: telegram, webhookSecret },
  });
  installSpecialist(app);
  appUrl = await app.listen({ host: '127.0.0.1', port: 0 });
});

beforeEach(async () => {
  telegram.reset();
  await pool.query('TRUNCATE telegram_updates, telegram_messages, messages, calls, experts CASCADE');
},30000);

afterAll(async () => {
  if (app) await app.close();
  if (pool) await pool.end();
});

async function insertExpert(
  specialty = 'B2B SaaS',
  telegramUserId = Date.now().toString(),
): Promise<string> {
  const result = await pool.query<{ id: string }>(
    `
      INSERT INTO experts (name, specialty, telegram_user_id)
      VALUES ('Test Expert', $1, $2)
      RETURNING id
    `,
    [specialty, telegramUserId],
  );
  const expert = result.rows[0];
  if (!expert) throw new Error('Test expert was not created');
  return expert.id;
}

describe('calls API', () => {
  it('interrupts a free call, preserves unread answers, rejects late replies and notifies only once', async () => {
    const expertId = await insertExpert('Research', '12345');
    const call = (await app.inject({ method: 'POST', url: '/calls', payload: { expertId, question: 'Original?', topic: 'Research' } })).json<{ callId: string }>();
    const respond = (updateId: number, messageId: number) => app.inject({ method: 'POST', url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret }, payload: { update_id: updateId,
        message: { message_id: updateId, from: { id: 12345 }, text: 'Expert answer', reply_to_message: { message_id: messageId } } } });
    await respond(1, 100);
    await app.inject({ method: 'POST', url: `/calls/${call.callId}/messages`, payload: { message: 'Follow-up?' } });
    for (let i = 0; i < 2; i++) {
      const stopped = await app.inject({ method: 'POST', url: `/calls/${call.callId}/stop-responses` });
      expect(stopped.statusCode).toBe(200);
      expect(stopped.json()).toMatchObject({ status: 'closed' });
    }
    await respond(2, 101);
    const answers = (await app.inject({ method: 'GET', url: `/calls/${call.callId}` })).json<{ messages: unknown[] }>();
    expect(answers.messages).toMatchObject([{ content: 'Expert answer', replyTo: { kind: 'initial_question' } }]);
    expect((await pool.query("SELECT 1 FROM messages WHERE author='expert'")).rowCount).toBe(1);
    expect(telegram.deliveries.filter(d => d.kind === 'notice')).toHaveLength(1);
    const another = await app.inject({ method: 'POST', url: '/calls', payload: { expertId, question: 'New question?', topic: 'Research' } });
    expect(another.statusCode).toBe(201);
    expect((await app.inject({ method: 'POST', url: `/calls/${randomUUID()}/stop-responses` })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/calls/invalid/stop-responses' })).statusCode).toBe(400);
  });

  it('creates a call for an explicitly selected expert', async () => {
    const expertId = await insertExpert();

    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'How do teams evaluate this product?', topic: 'B2B SaaS' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ status: 'open' });
    // Anonymous by default: alias and specialty only, no name key at all.
    const { expert } = response.json<{ expert: { alias: string } }>();
    expect(expert.alias).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+$/);
    expect(expert).toStrictEqual({ id: expertId, alias: expert.alias, specialty: 'B2B SaaS', identity: 'hidden' });
    expect(telegram.deliveries).toEqual([
      expect.objectContaining({
        kind: 'question',
        content:
          freeQuestionEnvelope('How do teams evaluate this product?'),
      }),
    ]);
    const mapping = await pool.query<{
      telegram_message_id: string;
      content: string;
      is_original: boolean;
    }>(
      `
        SELECT tm.telegram_message_id, m.content,
               (tm.source_message_id = c.original_message_id) AS is_original
        FROM telegram_messages tm
        JOIN messages m ON m.id = tm.source_message_id
        JOIN calls c ON c.id = tm.call_id
        WHERE tm.call_id = $1
      `,
      [response.json<{ callId: string }>().callId],
    );
    expect(mapping.rows).toEqual([
      {
        telegram_message_id: '100',
        content: 'How do teams evaluate this product?',
        is_original: true,
      },
    ]);
  });

  it('keeps a durable delivery_unknown record when Telegram delivery fails', async () => {
    const expertId = await insertExpert();
    telegram.shouldFail = true;

    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'Will this be rolled back?', topic: 'B2B SaaS' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ deliveryStatus: 'delivery_unknown' });
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(1);
  });

  it('selects an available expert by exact specialty when expertId is omitted', async () => {
    const expertId = await insertExpert('Logistics');

    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { question: 'What delays last-mile delivery?', topic: 'logistics' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ expert: { id: expertId } });
  });

  it('enforces one open call per expert', async () => {
    const expertId = await insertExpert();
    const payload = { expertId, question: 'First question', topic: 'B2B SaaS' };
    expect((await app.inject({ method: 'POST', url: '/calls', payload })).statusCode).toBe(201);

    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { ...payload, question: 'Second question' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'EXPERT_HAS_OPEN_CALL' } });
  });

  it('allows only one of two concurrent calls for the same expert', async () => {
    const expertId = await insertExpert();

    const responses = await Promise.all([
      app.inject({
        method: 'POST',
        url: '/calls',
        payload: { expertId, question: 'Concurrent question A', topic: 'B2B SaaS' },
      }),
      app.inject({
        method: 'POST',
        url: '/calls',
        payload: { expertId, question: 'Concurrent question B', topic: 'B2B SaaS' },
      }),
    ]);

    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([201, 409]);
  });

  it('returns unread expert messages once and marks them delivered atomically', async () => {
    const expertId = await insertExpert();
    const createResponse = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'Original question', topic: 'B2B SaaS' },
    });
    const callId = createResponse.json<{ callId: string }>().callId;
    await pool.query(
      `
        INSERT INTO messages (call_id, author, content)
        VALUES ($1, 'expert', 'First answer'), ($1, 'user', 'Internal follow-up')
      `,
      [callId],
    );

    const first = await app.inject({ method: 'GET', url: `/calls/${callId}` });
    const second = await app.inject({ method: 'GET', url: `/calls/${callId}` });

    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({
      callId,
      messages: [{ author: 'expert', content: 'First answer' }],
    });
    expect(second.json()).toMatchObject({ callId, messages: [] });
  });

  it('adds a follow-up and reopens an answered call', async () => {
    const expertId = await insertExpert();
    const created = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'Original question', topic: 'B2B SaaS' },
    });
    const callId = created.json<{ callId: string }>().callId;
    await pool.query(
      "UPDATE calls SET status = 'answered', pending_message_id = NULL WHERE id = $1",
      [callId],
    );

    const response = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/messages`,
      payload: { message: 'Can you share a concrete example?' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ status: 'open' });
    const persisted = await pool.query<{ status: string; content: string }>(
      `
        SELECT c.status, m.content
        FROM calls c
        JOIN messages m ON m.call_id = c.id
        WHERE c.id = $1 AND m.id = $2
      `,
      [callId, response.json<{ messageId: string }>().messageId],
    );
    expect(persisted.rows[0]).toMatchObject({
      status: 'open',
      content: 'Can you share a concrete example?',
    });
    expect(telegram.deliveries.at(-1)).toMatchObject({
      kind: 'question',
      content:
        freeQuestionEnvelope('Can you share a concrete example?'),
    });
    expect(
      (
        await pool.query('SELECT 1 FROM telegram_messages WHERE call_id = $1', [callId])
      ).rowCount,
    ).toBe(2);
  });

  it('rejects a follow-up while the current question is unanswered', async () => {
    const expertId = await insertExpert();
    const created = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'Original question', topic: 'B2B SaaS' },
    });
    const callId = created.json<{ callId: string }>().callId;

    const response = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/messages`,
      payload: { message: 'Premature follow-up' },
    });

    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ error: { code: 'CALL_AWAITING_ANSWER' } });
    expect(telegram.deliveries).toHaveLength(1);
  });

  it('rejects invalid payloads and missing calls with stable error codes', async () => {
    const invalid = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { question: '   ', topic: 'B2B SaaS' },
    });
    const missing = await app.inject({
      method: 'GET',
      url: `/calls/${randomUUID()}`,
    });

    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toMatchObject({ error: { code: 'VALIDATION_ERROR' } });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({ error: { code: 'CALL_NOT_FOUND' } });
  });
});

describe('Telegram webhook', () => {
  it('authenticates, routes, and idempotently stores an expert reply', async () => {
    const telegramUserId = '700000001';
    const expertId = await insertExpert('B2B SaaS', telegramUserId);
    const created = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'What is the strongest buyer signal?', topic: 'B2B SaaS' },
    });
    const callId = created.json<{ callId: string }>().callId;
    const payload = {
      update_id: 9001,
      message: {
        message_id: 77,
        from: { id: Number(telegramUserId) },
        text: 'A funded implementation project.',
        reply_to_message: { message_id: 100 },
      },
    };

    const first = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload,
    });
    const replay = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload,
    });

    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(200);
    const stored = await pool.query<{
      content: string;
      status: string;
      reply_to_message_id: string;
      original_message_id: string;
    }>(
      `
        SELECT m.content, m.reply_to_message_id, c.original_message_id, c.status
        FROM messages m
        JOIN calls c ON c.id = m.call_id
        WHERE m.call_id = $1 AND m.author = 'expert'
      `,
      [callId],
    );
    expect(stored.rows).toEqual([
      {
        content: 'A funded implementation project.',
        status: 'answered',
        reply_to_message_id: stored.rows[0]?.original_message_id,
        original_message_id: stored.rows[0]?.original_message_id,
      },
    ]);

    const answer = await app.inject({ method: 'GET', url: `/calls/${callId}` });
    expect(answer.json()).toMatchObject({
      messages: [
        {
          content: 'A funded implementation project.',
          replyTo: {
            content: 'What is the strongest buyer signal?',
            kind: 'initial_question',
          },
        },
      ],
    });
  });

  it('attributes follow-up replies and keeps a newer question open after a delayed old reply', async () => {
    const telegramUserId = '700000020';
    const expertId = await insertExpert('B2B SaaS', telegramUserId);
    const created = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'Original question', topic: 'B2B SaaS' },
    });
    const callId = created.json<{ callId: string }>().callId;

    await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9010,
        message: {
          message_id: 90,
          from: { id: Number(telegramUserId) },
          text: 'Initial answer',
          reply_to_message: { message_id: 100 },
        },
      },
    });
    await app.inject({ method: 'GET', url: `/calls/${callId}` });

    const followup = await app.inject({
      method: 'POST',
      url: `/calls/${callId}/messages`,
      payload: { message: 'Can you give one concrete example?' },
    });
    const followupMessageId = followup.json<{ messageId: string }>().messageId;

    await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9011,
        message: {
          message_id: 91,
          from: { id: Number(telegramUserId) },
          text: 'Delayed addition to the initial answer',
          reply_to_message: { message_id: 100 },
        },
      },
    });

    const afterDelayedReply = await app.inject({ method: 'GET', url: `/calls/${callId}` });
    expect(afterDelayedReply.json()).toMatchObject({
      status: 'open',
      messages: [
        {
          content: 'Delayed addition to the initial answer',
          replyTo: { content: 'Original question', kind: 'initial_question' },
        },
      ],
    });

    await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9012,
        message: {
          message_id: 92,
          from: { id: Number(telegramUserId) },
          text: 'A concrete follow-up answer',
          reply_to_message: { message_id: 101 },
        },
      },
    });

    const answered = await app.inject({ method: 'GET', url: `/calls/${callId}` });
    expect(answered.json()).toMatchObject({
      status: 'answered',
      messages: [
        {
          content: 'A concrete follow-up answer',
          replyTo: {
            messageId: followupMessageId,
            content: 'Can you give one concrete example?',
            kind: 'follow_up',
          },
        },
      ],
    });
  });

  it('rejects an invalid webhook secret without changing state', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret' },
      payload: { update_id: 9002 },
    });

    expect(response.statusCode).toBe(401);
    expect((await pool.query('SELECT 1 FROM telegram_updates')).rowCount).toBe(0);
  });

  it('guides a known expert once for a retried standalone message without recording an answer', async () => {
    const telegramUserId = '700000010';
    await insertExpert('B2B SaaS', telegramUserId);
    const payload = {
      update_id: 9003,
      message: { message_id: 80, from: { id: Number(telegramUserId) }, text: 'No reply target' },
    };

    const first = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload,
    });
    const replay = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload,
    });

    expect(first.statusCode).toBe(200);
    expect(replay.statusCode).toBe(200);
    expect(telegram.deliveries).toEqual([
      {
        telegramUserId,
        kind: 'notice',
        content:
          'You have no active consultation session. Wait for a session invitation or use /settings to view your preferences.',
      },
    ]);
    expect((await pool.query("SELECT 1 FROM messages WHERE author = 'expert'")).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM telegram_messages')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM telegram_updates')).rowCount).toBe(1);
  });

  it('allows wallet registration with payments disabled while preserving free question delivery', async () => {
    const expertId = await insertExpert('B2B SaaS', '700000010');
    const wallet = '11111111111111111111111111111112';
    const registered = await app.inject({
      method: 'POST', url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: { update_id: 9010, message: { message_id: 89, from: { id: 700000010 }, chat: { id: 700000010, type: 'private' }, text: `/wallet ${wallet}` } },
    });
    expect(registered.statusCode).toBe(200);
    expect((await pool.query<{ wallet_address: string }>('SELECT wallet_address FROM experts WHERE id = $1', [expertId])).rows[0]!.wallet_address).toBe(wallet);
    const call = await app.inject({
      method: 'POST', url: '/calls', payload: { expertId, question: 'Free question?', topic: 'B2B SaaS' },
    });
    expect(call.statusCode).toBe(201);
    expect(telegram.deliveries.at(-1)).toMatchObject({ kind: 'question', content: freeQuestionEnvelope('Free question?') });
    expect((await pool.query('SELECT * FROM call_escrows')).rowCount).toBe(0);
  });

  it('silently ignores unknown senders and invalid reply mappings without mixing experts', async () => {
    const firstExpertId = await insertExpert('B2B SaaS', '700000010');
    const secondExpertId = await insertExpert('Logistics', '700000011');
    await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId: firstExpertId, question: 'Question A', topic: 'B2B SaaS' },
    });
    await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId: secondExpertId, question: 'Question B', topic: 'Logistics' },
    });

    const unknownSender = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9004,
        message: { message_id: 80, from: { id: 799999999 }, text: 'Unknown sender' },
      },
    });
    const wrongExpert = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9005,
        message: {
          message_id: 81,
          from: { id: 700000010 },
          text: 'Replying to the other expert message',
          reply_to_message: { message_id: 101 },
        },
      },
    });

    expect(unknownSender.statusCode).toBe(200);
    expect(wrongExpert.statusCode).toBe(200);
    expect((await pool.query("SELECT 1 FROM messages WHERE author = 'expert'")).rowCount).toBe(0);
    expect(telegram.deliveries.filter(({ kind }) => kind === 'notice')).toHaveLength(0);
  });
});

describe('MCP Streamable HTTP transport', () => {
  it('advertises and executes all Expert Call tools through the official client', async () => {
    await insertExpert('MCP Testing');
    const client = new Client({ name: 'askhuman-integration-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', appUrl));

    try {
      await client.connect(transport as Transport);

      const tools = await client.listTools();
      expect(tools.tools.map(({ name }) => name).sort()).toEqual([
        'ask_expert',
        'cancel_expert_invitation',
        'create_investigation',
        'end_session',
        'get_answer',
        'get_answer_feedback',
        'get_consultation_context',
        'get_expert_invitation',
        'get_investigation',
        'get_investigation_history',
        'get_session',
        'invite_expert',
        'record_answer_feedback',
        'send_followup',
        'share_answer_feedback',
        'start_session',
        'stop_responses',
        'update_investigation',
      ]);
      expect(tools.tools.find(({ name }) => name === 'get_answer')?.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });

      const invalid = await client.callTool({
        name: 'ask_expert',
        arguments: { question: '   ', topic: 'MCP Testing' },
      });
      expect(invalid.isError).toBe(true);

      const created = await client.callTool({
        name: 'ask_expert',
        arguments: { question: 'How should MCP tools be evaluated?', topic: 'MCP Testing' },
      });
      expect(created.isError).not.toBe(true);
      expect(created.structuredContent).toMatchObject({ status: 'open' });
      const callId = (created.structuredContent as { callId: string }).callId;

      const originalMessage = await pool.query<{ id: string }>(
        'SELECT original_message_id AS id FROM calls WHERE id = $1',
        [callId],
      );
      await pool.query(
        `
          INSERT INTO messages (call_id, author, content, reply_to_message_id)
          VALUES ($1, 'expert', 'Evaluate the protocol contract end to end', $2)
        `,
        [callId, originalMessage.rows[0]?.id],
      );
      await pool.query(
        "UPDATE calls SET status = 'answered', pending_message_id = NULL WHERE id = $1",
        [callId],
      );

      const answer = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(answer.structuredContent).toMatchObject({
        callId,
        status: 'answered',
        messages: [
          {
            author: 'expert',
            content: 'Evaluate the protocol contract end to end',
            replyTo: { kind: 'initial_question' },
          },
        ],
      });
      const answerText = getToolText(answer.content);
      expect(answerText).toContain('Received 1 new expert message(s)');
      expect(answerText).toContain('Evaluate the protocol contract end to end');
      expect(answerText).toContain('How should MCP tools be evaluated?');
      expect(getMirroredStructuredContent(answerText)).toEqual(answer.structuredContent);

      const consumed = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(consumed.structuredContent).toMatchObject({ callId, status: 'answered', messages: [] });
      const consumedText = getToolText(consumed.content);
      expect(consumedText).toContain('No new expert messages');
      expect(getMirroredStructuredContent(consumedText)).toEqual(consumed.structuredContent);

      const followup = await client.callTool({
        name: 'send_followup',
        arguments: { callId, message: 'Which edge cases matter most?' },
      });
      expect(followup.structuredContent).toMatchObject({ status: 'open' });
      const stopped = await client.callTool({ name: 'stop_responses', arguments: { callId } });
      expect(stopped.isError).not.toBe(true);
      expect(stopped.structuredContent).toMatchObject({ callId, status: 'closed' });
      expect(getMirroredStructuredContent(getToolText(stopped.content))).toEqual(stopped.structuredContent);
    } finally {
      await client.close();
    }
  });

  it('rejects unsupported MCP transport methods explicitly', async () => {
    const response = await app.inject({ method: 'GET', url: '/mcp' });

    expect(response.statusCode).toBe(405);
    expect(response.json()).toMatchObject({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed' },
    });
  });
});
