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

class FakeTelegramMessenger implements ExpertMessenger {
  readonly deliveries: { telegramUserId: string; content: string; messageId: number }[] = [];
  shouldFail = false;
  private nextMessageId = 100;

  sendMessage(telegramUserId: string, content: string): Promise<number> {
    if (this.shouldFail) return Promise.reject(new Error('Simulated Telegram failure'));
    const messageId = this.nextMessageId++;
    this.deliveries.push({ telegramUserId, content, messageId });
    return Promise.resolve(messageId);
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
  app = buildApp({
    pool,
    telegram: { messenger: telegram, webhookSecret },
  });
  appUrl = await app.listen({ host: '127.0.0.1', port: 0 });
});

beforeEach(async () => {
  telegram.reset();
  await pool.query('TRUNCATE telegram_updates, telegram_messages, messages, calls, experts CASCADE');
});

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
  it('creates a call for an explicitly selected expert', async () => {
    const expertId = await insertExpert();

    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'How do teams evaluate this product?', topic: 'B2B SaaS' },
    });

    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ status: 'open', expert: { id: expertId } });
    expect(telegram.deliveries).toEqual([
      expect.objectContaining({ content: 'How do teams evaluate this product?' }),
    ]);
    const mapping = await pool.query<{ telegram_message_id: string }>(
      'SELECT telegram_message_id FROM telegram_messages WHERE call_id = $1',
      [response.json<{ callId: string }>().callId],
    );
    expect(mapping.rows).toEqual([{ telegram_message_id: '100' }]);
  });

  it('rolls back call creation when Telegram delivery fails', async () => {
    const expertId = await insertExpert();
    telegram.shouldFail = true;

    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      payload: { expertId, question: 'Will this be rolled back?', topic: 'B2B SaaS' },
    });

    expect(response.statusCode).toBe(500);
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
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
    await pool.query("UPDATE calls SET status = 'answered' WHERE id = $1", [callId]);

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
        WHERE c.id = $1
      `,
      [callId],
    );
    expect(persisted.rows[0]).toMatchObject({
      status: 'open',
      content: 'Can you share a concrete example?',
    });
    expect(telegram.deliveries.at(-1)).toMatchObject({
      content: 'Can you share a concrete example?',
    });
    expect(
      (
        await pool.query('SELECT 1 FROM telegram_messages WHERE call_id = $1', [callId])
      ).rowCount,
    ).toBe(2);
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
    const stored = await pool.query<{ content: string; status: string }>(
      `
        SELECT m.content, c.status
        FROM messages m
        JOIN calls c ON c.id = m.call_id
        WHERE m.call_id = $1 AND m.author = 'expert'
      `,
      [callId],
    );
    expect(stored.rows).toEqual([
      { content: 'A funded implementation project.', status: 'answered' },
    ]);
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

  it('ignores messages without a valid reply mapping and does not mix experts', async () => {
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

    const looseMessage = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9003,
        message: { message_id: 80, from: { id: 700000010 }, text: 'No reply target' },
      },
    });
    const wrongExpert = await app.inject({
      method: 'POST',
      url: '/telegram/webhook',
      headers: { 'x-telegram-bot-api-secret-token': webhookSecret },
      payload: {
        update_id: 9004,
        message: {
          message_id: 81,
          from: { id: 700000010 },
          text: 'Replying to the other expert message',
          reply_to_message: { message_id: 101 },
        },
      },
    });

    expect(looseMessage.statusCode).toBe(200);
    expect(wrongExpert.statusCode).toBe(200);
    expect((await pool.query("SELECT 1 FROM messages WHERE author = 'expert'")).rowCount).toBe(0);
  });
});

describe('MCP Streamable HTTP transport', () => {
  it('advertises and executes all Expert Call tools through the official client', async () => {
    await insertExpert('MCP Testing');
    const client = new Client({ name: 'askhuman-integration-test', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('/mcp', appUrl));

    try {
      await client.connect(transport);

      const tools = await client.listTools();
      expect(tools.tools.map(({ name }) => name).sort()).toEqual([
        'ask_expert',
        'get_answer',
        'send_followup',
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

      await pool.query(
        `
          INSERT INTO messages (call_id, author, content)
          VALUES ($1, 'expert', 'Evaluate the protocol contract end to end')
        `,
        [callId],
      );
      await pool.query("UPDATE calls SET status = 'answered' WHERE id = $1", [callId]);

      const answer = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(answer.structuredContent).toMatchObject({
        callId,
        status: 'answered',
        messages: [{ author: 'expert', content: 'Evaluate the protocol contract end to end' }],
      });

      const followup = await client.callTool({
        name: 'send_followup',
        arguments: { callId, message: 'Which edge cases matter most?' },
      });
      expect(followup.structuredContent).toMatchObject({ status: 'open' });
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
