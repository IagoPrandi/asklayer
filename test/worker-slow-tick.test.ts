import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { SLOW_TICK_THRESHOLD_MS, WhatsAppWorker, slowTickDiagnostic, type SlowTickReport } from '../src/whatsapp/worker.js';

// Sentinels that must never reach any diagnostic output: message text, JID, call id, user id, event key.
const SENTINELS = ['SENTINEL-MESSAGE-TEXT', '5511999990000@s.whatsapp.net', 'SENTINEL-CALL-ID', 'SENTINEL-USER-ID', 'SENTINEL-EVENT-KEY'];

/** Fake monotonic clock: each stage "takes" the time the test says it takes. */
function setup(durations: Partial<Record<string, number>> = {}, options: { failIn?: string; failWith?: Error; extraProcessed?: number } = {}) {
  let clock = 0;
  const order: string[] = [];
  const step = (name: string) => () => {
    order.push(name);
    clock += durations[name] ?? 10;
    return options.failIn === name ? Promise.reject(options.failWith ?? new Error('failed')) : Promise.resolve();
  };
  let pending = options.extraProcessed ?? 0;
  const inbox = {
    reconcile: step('reconcile'),
    processOne: vi.fn(() => {
      order.push('processOne');
      clock += (durations.processOne ?? 10);
      if (options.failIn === 'processOne') return Promise.reject(options.failWith ?? new Error('failed'));
      return Promise.resolve(pending-- > 0);
    }),
  } as unknown as WhatsAppInbox;
  const dispatcher = {
    outbox: { recoverInterrupted: step('recover_interrupted'), dispatchNext: step('dispatch') },
    connected: () => true,
    beforeProcessing: step('before_processing'),
    afterProcessing: step('after_processing'),
    beforeDispatch: step('before_dispatch'),
  } as unknown as ConstructorParameters<typeof WhatsAppWorker>[2];
  const slow: SlowTickReport[] = [];
  const lines: string[] = [];
  const errors: Array<string | undefined> = [];
  const worker = new WhatsAppWorker(inbox, code => errors.push(code), dispatcher,
    { now: () => clock, onSlowTick: report => { slow.push(report); lines.push(slowTickDiagnostic(report)); } });
  const plain = new WhatsAppWorker(inbox, code => errors.push(code), dispatcher);
  return { worker, plain, slow, lines, errors, order, processOne: (inbox as unknown as { processOne: ReturnType<typeof vi.fn> }).processOne };
}
async function runOneTick(worker: WhatsAppWorker) {
  worker.start();
  await vi.advanceTimersByTimeAsync(500);
  await worker.stop();
}

