import { randomUUID } from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAskHumanMcpServer, type McpServerOptions } from '../src/mcp/server.js';
import { createMcpFetchHandler } from '../src/mcp/fetch.js';
import { FREE_CONNECTION_INSTRUCTIONS, CONSULTATION_INSTRUCTIONS } from '../src/mcp/instructions.js';
import type { AskHumanApi } from '../src/mcp/api-client.js';

// PRD-27 §5.10 (D-E27-10): get_expert_invitation waits for the acceptance. Fake timers: no test sleeps in real time.
const investigationId = randomUUID();
const invitationId = randomUUID();
const callId = randomUUID();
const future = (seconds: number) => new Date(Date.now() + seconds * 1000).toISOString();
const invitation = (status: string, expiresAt = future(900), extra: Record<string, unknown> = {}) => ({
  invitationId, status, expiresAt, consultationReady: status === 'accepted', billing: 'free', interactionLanguage: 'en', ...extra });
const NO_TIMEOUT = { timeout: 100_000_000 };
const args = (extra: Record<string, unknown> = {}) => ({ investigationId, invitationId, ...extra });

async function connect(interaction: AskHumanApi['interaction'], options: McpServerOptions = {}) {
  const server = createAskHumanMcpServer({ interaction } as unknown as AskHumanApi, FREE_CONNECTION_INSTRUCTIONS, false, options);
  const client = new Client({ name: 'synthetic', version: '1' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport); await client.connect(clientTransport);
  return { client, server, close: async () => { await client.close(); await server.close(); } };
}
const textOf = (result: unknown) => ((result as { content: { text: string }[] }).content[0]!).text;
const structured = (result: unknown) => (result as { structuredContent: Record<string, unknown> }).structuredContent;

describe('M27.4.7 get_expert_invitation waits for the acceptance', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('criterion 3: the wait ends within one poll of the acceptance, which happens in the middle of the call', async () => {
    const changesAt = Date.now() + 7_000;
    const interaction = vi.fn().mockImplementation(() => Promise.resolve(Date.now() >= changesAt ? invitation('accepted', future(800), { callId }) : invitation('awaiting_expert_acceptance')));
    const { client, close } = await connect(interaction, { waitMode: 'loop' });
    try {
      const started = Date.now();
      let finishedAt = 0;
      const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 30 }) }, undefined, NO_TIMEOUT)
        .then(result => { finishedAt = Date.now(); return result; });
      await vi.advanceTimersByTimeAsync(40_000);
      const result = await pending;
      expect(finishedAt - started).toBeGreaterThanOrEqual(7_000);
      expect(finishedAt - started).toBeLessThanOrEqual(7_000 + 2_100);
      expect(structured(result)).toMatchObject({ invitationId, status: 'accepted', consultationReady: true, keepWaiting: false, callId });
      expect(structured(result)).not.toHaveProperty('timedOut');
      expect(textOf(result)).toContain('ask_expert');
      expect(textOf(result)).toContain('expertId');
      expect(textOf(result)).toContain('investigationId');
      // The tool received the identifiers, never the wait parameter.
      expect(interaction.mock.calls[0]![0]).toBe('get_expert_invitation');
      expect(interaction.mock.calls[0]![1]).toEqual({ investigationId, invitationId });
      expect(interaction.mock.calls[0]![2]).toBeInstanceOf(AbortSignal);
    } finally { await close(); }
  });

  it('criterion 3: a decline (reported as cancelled) and an expiry end the wait at once with keepWaiting false and what to do', async () => {
    for (const [status, phrase] of [['cancelled', 'declined by the specialist or cancelled'], ['expired', 'expired without acceptance'], ['invalidated', 'no longer valid']] as const) {
      const changesAt = Date.now() + 5_000;
      const { client, close } = await connect(() => Promise.resolve(Date.now() >= changesAt ? invitation(status) : invitation('awaiting_expert_acceptance')), { waitMode: 'loop' });
      try {
        const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 30 }) }, undefined, NO_TIMEOUT);
        await vi.advanceTimersByTimeAsync(10_000);
        const result = await pending;
        expect(structured(result)).toMatchObject({ status, keepWaiting: false });
        expect(structured(result)).not.toHaveProperty('secondsRemaining');
        expect(textOf(result)).toContain(phrase);
        expect(textOf(result)).toContain('Do not wait again');
      } finally { await close(); }
    }
  });

  it('criterion 3: without an acceptance, the result says keepWaiting, the expiry, the seconds left and to call again', async () => {
    const waiting = invitation('awaiting_expert_acceptance', future(600));
    const { client, close } = await connect(() => Promise.resolve(waiting), { waitMode: 'loop' });
    try {
      const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 20 }) }, undefined, NO_TIMEOUT);
      await vi.advanceTimersByTimeAsync(25_000);
      const result = await pending;
      const body = structured(result);
      expect(body).toMatchObject({ status: 'awaiting_expert_acceptance', keepWaiting: true, timedOut: true });
      expect(typeof body.expiresAt).toBe('string');
      expect(body.secondsRemaining).toBeGreaterThan(560);
      expect(body.secondsRemaining).toBeLessThanOrEqual(600);
      expect(textOf(result)).toContain('The specialist can still accept');
      expect(textOf(result).toLowerCase()).toContain('call get_expert_invitation again');
      expect(textOf(result)).toContain('do not hand the turn back to the user until the invitation is accepted, declined or expired');
    } finally { await close(); }
  });

  it('criterion 3: an invitation whose time ran out without a recorded expiry is keepWaiting false', async () => {
    const waiting = invitation('awaiting_expert_acceptance', future(3));
    const { client, close } = await connect(() => Promise.resolve(waiting), { waitMode: 'loop' });
    try {
      const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 10 }) }, undefined, NO_TIMEOUT);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(structured(await pending)).toMatchObject({ keepWaiting: false, secondsRemaining: 0 });
    } finally { await close(); }
  });

  it('criterion 3: loop mode without a progressToken is limited to 45 seconds and sends no progress', async () => {
    for (const [requested, expectedSeconds] of [[180, 45], [20, 20]] as const) {
      const { client, close } = await connect(() => Promise.resolve(invitation('awaiting_expert_acceptance')), { waitMode: 'long' });
      try {
        const started = Date.now();
        let finishedAt = 0;
        const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: requested }) }, undefined, NO_TIMEOUT)
          .then(result => { finishedAt = Date.now(); return result; });
        await vi.advanceTimersByTimeAsync(120_000);
        const result = await pending;
        expect(structured(result)).toMatchObject({ keepWaiting: true, timedOut: true });
        expect(Math.round((finishedAt - started) / 1000)).toBe(expectedSeconds);
      } finally { await close(); }
    }
  });

  it('criterion 3: long mode with a progressToken stays open up to 180 s and reports progress every 15 seconds', async () => {
    const { client, close } = await connect(() => Promise.resolve(invitation('awaiting_expert_acceptance', future(900))), { waitMode: 'long' });
    try {
      const updates: { progress: number; message?: string | undefined }[] = [];
      const started = Date.now();
      let finishedAt = 0;
      const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 180 }) }, undefined,
        { ...NO_TIMEOUT, onprogress: update => updates.push({ progress: update.progress, message: update.message }) })
        .then(result => { finishedAt = Date.now(); return result; });
      await vi.advanceTimersByTimeAsync(300_000);
      const result = await pending;
      expect(Math.round((finishedAt - started) / 1000)).toBe(180);
      expect(updates.length).toBeGreaterThanOrEqual(11);
      expect(updates.length).toBeLessThanOrEqual(12);
      const progress = updates.map(update => update.progress);
      expect(progress).toEqual([...progress].sort((a, b) => a - b));
      expect(progress[0]).toBeGreaterThanOrEqual(15);
      expect(progress[0]).toBeLessThanOrEqual(17);
      expect(progress[1]! - progress[0]!).toBeGreaterThanOrEqual(15);
      for (const update of updates) expect(update.message).toContain('Still waiting for the specialist to accept the invitation');
      expect(structured(result)).toMatchObject({ keepWaiting: true, timedOut: true });
    } finally { await close(); }
  });

  it('criterion 1: a timeoutSeconds above 180 is limited to 180 s without error in long mode', async () => {
    for (const requested of [180, 270, 600]) {
      const { client, close } = await connect(() => Promise.resolve(invitation('awaiting_expert_acceptance', future(900))), { waitMode: 'long' });
      try {
        let finishedAt = 0;
        const started = Date.now();
        const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: requested }) }, undefined, { ...NO_TIMEOUT, onprogress: () => undefined })
          .then(result => { finishedAt = Date.now(); return result; });
        await vi.advanceTimersByTimeAsync(400_000);
        const result = await pending;
        expect(result.isError).not.toBe(true);
        expect(structured(result)).toMatchObject({ keepWaiting: true, timedOut: true });
        expect(Math.round((finishedAt - started) / 1000)).toBe(180);
      } finally { await close(); }
    }
  });

  it('criterion 3: long mode ends within one poll when the acceptance arrives in the middle', async () => {
    const changesAt = Date.now() + 31_000;
    const { client, close } = await connect(() => Promise.resolve(Date.now() >= changesAt ? invitation('accepted', future(500), { callId }) : invitation('awaiting_expert_acceptance')), { waitMode: 'long' });
    try {
      const updates: number[] = [];
      const started = Date.now();
      let finishedAt = 0;
      const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 180 }) }, undefined,
        { ...NO_TIMEOUT, onprogress: update => updates.push(update.progress) }).then(result => { finishedAt = Date.now(); return result; });
      await vi.advanceTimersByTimeAsync(60_000);
      expect(structured(await pending)).toMatchObject({ status: 'accepted', keepWaiting: false });
      expect(finishedAt - started).toBeLessThanOrEqual(31_000 + 2_100);
      expect(updates).toHaveLength(2);
    } finally { await close(); }
  });

  it('criterion 3: cancelling by the client stops the wait, starts no read afterwards and leaves none in progress', async () => {
    let inFlight = 0, started = 0;
    const interaction = vi.fn().mockImplementation((_op: string, _input: unknown, signal?: AbortSignal) => new Promise((resolve, reject) => {
      inFlight += 1; started += 1;
      const onAbort = () => { clearTimeout(timer); inFlight -= 1; reject(new Error('aborted')); };
      const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); inFlight -= 1; resolve(invitation('awaiting_expert_acceptance')); }, 500);
      signal?.addEventListener('abort', onAbort, { once: true });
    }));
    const { client, close } = await connect(interaction, { waitMode: 'long' });
    try {
      const controller = new AbortController();
      const pending = client.callTool({ name: 'get_expert_invitation', arguments: args({ timeoutSeconds: 180 }) }, undefined, { ...NO_TIMEOUT, signal: controller.signal }).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(started).toBeGreaterThan(5);
      const readsBefore = started;
      controller.abort();
      await vi.advanceTimersByTimeAsync(10);
      expect(await pending).toBeInstanceOf(Error);
      expect(inFlight).toBe(0);
      await vi.advanceTimersByTimeAsync(120_000);
      expect(started - readsBefore).toBeLessThanOrEqual(1);
      expect(inFlight).toBe(0);
    } finally { await close(); }
  });

  it('criterion 3: without timeoutSeconds the call is the old immediate read, with no new field', async () => {
    const interaction = vi.fn().mockResolvedValue(invitation('awaiting_expert_acceptance'));
    const { client, close } = await connect(interaction);
    try {
      const result = await client.callTool({ name: 'get_expert_invitation', arguments: args() });
      expect(result.isError).not.toBe(true);
      expect(interaction).toHaveBeenCalledTimes(1);
      expect(interaction).toHaveBeenCalledWith('get_expert_invitation', { investigationId, invitationId });
      const body = structured(result);
      expect(body).toEqual(invitation('awaiting_expert_acceptance', body.expiresAt as string));
      for (const field of ['keepWaiting', 'secondsRemaining', 'timedOut']) expect(body).not.toHaveProperty(field);
    } finally { await close(); }
  });

  it('criterion 3: timeoutSeconds is optional in the schema and limited to 180', async () => {
    const { client, close } = await connect(vi.fn());
    try {
      const tool = (await client.listTools()).tools.find(({ name }) => name === 'get_expert_invitation')!;
      expect(tool.inputSchema.required).toEqual(expect.arrayContaining(['investigationId', 'invitationId']));
      expect(tool.inputSchema.required).not.toContain('timeoutSeconds');
      expect((tool.inputSchema.properties as Record<string, { maximum?: number }>).timeoutSeconds!.maximum).toBe(180);
    } finally { await close(); }
  });
});

