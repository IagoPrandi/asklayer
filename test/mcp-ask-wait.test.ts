import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAskHumanMcpServer, type McpServerOptions } from '../src/mcp/server.js';
import { createMcpFetchHandler } from '../src/mcp/fetch.js';
import { FREE_CONNECTION_INSTRUCTIONS, CONSULTATION_INSTRUCTIONS } from '../src/mcp/instructions.js';
import { DEFAULT_WAIT_MODE } from '../src/mcp/wait.js';
import type { AskHumanApi } from '../src/mcp/api-client.js';

const SECRET = 'PRIVATE-DRAFT-TEXT-THAT-MUST-NEVER-LEAK';
const expert = () => ({ id: randomUUID(), alias: 'Synthetic Expert', specialty: 'Research', identity: 'hidden' });
const message = () => ({ id: randomUUID(), author: 'expert', billing: 'free', content: 'The answer', createdAt: new Date().toISOString(),
  replyTo: { messageId: randomUUID(), content: 'Which method?', kind: 'initial_question' } });
const future = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const session = (extra: Record<string, unknown> = {}) => ({ state: 'active', invitationExpiresAt: null, responseDeadlineAt: future(600), activity: 'idle', ...extra });
const answer = (callId: string, extra: Record<string, unknown> = {}) => ({ callId, status: 'open', billing: 'free', expert: expert(), originalQuestion: SECRET,
  topic: 'Research', createdAt: new Date().toISOString(), messages: [], expertSession: session(), ...extra });