describe('Worker slow-cycle measurement (E27 M27.5)', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('criterion 1: a cycle above 5 seconds emits the code with the slow stage and its duration, without content or identifiers', async () => {
    const { worker, slow, lines, errors } = setup({ before_processing: 6200 });
    await runOneTick(worker);
    expect(SLOW_TICK_THRESHOLD_MS).toBe(5000);
    expect(slow).toHaveLength(1);
    expect(slow[0]).toMatchObject({ stage: 'before_processing', stageMs: 6200 });
    expect(lines).toEqual(['BAILEYS_WORKER_SLOW_TICK stage=before_processing stageMs=6200 tickMs=6260']);
    expect(lines[0]).toMatch(/^BAILEYS_WORKER_SLOW_TICK stage=[a-z_]+ stageMs=\d+ tickMs=\d+$/);
    expect(errors).toEqual([]);
  });

  it('no content or identifier reaches the diagnostic, even when a stage fails with a message that carries them', async () => {
    const failure = new Error(`${SENTINELS.join(' | ')}`);
    const { worker, lines, errors } = setup({ inbox_processing: 0, processOne: 7000 }, { failIn: 'processOne', failWith: failure });
    await runOneTick(worker);
    expect(lines).toHaveLength(1);
    const everything = JSON.stringify({ lines, errors });
    for (const sentinel of SENTINELS) expect(everything).not.toContain(sentinel);
    expect(errors).toEqual([undefined]);
  });

  it('a cycle at or below 5 seconds emits nothing', async () => {
    const exactly = setup({ before_processing: 5000 - 60 });
    await runOneTick(exactly.worker);
    expect(exactly.slow).toEqual([]);
    const fast = setup();
    await runOneTick(fast.worker);
    expect(fast.slow).toEqual([]);
    const justAbove = setup({ dispatch: 5000 - 60 + 1 });
    await runOneTick(justAbove.worker);
    expect(justAbove.slow).toHaveLength(1);
  });

  it('with several slow stages the report names the slowest one (one report per cycle)', async () => {
    const { worker, slow } = setup({ reconcile: 4000, after_processing: 9000, dispatch: 6000 });
    await runOneTick(worker);
    expect(slow).toHaveLength(1);
    expect(slow[0]).toMatchObject({ stage: 'after_processing', stageMs: 9000 });
    expect(slow[0]!.tickMs).toBeGreaterThanOrEqual(19000);
  });

  it('inbox processing is timed as one stage across every event handled in the cycle', async () => {
    const { worker, slow, processOne } = setup({ processOne: 2000 }, { extraProcessed: 2 });
    await runOneTick(worker);
    expect(processOne).toHaveBeenCalledTimes(3);
    expect(slow[0]).toMatchObject({ stage: 'inbox_processing', stageMs: 6000 });
  });

  it('a failure inside a stage keeps the same error code and the slow cycle is still reported', async () => {
    const known = setup({ dispatch: 8000 }, { failIn: 'dispatch', failWith: new Error('BAILEYS_SEND_TIMEOUT') });
    await runOneTick(known.worker);
    expect(known.errors).toEqual(['BAILEYS_SEND_TIMEOUT']);
    expect(known.slow[0]).toMatchObject({ stage: 'dispatch', stageMs: 8000 });
    const unknown = setup({ reconcile: 6000 }, { failIn: 'reconcile', failWith: new Error('connection string with a secret') });
    await runOneTick(unknown.worker);
    expect(unknown.errors).toEqual([undefined]);
    expect(unknown.slow[0]).toMatchObject({ stage: 'reconcile' });
    expect(JSON.stringify(unknown.lines)).not.toContain('secret');
  });

  it('a failure stops the cycle at the same point with and without the measurement, and it is not swallowed', async () => {
    const withMeasure = setup({}, { failIn: 'recover_interrupted', failWith: new Error('BAILEYS_X') });
    await runOneTick(withMeasure.worker);
    const without = setup({}, { failIn: 'recover_interrupted', failWith: new Error('BAILEYS_X') });
    await runOneTick(without.plain);
    expect(withMeasure.order).toEqual(without.order);
    expect(withMeasure.order).not.toContain('processOne');
    expect(withMeasure.errors).toEqual(['BAILEYS_X']);
    expect(without.errors).toEqual(['BAILEYS_X']);
    expect(withMeasure.worker.healthy()).toBe(false);
  });

  it('criterion 3: the cycle runs the same stages in the same order with and without the measurement', async () => {
    const measured = setup({ before_processing: 9000 }, { extraProcessed: 1 });
    await runOneTick(measured.worker);
    const plain = setup({ before_processing: 9000 }, { extraProcessed: 1 });
    await runOneTick(plain.plain);
    expect(measured.order).toEqual(['before_processing', 'reconcile', 'recover_interrupted', 'processOne', 'processOne', 'after_processing', 'before_dispatch', 'dispatch']);
    expect(measured.order).toEqual(plain.order);
    expect(measured.errors).toEqual(plain.errors);
    expect(measured.slow).toHaveLength(1);
  });

  it('criterion 3: readiness and the schedule are unchanged, and a worker without a report callback stays silent', async () => {
    const { plain, order } = setup({ dispatch: 9000 });
    plain.start();
    expect(plain.healthy()).toBe(false);
    await vi.advanceTimersByTimeAsync(500);
    expect(plain.healthy()).toBe(true);
    await vi.advanceTimersByTimeAsync(500);
    expect(order.filter(step => step === 'reconcile')).toHaveLength(2);
    await plain.stop();
    expect(plain.healthy()).toBe(false);
  });

  it('the diagnostic line is the code first, then whole milliseconds', () => {
    expect(slowTickDiagnostic({ stage: 'dispatch', stageMs: 41234.6, tickMs: 41300.2 }))
      .toBe('BAILEYS_WORKER_SLOW_TICK stage=dispatch stageMs=41235 tickMs=41300');
  });
});
