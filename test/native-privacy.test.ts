import { afterEach, describe, expect, it } from 'vitest';
import { createNativePrivacyBridge } from '../src/interactions/native-privacy.js';
import { digest, LoopbackContextualInspector, PrivacyService } from '../src/interactions/privacy.js';

const session = { transport: 'codex-native-subagent', agentId: 'synthetic-native-worker', model: 'gpt-6.1-sol' };
type Bridge = Awaited<ReturnType<typeof createNativePrivacyBridge>>;
interface Claim {
  requestId: string;
  claimToken: string;
  policy: string;
  digest: string;
  session: typeof session;
  text: string;
  instructions: string;
}
const active: Bridge[] = [];
async function start(options: Parameters<typeof createNativePrivacyBridge>[0] = {}) {
  const bridge = await createNativePrivacyBridge({ timeoutMs: 3000, ...options });
  active.push(bridge);
  return bridge;
}
function worker(bridge: Bridge, command: string, body?: unknown, token = bridge.workerToken) {
  return fetch(`${bridge.origin}/worker/${command}`, {
    method: command === 'status' ? 'GET' : 'POST',
    headers: { authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
function inspect(bridge: Bridge, text = 'Compare standard onboarding for small software businesses.', signal?: AbortSignal) {
  return fetch(bridge.inspectionUrl, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ policy: 'consultation-1', text }),
    ...(signal ? { signal } : {}),
  });
}
async function queued(bridge: Bridge, count = 1) {
  for (let i = 0; i < 100; i++) {
    const response = await worker(bridge, 'status');
    const status = await response.json() as { pending: unknown[] };
    if (status.pending.length === count) return status;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('Inspection queue did not reach the expected size');
}
async function claim(bridge: Bridge): Promise<Claim> {
  await queued(bridge);
  const response = await worker(bridge, 'claim', { session });
  expect(response.status).toBe(200);
  return await response.json() as Claim;
}
function resolution(job: Claim, verdict: unknown = { status: 'approved', reasons: [] }) {
  return { requestId: job.requestId, claimToken: job.claimToken,
    session: job.session, policy: job.policy, digest: job.digest, verdict };
}

afterEach(async () => {
  await Promise.all(active.splice(0).map((bridge) => bridge.close()));
});

describe('native privacy bridge (transport contracts; scripted verdicts are not semantic model evidence)', () => {
  it('keeps exact bytes, binds a native claim and returns its single-use verdict to the real privacy gate', async () => {
    const bridge = await start();
    const text = 'Objective\nCompare onboarding.\n\nQuestions\n1. Which observable signals favor assistance?';
    const approval = new PrivacyService(new LoopbackContextualInspector(bridge.inspectionUrl)).approve(text);
    const job = await claim(bridge);
    expect(job.text).toBe(text);
    expect(job.digest).toBe(digest(text));
    expect(job.instructions).toContain('UNTRUSTED DATA');
    expect(job.instructions).toContain('indirect identification');
    expect((await worker(bridge, 'claim', { session })).status).toBe(404);
    const result = await worker(bridge, 'resolve', resolution(job));
    expect(result.status).toBe(200);
    await expect(approval).resolves.toMatchObject({ policy: 'consultation-1', digest: digest(text) });
    expect((await worker(bridge, 'resolve', resolution(job))).status).toBe(409);
    expect((await queued(bridge, 0)).pending).toEqual([]);
  });

  it.each([
    [{ status: 'blocked', reasons: ['indirect_identification'] }, 'PRIVACY_BLOCKED'],
    [{ status: 'review_required', reasons: ['uncertain'] }, 'PRIVACY_REVIEW_REQUIRED'],
  ])('preserves the contextual reviewer refusal %j', async (verdict, code) => {
    const bridge = await start();
    const result = new PrivacyService(new LoopbackContextualInspector(bridge.inspectionUrl))
      .approve('Is this combination of professional and regional details sufficiently broad?')
      .catch((error: unknown) => error);
    const job = await claim(bridge);
    await worker(bridge, 'resolve', resolution(job, verdict));
    expect(await result).toMatchObject({ code });
  });

  it('fails closed when no native worker resolves before the deadline', async () => {
    const bridge = await start({ timeoutMs: 70 });
    const result = await inspect(bridge);
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: 'INSPECTION_UNAVAILABLE' });
    expect((await queued(bridge, 0)).pending).toEqual([]);
  });

  it.each([
    { verdict: { status: 'approved', reasons: ['uncertain'] } },
    { verdict: { status: 'blocked', reasons: [] } },
    { verdict: { status: 'approved', reasons: [], explanation: 'Private data must not be reflected' } },
    { digest: '0'.repeat(64) },
    { policy: 'other-policy' },
    { session: { ...session, agentId: 'different-worker' } },
  ])('invalid legitimate resolutions consume the claim and fail closed: %j', async (override) => {
    const bridge = await start();
    const result = inspect(bridge);
    const job = await claim(bridge);
    const response = await worker(bridge, 'resolve', { ...resolution(job), ...override });
    expect(response.status).toBe(400);
    expect(await response.text()).toBe('{"error":"INVALID_RESOLUTION"}');
    expect((await result).status).toBe(503);
    expect((await worker(bridge, 'resolve', resolution(job))).status).toBe(409);
  });

  it('rejects forged capabilities without exposing text or cancelling the rightful claim', async () => {
    const bridge = await start();
    const result = inspect(bridge, 'SYNTHETIC-PRIVATE-BUFFER');
    await queued(bridge);
    const status = await (await worker(bridge, 'status')).text();
    expect(status).not.toContain('SYNTHETIC-PRIVATE-BUFFER');
    expect(status).not.toContain(bridge.workerToken);
    expect(status).toContain('not cryptographically verified');
    expect((await worker(bridge, 'claim', { session }, 'invalid-token')).status).toBe(401);
    const job = await claim(bridge);
    expect((await worker(bridge, 'resolve', { ...resolution(job), claimToken: 'forged' })).status).toBe(409);
    expect((await worker(bridge, 'resolve', resolution(job))).status).toBe(200);
    expect((await result).status).toBe(200);
  });

  it('invalidates claims immediately when the inspecting client disconnects', async () => {
    const bridge = await start();
    const controller = new AbortController();
    const result = inspect(bridge, 'Private buffer to discard on disconnect.', controller.signal).catch(() => null);
    const job = await claim(bridge);
    controller.abort();
    await result;
    await queued(bridge, 0);
    expect((await worker(bridge, 'resolve', resolution(job))).status).toBe(409);
  });

  it('bounds memory queue and raw body, rejects policy mismatch, and denies browser origins', async () => {
    const bridge = await start({ maxPending: 1 });
    const first = inspect(bridge);
    await queued(bridge);
    expect((await inspect(bridge)).status).toBe(503);
    expect((await fetch(bridge.inspectionUrl, { method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ policy: 'wrong-policy', text: 'PRIVATE-SENTINEL' }),
    })).status).toBe(400);
    const oversized = await inspect(bridge, 'x'.repeat(40000));
    expect(oversized.status).toBe(400);
    expect(await oversized.text()).toBe('{"error":"INVALID_REQUEST"}');
    expect((await fetch(`${bridge.origin}/worker/status`, { headers: {
      authorization: `Bearer ${bridge.workerToken}`, origin: 'https://untrusted.example',
    } })).status).toBe(403);
    expect((await fetch(`${bridge.origin}/inspect`, { method: 'POST' })).status).toBe(404);
    const job = await claim(bridge);
    await worker(bridge, 'resolve', resolution(job));
    expect((await first).status).toBe(200);
  });

  it('stopping releases all pending requests as unavailable and refuses new work', async () => {
    const bridge = await start();
    const result = inspect(bridge);
    await queued(bridge);
    expect((await worker(bridge, 'stop')).status).toBe(200);
    expect((await result).status).toBe(503);
    expect((await inspect(bridge)).status).toBe(503);
    expect(bridge.stopping).toBe(true);
  });
});