async function connect(api: Partial<AskHumanApi>, { financial = false, options = {}, instructions }: { financial?: boolean; options?: McpServerOptions; instructions?: string } = {}) {
  const server = createAskHumanMcpServer(api as AskHumanApi, instructions ?? (financial ? CONSULTATION_INSTRUCTIONS : FREE_CONNECTION_INSTRUCTIONS), financial, options);
  const client = new Client({ name: 'synthetic', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, server, close: async () => { await client.close(); await server.close(); } };
}
const text = (result: unknown) => JSON.stringify((result as { content?: unknown }).content);
const errorOf = (result: unknown) => (JSON.parse(((result as { content: { text: string }[] }).content[0]!).text) as { error: { code: string; message: string; errorId?: string } }).error;
const NO_TIMEOUT = { timeout: 100_000_000 };

describe('M27.4.1 ask_expert without topic, fingerprint of the repetition and errors with a code', () => {
  it('criterion 2: topic is not in the free schema, and an old client that still sends it is ignored without error', async () => {
    const askExpert = vi.fn().mockResolvedValue({ callId: randomUUID(), status: 'open', billing: 'free', expert: expert() });
    const { client, close } = await connect({ askExpert });
    try {
      const tool = (await client.listTools()).tools.find(({ name }) => name === 'ask_expert')!;
      expect(Object.keys(tool.inputSchema.properties ?? {})).not.toContain('topic');
      expect(Object.keys(tool.inputSchema.properties ?? {})).toEqual(expect.arrayContaining(['expertId', 'requestId', 'question', 'investigationId', 'callId']));
      const expertId = randomUUID();
      const result = await client.callTool({ name: 'ask_expert', arguments: { expertId, investigationId: randomUUID(), requestId: randomUUID(), question: 'Which method?', topic: 'Old Cached Specialty' } });
      expect(result.isError).not.toBe(true);
      expect(askExpert).toHaveBeenCalledOnce();
      // Whatever an old client sends, the free flow never forwards a topic: the expertId decides.
      expect(askExpert.mock.calls[0]![1]).toBeUndefined();
      expect(askExpert.mock.calls[0]![2]).toMatchObject({ expertId });
    } finally { await close(); }
  });

  it('the paid flow keeps topic in the schema and requires it', async () => {
    const askExpert = vi.fn();
    const { client, close } = await connect({ askExpert }, { financial: true });
    try {
      const tool = (await client.listTools()).tools.find(({ name }) => name === 'ask_expert')!;
      expect(Object.keys(tool.inputSchema.properties ?? {})).toContain('topic');
      const missing = await client.callTool({ name: 'ask_expert', arguments: { question: 'Which method?' } });
      expect(missing.isError).toBe(true);
      expect(errorOf(missing).code).toBe('TOPIC_REQUIRED');
      expect(askExpert).not.toHaveBeenCalled();
    } finally { await close(); }
  });

  it('criterion 4: a new consultation without expertId is EXPERT_REQUIRED with the instruction, before any backend call', async () => {
    const askExpert = vi.fn();
    const { client, close } = await connect({ askExpert });
    try {
      const result = await client.callTool({ name: 'ask_expert', arguments: { investigationId: randomUUID(), requestId: randomUUID(), question: 'Which method?' } });
      expect(result.isError).toBe(true);
      const error = errorOf(result);
      expect(error.code).toBe('EXPERT_REQUIRED');
      expect(error.message).toContain('expertId');
      expect(error.message).toContain('get_consultation_context');
      expect(error.message).toContain('get_expert_invitation');
      expect(askExpert).not.toHaveBeenCalled();
    } finally { await close(); }
  });

  it('criterion 5: no plain Error escapes as a generic code from the three former sites', async () => {
    const withoutInteraction = await connect({});
    const withApi = await connect({ sendFollowup: vi.fn() });
    try {
      const unsupported = await withoutInteraction.client.callTool({ name: 'get_investigation', arguments: { investigationId: randomUUID() } });
      expect(errorOf(unsupported).code).toBe('INTERACTION_UNSUPPORTED');
      const both = await withApi.client.callTool({ name: 'ask_expert', arguments: { callId: randomUUID(), expertId: randomUUID(), question: 'More?' } });
      expect(errorOf(both).code).toBe('FOLLOWUP_ROUTING_NOT_ALLOWED');
      const none = await withApi.client.callTool({ name: 'ask_expert', arguments: { question: 'More?' } });
      expect(errorOf(none).code).toBe('EXPERT_REQUIRED');
      for (const result of [unsupported, both, none]) expect(errorOf(result).code).not.toBe('MCP_OPERATION_FAILED');
    } finally { await withoutInteraction.close(); await withApi.close(); }
  });

  it('criterion 5: an unknown error answers MCP_OPERATION_FAILED with an errorId that is in the server log, without the message', async () => {
    const lines: string[] = [];
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { lines.push(String(chunk)); return true; });
    const { client, close } = await connect({ getAnswer: vi.fn().mockRejectedValue(new Error(`boom ${SECRET}`)) });
    try {
      const result = await client.callTool({ name: 'get_answer', arguments: { callId: randomUUID() } });
      expect(result.isError).toBe(true);
      const error = errorOf(result);
      expect(error.code).toBe('MCP_OPERATION_FAILED');
      expect(error.errorId).toMatch(/^[0-9a-f-]{36}$/);
      expect(error.message).toContain(error.errorId!);
      const logged = lines.filter(line => line.includes(error.errorId!));
      expect(logged).toHaveLength(1);
      expect(logged[0]).toContain('MCP_OPERATION_FAILED');
      expect(logged[0]).not.toContain(SECRET);
      expect(text(result)).not.toContain(SECRET);
    } finally { write.mockRestore(); await close(); }
  });

  it('a known domain error carries no errorId and is not logged as unknown', async () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const { client, close } = await connect({});
    try {
      const result = await client.callTool({ name: 'ask_expert', arguments: { question: 'More?' } });
      expect(errorOf(result).errorId).toBeUndefined();
      expect(write).not.toHaveBeenCalled();
    } finally { write.mockRestore(); await close(); }
  });
});