describe('M27.4.7 descriptions and instructions of the invitation', () => {
  it('criterion 8: tools/list tells to wait for the acceptance with timeoutSeconds, then ask, without asking the user to check', async () => {
    const { client, close } = await connect(vi.fn());
    try {
      const tools = (await client.listTools()).tools;
      const invite = tools.find(({ name }) => name === 'invite_expert')!.description!;
      for (const phrase of ['get_expert_invitation and timeoutSeconds', 'ask_expert', 'do not ask the user to check']) expect(invite).toContain(phrase);
      const get = tools.find(({ name }) => name === 'get_expert_invitation')!.description!;
      for (const phrase of ['timeoutSeconds', 'keepWaiting true', 'do not hand the turn back to the user', 'declines', 'ask_expert', 'never ask the user to check']) expect(get).toContain(phrase);
    } finally { await close(); }
  });

  it('criterion 8: the instructions of both connections say to wait for the acceptance with timeoutSeconds', () => {
    for (const instructions of [FREE_CONNECTION_INSTRUCTIONS, CONSULTATION_INSTRUCTIONS]) {
      expect(instructions).toContain('get_expert_invitation and timeoutSeconds');
      expect(instructions).toContain('keepWaiting true');
      expect(instructions).toMatch(/never ask(ing)? the user to check/);
    }
    expect(FREE_CONNECTION_INSTRUCTIONS).not.toContain('Poll get_expert_invitation');
  });
});

