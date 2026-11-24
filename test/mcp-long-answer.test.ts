import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it, vi } from 'vitest';
import { createAskHumanMcpServer } from '../src/mcp/server.js';
import { HttpAskHumanApi, type AskHumanApi } from '../src/mcp/api-client.js';

const expert = () => ({ id: randomUUID(), alias: 'Synthetic Expert', specialty: 'Research', identity: 'hidden' });
const message = (extra: Record<string, unknown> = {}) => ({ id: randomUUID(), author: 'expert', billing: 'free', content: 'Part of the answer', createdAt: new Date().toISOString(),
  replyTo: { messageId: randomUUID(), content: 'Which method?', kind: 'initial_question' }, ...extra });
const answer = (callId: string, messages: unknown[], session?: unknown) => ({ callId, status: 'answered', billing: 'free', expert: expert(), originalQuestion: 'Which method?',
  topic: 'Research', createdAt: new Date().toISOString(), messages, ...(session ? { expertSession: session } : {}) });

async function connect(api: Partial<AskHumanApi>) {
  const server = createAskHumanMcpServer(api as AskHumanApi);
  const client = new Client({ name: 'synthetic', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, close: async () => { await client.close(); await server.close(); } };
}
const text = (result: object) => JSON.stringify((result as { content?: unknown }).content);

describe('M27.3 the MCP tells the agent about long answers and about a specialist who is writing', () => {
  it('get_answer returns the part with part, partCount and hasMore, and says to call again while hasMore is true', async () => {
    const callId = randomUUID();
    const first = answer(callId, [message({ part: 1, partCount: 3, hasMore: true })]);
    const last = answer(callId, [message({ part: 3, partCount: 3, hasMore: false })]);
    const getAnswer = vi.fn().mockResolvedValueOnce(first).mockResolvedValueOnce(last);
    const { client, close } = await connect({ getAnswer });
    try {
      const partial = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(partial.isError).not.toBe(true);
      expect(partial.structuredContent).toMatchObject({ messages: [{ part: 1, partCount: 3, hasMore: true }] });
      expect(text(partial)).toContain('part 1 of 3');
      expect(text(partial)).toContain('It is not complete yet; call get_answer again');
      const done = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(done.structuredContent).toMatchObject({ messages: [{ part: 3, partCount: 3, hasMore: false }] });
      expect(text(done)).not.toContain('not complete yet');
      const tool = (await client.listTools()).tools.find(({ name }) => name === 'get_answer')!;
      expect(tool.description).toContain('hasMore');
      expect(JSON.stringify(tool.outputSchema)).toContain('partCount');
    } finally { await close(); }
  });

  it('an answer that is not split carries none of the new fields and no warning', async () => {
    const callId = randomUUID();
    const { client, close } = await connect({ getAnswer: vi.fn().mockResolvedValue(answer(callId, [message()])) });
    try {
      const result = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(result.isError).not.toBe(true);
      expect(text(result)).not.toContain('hasMore');
      expect(text(result)).not.toContain('not complete yet');
    } finally { await close(); }
  });

  it('wait_for_answer with a long answer returns only the first part and tells the agent to call get_answer', async () => {
    const callId = randomUUID();
    const getAnswer = vi.fn().mockResolvedValue(answer(callId, [message({ part: 1, partCount: 10, hasMore: true })]));
    const { client, close } = await connect({ getAnswer });
    try {
      const result = await client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 1 } });
      expect(getAnswer).toHaveBeenCalledOnce();
      expect(result.structuredContent).toMatchObject({ messages: [{ part: 1, partCount: 10, hasMore: true }] });
      expect(text(result)).toContain('part 1 of 10');
      expect(text(result)).toContain('call get_answer again to read the next part, and repeat until hasMore is false');
    } finally { await close(); }
  });

  it('criterion 7: expertSession carries activity and draftParts, optional, and the old shape stays valid', async () => {
    const callId = randomUUID();
    const base = { state: 'active', invitationExpiresAt: null, responseDeadlineAt: null };
    const getAnswer = vi.fn()
      .mockResolvedValueOnce(answer(callId, [], { ...base, activity: 'drafting', draftParts: 3 }))
      .mockResolvedValueOnce(answer(callId, [], base))
      .mockResolvedValueOnce(answer(callId, [], { ...base, state: 'ended', activity: 'ended' }));
    const { client, close } = await connect({ getAnswer });
    try {
      const drafting = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(drafting.isError).not.toBe(true);
      expect(drafting.structuredContent).toMatchObject({ expertSession: { activity: 'drafting', draftParts: 3 }, messages: [] });
      const old = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(old.isError).not.toBe(true);
      expect(old.structuredContent).toMatchObject({ expertSession: base });
      expect((old.structuredContent as { expertSession: object }).expertSession).not.toHaveProperty('activity');
      const ended = await client.callTool({ name: 'get_answer', arguments: { callId } });
      expect(ended.structuredContent).toMatchObject({ expertSession: { activity: 'ended' } });
    } finally { await close(); }
  });

  it('wait_for_answer returns the activity of a closed call together with its last answer', async () => {
    const callId = randomUUID();
    const session = { state: 'ended', invitationExpiresAt: null, responseDeadlineAt: null, activity: 'ended' };
    const { client, close } = await connect({ getAnswer: vi.fn().mockResolvedValue({ ...answer(callId, [], session), status: 'closed' }) });
    try {
      const result = await client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 1 } });
      expect(result.structuredContent).toMatchObject({ expertSession: { activity: 'ended' } });
    } finally { await close(); }
  });

  it('the HTTP client keeps part, partCount, hasMore, activity and draftParts when it parses the backend answer', async () => {
    const callId = randomUUID();
    const body = answer(callId, [message({ part: 2, partCount: 4, hasMore: true })], { state: 'active', invitationExpiresAt: null, responseDeadlineAt: null, activity: 'drafting', draftParts: 2 });
    const api = new HttpAskHumanApi({ baseUrl: 'http://localhost:3000', fetchImplementation: vi.fn().mockResolvedValue(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })) });
    const parsed = await api.getAnswer(callId);
    expect(parsed.messages[0]).toMatchObject({ part: 2, partCount: 4, hasMore: true });
    expect(parsed.expertSession).toMatchObject({ activity: 'drafting', draftParts: 2 });
  });
});