describe('M27.4.2 wait_for_answer', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('criterion 6: without an answer and with an open deadline it says keepWaiting, the deadline, the time left and to wait again', async () => {
    const callId = randomUUID();
    const deadline = future(600);
    const getAnswer = vi.fn().mockImplementation(() => Promise.resolve(answer(callId, { expertSession: session({ responseDeadlineAt: deadline, activity: 'idle' }) })));
    const { client, close } = await connect({ getAnswer });
    try {
      const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 10 } }, undefined, NO_TIMEOUT);
      await vi.advanceTimersByTimeAsync(11_000);
      const result = await pending;
      expect(result.structuredContent).toMatchObject({ callId, timedOut: true, keepWaiting: true, responseDeadlineAt: deadline, activity: 'idle' });
      const left = (result.structuredContent as { secondsRemaining: number }).secondsRemaining;
      expect(left).toBeGreaterThan(580);
      expect(left).toBeLessThanOrEqual(600);
      expect(text(result)).toContain('Call wait_for_answer again');
      expect(text(result)).toContain('do not hand the turn back to the user');
      expect(text(result)).not.toContain('Read investigation history');
    } finally { await close(); }
  });

  it('criterion 6: past the deadline, or with the session ended, keepWaiting is false and the text says what to do', async () => {
    const callId = randomUUID();
    for (const [expertSession, status] of [[session({ responseDeadlineAt: future(-5) }), 'open'], [session({ state: 'ended', activity: 'ended' }), 'open'], [session(), 'closed']] as const) {
      const { client, close } = await connect({ getAnswer: vi.fn().mockResolvedValue(answer(callId, { expertSession, status })) });
      try {
        const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 3 } }, undefined, NO_TIMEOUT);
        await vi.advanceTimersByTimeAsync(4_000);
        const result = await pending;
        if (status === 'closed' || expertSession.state === 'ended') {
          // A closed call or an ended session ends the wait at once, with its last state, and says not to wait again.
          expect(result.structuredContent).toMatchObject({ callId, keepWaiting: false });
          expect(text(result)).toContain('Do not wait again');
        } else {
          expect(result.structuredContent).toMatchObject({ callId, timedOut: true, keepWaiting: false });
          expect(text(result)).toContain('Do not wait again');
          expect(text(result)).toContain('stop_responses');
        }
      } finally { await close(); }
    }
  });

  it('with an answer, the result reminds the exits: a follow-up with callId or stop_responses', async () => {
    const callId = randomUUID();
    const { client, close } = await connect({ getAnswer: vi.fn().mockResolvedValue(answer(callId, { status: 'answered', messages: [message()] })) });
    try {
      const result = await client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 5 } });
      expect(result.structuredContent).toMatchObject({ messages: [{ content: 'The answer' }] });
      expect(text(result)).toContain('ask_expert with callId');
      expect(text(result)).toContain('stop_responses');
    } finally { await close(); }
  });

  it('criterion 8: the old contract stays valid: a call with the old maximum works, and a result without session has no new field', async () => {
    const callId = randomUUID();
    const { client, close } = await connect({ getAnswer: vi.fn().mockResolvedValue({ ...answer(callId), expertSession: undefined }) });
    try {
      const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 25 } }, undefined, NO_TIMEOUT);
      await vi.advanceTimersByTimeAsync(26_000);
      const result = await pending;
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({ callId, timedOut: true });
      for (const field of ['keepWaiting', 'secondsRemaining', 'responseDeadlineAt', 'activity']) expect(result.structuredContent).not.toHaveProperty(field);
      const tool = (await client.listTools()).tools.find(({ name }) => name === 'wait_for_answer')!;
      expect(tool.inputSchema.required).toEqual(['callId']);
    } finally { await close(); }
  });

  it('loop mode: without a progressToken the call is limited to 45 seconds, with a default of 40', async () => {
    const callId = randomUUID();
    for (const [requested, expectedSeconds] of [[undefined, 40], [270, 45]] as const) {
      const getAnswer = vi.fn().mockImplementation(() => Promise.resolve(answer(callId)));
      const { client, close } = await connect({ getAnswer }, { options: { waitMode: 'long' } });
      try {
        const started = Date.now();
        let finishedAt = 0;
        const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId, ...(requested ? { timeoutSeconds: requested } : {}) } }, undefined, NO_TIMEOUT)
          .then(result => { finishedAt = Date.now(); return result; });
        await vi.advanceTimersByTimeAsync(120_000);
        const result = await pending;
        expect(result.structuredContent).toMatchObject({ timedOut: true, keepWaiting: true });
        expect(Math.round((finishedAt - started) / 1000)).toBe(expectedSeconds);
      } finally { await close(); }
    }
  });

  it('criterion 9: the default mode is long: with a progressToken the call stays open with progress; without one it is a loop step of 40 s', async () => {
    expect(DEFAULT_WAIT_MODE).toBe('long');
    const callId = randomUUID();
    const read = () => vi.fn().mockImplementation(() => Promise.resolve(answer(callId)));
    const withToken = await connect({ getAnswer: read() });
    try {
      const onprogress = vi.fn();
      let finishedAt = 0;
      const started = Date.now();
      const pending = withToken.client.callTool({ name: 'wait_for_answer', arguments: { callId } }, undefined, { ...NO_TIMEOUT, onprogress }).then(r => { finishedAt = Date.now(); return r; });
      await vi.advanceTimersByTimeAsync(300_000);
      expect((await pending).structuredContent).toMatchObject({ timedOut: true, keepWaiting: true });
      expect(Math.round((finishedAt - started) / 1000)).toBe(270);
      expect(onprogress.mock.calls.length).toBeGreaterThanOrEqual(17);
    } finally { await withToken.close(); }
    const without = await connect({ getAnswer: read() });
    try {
      let finishedAt = 0;
      const started = Date.now();
      const pending = without.client.callTool({ name: 'wait_for_answer', arguments: { callId } }, undefined, NO_TIMEOUT).then(r => { finishedAt = Date.now(); return r; });
      await vi.advanceTimersByTimeAsync(120_000);
      await pending;
      expect(Math.round((finishedAt - started) / 1000)).toBe(40);
    } finally { await without.close(); }
  });

  it('criterion 9: waitMode loop forces the loop even with a progressToken: capped at 45 s and no progress sent', async () => {
    const callId = randomUUID();
    const { client, close } = await connect({ getAnswer: vi.fn().mockImplementation(() => Promise.resolve(answer(callId))) }, { options: { waitMode: 'loop' } });
    try {
      const onprogress = vi.fn();
      let finishedAt = 0;
      const started = Date.now();
      const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId, timeoutSeconds: 270 } }, undefined, { ...NO_TIMEOUT, onprogress }).then(r => { finishedAt = Date.now(); return r; });
      await vi.advanceTimersByTimeAsync(120_000);
      expect((await pending).structuredContent).toMatchObject({ timedOut: true, keepWaiting: true });
      expect(Math.round((finishedAt - started) / 1000)).toBe(45);
      expect(onprogress).not.toHaveBeenCalled();
    } finally { await close(); }
  });

  describe('long mode', () => {
    const long: McpServerOptions = { waitMode: 'long' };

    it('criterion 11: progress every 15 seconds, increasing, with activity and draftParts and never the content; drafting does not end the wait', async () => {
      const callId = randomUUID();
      const drafting = answer(callId, { expertSession: session({ activity: 'drafting', draftParts: 2 }) });
      const getAnswer = vi.fn().mockImplementation(() => Promise.resolve(drafting));
      const { client, close } = await connect({ getAnswer }, { options: long });
      try {
        const updates: { progress: number; message?: string | undefined }[] = [];
        const started = Date.now();
        let finishedAt = 0;
        const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId } }, undefined,
          { ...NO_TIMEOUT, onprogress: update => updates.push({ progress: update.progress, message: update.message }) })
          .then(result => { finishedAt = Date.now(); return result; });
        await vi.advanceTimersByTimeAsync(300_000);
        const result = await pending;
        // 270 s call, one notification every 15 s: the one at 270 s is replaced by the result.
        expect(updates.length).toBeGreaterThanOrEqual(17);
        expect(updates.length).toBeLessThanOrEqual(18);
        const progress = updates.map(update => update.progress);
        expect(progress).toEqual([...progress].sort((a, b) => a - b));
        expect(new Set(progress).size).toBe(progress.length);
        expect(progress[0]).toBeGreaterThanOrEqual(15);
        expect(progress[0]).toBeLessThanOrEqual(17);
        expect(progress[1]! - progress[0]!).toBeGreaterThanOrEqual(15);
        for (const update of updates) {
          expect(update.message).toContain('activity: drafting');
          expect(update.message).toContain('draftParts: 2');
          expect(update.message).not.toContain(SECRET);
        }
        expect(Math.round((finishedAt - started) / 1000)).toBe(270);
        expect(result.structuredContent).toMatchObject({ timedOut: true, keepWaiting: true, activity: 'drafting', draftParts: 2 });
      } finally { await close(); }
    });

    it('criterion 10: an answer that arrives in the middle ends the call at once, within one poll', async () => {
      const callId = randomUUID();
      const arrivesAt = Date.now() + 31_000;
      const getAnswer = vi.fn().mockImplementation(() => Promise.resolve(Date.now() >= arrivesAt
        ? answer(callId, { status: 'answered', messages: [message()] }) : answer(callId)));
      const { client, close } = await connect({ getAnswer }, { options: long });
      try {
        const updates: number[] = [];
        let finishedAt = 0;
        const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId } }, undefined, { ...NO_TIMEOUT, onprogress: update => updates.push(update.progress) })
          .then(result => { finishedAt = Date.now(); return result; });
        await vi.advanceTimersByTimeAsync(60_000);
        const result = await pending;
        expect(result.structuredContent).toMatchObject({ messages: [{ content: 'The answer' }] });
        expect(finishedAt - (arrivesAt - 31_000)).toBeLessThanOrEqual(31_000 + 2_000);
        expect(updates).toHaveLength(2);
      } finally { await close(); }
    });

    it('criterion 10: cancelling by the client stops the wait, starts no read afterwards and leaves none in progress', async () => {
      const callId = randomUUID();
      let inFlight = 0, started = 0;
      const getAnswer = vi.fn().mockImplementation((_id: string, signal?: AbortSignal) => new Promise((resolve, reject) => {
        inFlight += 1; started += 1;
        const onAbort = () => { clearTimeout(timer); inFlight -= 1; reject(new Error('aborted')); };
        const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); inFlight -= 1; resolve(answer(callId)); }, 500);
        signal?.addEventListener('abort', onAbort, { once: true });
      }));
      const { client, close } = await connect({ getAnswer }, { options: long });
      try {
        const controller = new AbortController();
        const pending = client.callTool({ name: 'wait_for_answer', arguments: { callId } }, undefined, { ...NO_TIMEOUT, signal: controller.signal }).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(20_000);
        expect(started).toBeGreaterThan(5);
        const readsBefore = started;
        controller.abort();
        await vi.advanceTimersByTimeAsync(10);
        expect(await pending).toBeInstanceOf(Error);
        // The server learned of the cancellation: nothing is in flight and nothing starts in the next minutes.
        expect(inFlight).toBe(0);
        await vi.advanceTimersByTimeAsync(120_000);
        expect(started - readsBefore).toBeLessThanOrEqual(1);
        expect(inFlight).toBe(0);
      } finally { await close(); }
    });
  });
});

