import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';

// Tool adapter used by a native agent. This process never invokes an LLM.
const session = JSON.parse(await readFile(process.argv[2] ?? '', 'utf8')) as {
  origin: string; accessToken: string;
};
const endpoint = new URL('/test/mcp', session.origin);
if (endpoint.protocol !== 'http:' || endpoint.hostname !== '127.0.0.1')
  throw new Error('The synthetic MCP tool adapter requires loopback');
const client = new Client({ name: 'native-mtest-agent-tool-adapter', version: '1.0.0' });
await client.connect(new StreamableHTTPClientTransport(endpoint, {
  requestInit: { headers: { authorization: `Bearer ${session.accessToken}` } },
}) as Transport);
try {
  if (process.argv[3] === 'list') console.log(JSON.stringify(await client.listTools()));
  else {
    const call = JSON.parse(await readFile(process.argv[3] ?? '', 'utf8')) as { name: string; arguments: Record<string, unknown> };
    const result = await client.callTool(call, undefined, { timeout: 600000 });
    const observation = { ...result };
    if (result.structuredContent) observation.content = [];
    const evidence = JSON.stringify({ ...call, arguments: result.isError ? {} : call.arguments, result: observation });
    const chunks: string[] = [];
    if (Buffer.byteLength(evidence) <= 12000) chunks.push(evidence);
    else {
      // Bounded evidence frames preserve complete large histories/reports even
      // with a low HTTP body limit. They are reassembled by ID, never truncated.
      const id = randomUUID(), total = Math.ceil(evidence.length / 2000);
      for (let index = 0; index < total; index++) chunks.push(JSON.stringify({ name: call.name,
        arguments: {}, result: { evidenceChunk: { id, index, total, data: evidence.slice(index * 2000, (index + 1) * 2000) } } }));
    }
    for (const body of chunks) {
      const recorded = await fetch(new URL('/test/observations', session.origin), {
        method: 'POST', headers: { authorization: `Bearer ${session.accessToken}`, 'content-type': 'application/json' }, body,
      });
      if (!recorded.ok) throw new Error('MCP evidence recording failed');
    }
    console.log(JSON.stringify(result));
  }
} finally { await client.close(); }