describe('M27.4.6 descriptions and instructions of the feedback order', () => {
  it('criterion 4: tools/list tells to record the feedback of each answer (with specialistComment) and then call stop_responses', async () => {
    const { client, close } = await connect(vi.fn());
    try {
      const tools = (await client.listTools()).tools;
      const describe = (name: string) => tools.find(tool => tool.name === name)!.description!;
      for (const phrase of ['record_answer_feedback', 'specialistComment', 'FEEDBACK_PENDING', 'lists the pending answers', 'call stop_responses again']) expect(describe('stop_responses')).toContain(phrase);
      for (const phrase of ['Always include specialistComment', 'before stop_responses', 'FEEDBACK_PENDING']) expect(describe('record_answer_feedback')).toContain(phrase);
      expect(describe('update_investigation')).toContain('record agent feedback for every released answer');
      expect(describe('update_investigation')).toContain('and then stop collection');
      expect(describe('update_investigation')).not.toContain('stop collection and record agent feedback');
    } finally { await close(); }
  });

  it('criterion 4: the instructions of the free connection give the new order and drop the old one, and keep cancelling invitations before completing', () => {
    expect(FREE_CONNECTION_INSTRUCTIONS).toContain('Record the feedback of every released answer first and only then call stop_responses');
    expect(FREE_CONNECTION_INSTRUCTIONS).toContain('stop_responses is refused with FEEDBACK_PENDING');
    expect(FREE_CONNECTION_INSTRUCTIONS).toContain('Always provide a separate specialistComment');
    expect(FREE_CONNECTION_INSTRUCTIONS).toContain('stays pending');
    expect(FREE_CONNECTION_INSTRUCTIONS).toContain('cancel outstanding invitations before completing an investigation');
    expect(FREE_CONNECTION_INSTRUCTIONS).not.toContain('Feedback does not delay answer delivery or session closure');
    expect(FREE_CONNECTION_INSTRUCTIONS).not.toMatch(/stop collection and record agent feedback/i);
  });

  it('criterion 4: the paid connection keeps its own text, with no new refusal', async () => {
    expect(CONSULTATION_INSTRUCTIONS).not.toContain('FEEDBACK_PENDING');
    const server = createAskHumanMcpServer({} as unknown as AskHumanApi, CONSULTATION_INSTRUCTIONS, true);
    const client = new Client({ name: 'synthetic', version: '1' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport); await client.connect(clientTransport);
    try {
      const tools = (await client.listTools()).tools;
      expect(tools.find(tool => tool.name === 'stop_responses')!.description).not.toContain('FEEDBACK_PENDING');
      expect(tools.find(tool => tool.name === 'record_answer_feedback')!.description).not.toContain('before stop_responses');
    } finally { await client.close(); await server.close(); }
  });
});

describe('M27.4.7 progress over the HTTP transport', () => {
  const post = (extra: Record<string, unknown>, name = 'get_expert_invitation', callArgs: Record<string, unknown> = args({ timeoutSeconds: 5 })) => new Request('https://example.test/mcp', {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: callArgs, ...extra } }) });
  const make = (reply: () => Promise<unknown>) => createMcpFetchHandler({ api: () => ({ interaction: reply }) as unknown as AskHumanApi,
    authorize: () => true, allowedOrigins: [], financialTools: false, server: { waitMode: 'long', waitTiming: { pollMs: 10, progressMs: 40 } } });

  it('criterion 3: get_expert_invitation with a progressToken and timeoutSeconds streams the progress and then the result', async () => {
    const changesAt = Date.now() + 150;
    const response = await make(() => Promise.resolve(Date.now() >= changesAt ? invitation('accepted') : invitation('awaiting_expert_acceptance')))(post({ _meta: { progressToken: 'i1' } }));
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events = (await response.text()).split('\n').filter(line => line.startsWith('data: ')).map(line => JSON.parse(line.slice(6)) as { method?: string; params?: { progressToken?: string; message?: string }; result?: unknown });
    const progress = events.filter(event => event.method === 'notifications/progress');
    expect(progress.length).toBeGreaterThanOrEqual(2);
    expect(progress[0]!.params!.progressToken).toBe('i1');
    expect(progress[0]!.params!.message).toContain('accept the invitation');
    expect(events.at(-1)!.result).toBeDefined();
  });

  it('criterion 3: without timeoutSeconds, or without a progressToken, the call stays a single JSON response', async () => {
    const reply = () => Promise.resolve(invitation('accepted'));
    expect((await make(reply)(post({ _meta: { progressToken: 'i2' } }, 'get_expert_invitation', args()))).headers.get('content-type')).toContain('application/json');
    expect((await make(reply)(post({}))).headers.get('content-type')).toContain('application/json');
  });
});