describe('M27.4.3 descriptions and instructions', () => {
  it('criterion 7: tools/list says the wait is blocking and repeated, and the exits are a follow-up or stop_responses', async () => {
    const { client, close } = await connect({});
    try {
      const tools = (await client.listTools()).tools;
      const wait = tools.find(({ name }) => name === 'wait_for_answer')!.description!;
      for (const phrase of ['Blocking wait', 'subagent', 'keepWaiting true, call wait_for_answer again', 'do not hand the turn back to the user', 'ask_expert and callId', 'stop_responses', 'hasMore', 'drafting']) expect(wait).toContain(phrase);
      const ask = tools.find(({ name }) => name === 'ask_expert')!.description!;
      for (const phrase of ['expertId', 'question', 'investigationId', 'requestId', 'EXPERT_REQUIRED', 'repetitions']) expect(ask).toContain(phrase);
      expect(ask).not.toMatch(/\btopic is required\b/i);
      const answerTool = tools.find(({ name }) => name === 'get_answer')!.description!;
      expect(answerTool).toContain('hasMore');
      expect(answerTool).toContain('drafting');
    } finally { await close(); }
  });

  it('criterion 7: the instructions of the free connection say it, never require topic, and mention parts and activity', async () => {
    const { client, close } = await connect({});
    try {
      const instructions = client.getInstructions()!;
      expect(instructions).toContain('blocking and repeated');
      expect(instructions).toContain('keepWaiting true');
      expect(instructions).toContain('subagents or background tasks');
      expect(instructions).toContain('stop_responses');
      expect(instructions).toContain('ask_expert with callId');
      expect(instructions).toContain('hasMore');
      expect(instructions).toContain('expertSession.activity');
      expect(instructions).toContain('EXPERT_REQUIRED');
      expect(instructions).not.toMatch(/topic exactly matching/);
      expect(instructions).not.toMatch(/and topic\b/);
    } finally { await close(); }
  });

  it('the instructions of the paid connection also describe the blocking, repeated wait', () => {
    expect(CONSULTATION_INSTRUCTIONS).toContain('blocking and repeated');
    expect(CONSULTATION_INSTRUCTIONS).toContain('keepWaiting true');
  });
});

