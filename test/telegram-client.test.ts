import { afterEach, describe, expect, it, vi } from 'vitest';
import { TelegramClient } from '../src/telegram/client.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('TelegramClient', () => {
  it('sends ordinary questions and notices without forcing Reply', async () => {
    const requests: Record<string, unknown>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        if (typeof init?.body !== 'string') throw new Error('Expected a JSON request body');
        requests.push(JSON.parse(init.body) as Record<string, unknown>);
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, result: { message_id: 42 } }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        );
      }),
    );
    const client = new TelegramClient('123456:test-token');

    await client.sendMessage('700000001', 'Consultation question');
    await client.sendNotice('700000001', 'Standalone message guidance');

    expect(requests).toEqual([
      {
        chat_id: '700000001',
        text: 'Consultation question',
      },
      {
        chat_id: '700000001',
        text: 'Standalone message guidance',
      },
    ]);
  });
});
