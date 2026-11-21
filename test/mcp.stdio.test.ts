import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

let backend: Server;
let backendUrl: string;

beforeAll(async () => {
  backend = createServer((request, response) => {
    if (request.method === 'POST' && request.url === '/calls') {
      response.writeHead(201, { 'content-type': 'application/json' });
      response.end(
        JSON.stringify({
          callId: randomUUID(),
          status: 'open',
          billing: 'free',
          expert: { id: randomUUID(), alias: 'Silver Heron', specialty: 'B2B SaaS', identity: 'hidden' },
        }),
      );
      return;
    }

    response.writeHead(404, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Not found' } }));
  });
  await new Promise<void>((resolve, reject) => {
    backend.once('error', reject);
    backend.listen(0, '127.0.0.1', resolve);
  });
  const address = backend.address();
  if (!address || typeof address === 'string') throw new Error('Test backend did not bind to TCP');
  backendUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    backend.close((error) => (error ? reject(error) : resolve()));
  });
});

describe('MCP stdio transport', () => {
  it('works with an official MCP client process like Claude Desktop and Codex CLI use', async () => {
    const environment = Object.fromEntries(
      Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
    );
    environment.ASKHUMAN_API_URL = backendUrl;
    environment.PAYMENTS_ENABLED = 'false';

    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ['--import', 'tsx', 'src/mcp/stdio.ts'],
      cwd: process.cwd(),
      env: environment,
      stderr: 'pipe',
    });
    const client = new Client({ name: 'askhuman-stdio-test', version: '1.0.0' });

    try {
      await client.connect(transport);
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
        'share_answer_feedback',
        'start_session',
        'stop_responses',
        'update_investigation',
        'wait_for_answer',
      ]);

      const result = await client.callTool({
        name: 'ask_expert',
        arguments: { question: 'What blocks adoption?', topic: 'B2B SaaS' },
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ status: 'open' });
    } finally {
      await client.close();
    }
  });
});