describe('M27.4.2 progress over the HTTP transport', () => {
  const body = (extra: Record<string, unknown>, name = 'wait_for_answer') => JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
    params: { name, arguments: { callId: '00000000-0000-4000-8000-000000000001', timeoutSeconds: 5 }, ...extra } });
  const post = (payload: string) => new Request('https://example.test/mcp', { method: 'POST', body: payload,
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' } });
  const handler = (waitMode: 'long' | 'loop', getAnswer: () => Promise<unknown>) => createMcpFetchHandler({
    api: () => ({ getAnswer }) as unknown as AskHumanApi, authorize: () => true, allowedOrigins: [], financialTools: false,
    server: { waitMode, waitTiming: { pollMs: 10, progressMs: 40 } },
  });

  it('long mode with a progressToken answers as a stream that carries the progress notifications and then the result', async () => {
    const arrivesAt = Date.now() + 150;
    const callId = '00000000-0000-4000-8000-000000000001';
    const response = await handler('long', () => Promise.resolve(Date.now() >= arrivesAt ? answer(callId, { messages: [message()] }) : answer(callId, { expertSession: session({ activity: 'drafting', draftParts: 1 }) })))(post(body({ _meta: { progressToken: 'p1' } })));
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const raw = await response.text();
    const events = raw.split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)) as { method?: string; params?: { message?: string; progressToken?: string }; result?: unknown });
    const progress = events.filter(event => event.method === 'notifications/progress');
    expect(progress.length).toBeGreaterThanOrEqual(2);
    expect(progress[0]!.params!.progressToken).toBe('p1');
    expect(progress[0]!.params!.message).toContain('activity: drafting');
    expect(JSON.stringify(progress)).not.toContain(SECRET);
    expect(events.at(-1)!.result).toBeDefined();
  });

  it('with the default mode, only wait_for_answer with a progressToken streams; other tools and calls without a token stay a single JSON response', async () => {
    const callId = '00000000-0000-4000-8000-000000000001';
    const reply = () => Promise.resolve(answer(callId, { messages: [message()] }));
    const make = () => createMcpFetchHandler({ api: () => ({ getAnswer: reply }) as unknown as AskHumanApi, authorize: () => true, allowedOrigins: [], financialTools: false, server: { waitTiming: { pollMs: 10, progressMs: 40 } } });
    expect((await make()(post(body({ _meta: { progressToken: 'p3' } })))).headers.get('content-type')).toContain('text/event-stream');
    expect((await make()(post(body({ _meta: { progressToken: 'p3' } }, 'get_answer')))).headers.get('content-type')).toContain('application/json');
    expect((await make()(post(body({})))).headers.get('content-type')).toContain('application/json');
  });

  it('a call without progressToken, and the loop mode, keep the single JSON response', async () => {
    const callId = '00000000-0000-4000-8000-000000000001';
    const reply = () => Promise.resolve(answer(callId, { messages: [message()] }));
    for (const response of [await handler('long', reply)(post(body({}))), await handler('loop', reply)(post(body({ _meta: { progressToken: 'p2' } })))]) {
      expect(response.headers.get('content-type')).toContain('application/json');
      expect((await response.json() as { result?: unknown }).result).toBeDefined();
    }
  });
});
