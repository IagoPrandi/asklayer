import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { EventEmitter } from 'node:events';
import { BaileysSession } from '../src/whatsapp/baileys/session.js';
import { IDLE_BACKOFF_MS, WhatsAppWorker } from '../src/whatsapp/worker.js';

/** Counts cycles through `reconcile`; `processed` and `dispatched` are the work the fakes still have to report. */
function setup(options: { connected?: boolean; failReconcile?: boolean } = {}) {
  const state = { cycles: 0, processed: 0, dispatched: 0, fail: options.failReconcile ?? false };
  const errors: Array<string | undefined> = [];
  const inbox = {
    reconcile: vi.fn(() => { state.cycles++; return state.fail ? Promise.reject(new Error('db down')) : Promise.resolve(); }),
    processOne: vi.fn(() => Promise.resolve(state.processed-- > 0)),
  } as unknown as WhatsAppInbox;
  const dispatcher = {
    outbox: { recoverInterrupted: () => Promise.resolve(), dispatchNext: vi.fn(() => Promise.resolve(state.dispatched-- > 0)) },
    connected: () => options.connected ?? true,
  } as unknown as ConstructorParameters<typeof WhatsAppWorker>[2];
  const worker = new WhatsAppWorker(inbox, code => errors.push(code), dispatcher);
  return { worker, state, errors };
}

describe('WhatsAppWorker idle backoff', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('the ladder is 0.5, 1, 2, 4, 8, 16 and 30 s', () => {
    expect([...IDLE_BACKOFF_MS]).toEqual([500, 1000, 2000, 4000, 8000, 16000, 30000]);
  });

  it('idle cycles back off 0.5,1,2,4,8,16 then hold at 30 s with exact times', async () => {
    const { worker, state } = setup();
    worker.start();
    // First cycle at 0.5 s; the waits after each idle cycle follow the ladder and stay at the 30 s ceiling.
    const waits = [500, 500, 1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000];
    let cycles = 0;
    for (const wait of waits) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(state.cycles).toBe(cycles);
      await vi.advanceTimersByTimeAsync(1);
      expect(state.cycles).toBe(++cycles);
    }
    await worker.stop();
  });

  it('a cycle with inbox work returns the wait to 500 ms', async () => {
    const { worker, state } = setup();
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000 + 2000); // four idle cycles, next wait 4 s
    expect(state.cycles).toBe(4);
    state.processed = 1;
    await vi.advanceTimersByTimeAsync(4000);
    expect(state.cycles).toBe(5);
    await vi.advanceTimersByTimeAsync(499);
    expect(state.cycles).toBe(5);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.cycles).toBe(6);
    await worker.stop();
  });

  it('a dispatched outbox message returns the wait to 500 ms', async () => {
    const { worker, state } = setup();
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000); // three idle cycles, next wait 2 s
    state.dispatched = 1;
    await vi.advanceTimersByTimeAsync(2000);
    expect(state.cycles).toBe(4);
    await vi.advanceTimersByTimeAsync(500);
    expect(state.cycles).toBe(5);
    await worker.stop();
  });

  it('wake() runs a cycle now and returns the wait to 500 ms', async () => {
    const { worker, state } = setup();
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000 + 2000 + 4000); // five idle cycles, next wait 8 s
    expect(state.cycles).toBe(5);
    worker.wake();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.cycles).toBe(6);
    await vi.advanceTimersByTimeAsync(499);
    expect(state.cycles).toBe(6);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.cycles).toBe(7);
    await worker.stop();
  });

  it('wake() during a running cycle repeats right after it with a 500 ms wait', async () => {
    const { worker, state } = setup();
    let release!: () => void;
    const inbox = (worker as unknown as { inbox: { reconcile: { mockImplementationOnce: (run: () => Promise<void>) => void } } }).inbox;
    inbox.reconcile.mockImplementationOnce(() => { state.cycles++; return new Promise<void>(resolve => { release = resolve; }); });
    worker.start();
    await vi.advanceTimersByTimeAsync(500);
    expect(state.cycles).toBe(1);
    worker.wake();
    release();
    await vi.advanceTimersByTimeAsync(0);
    expect(state.cycles).toBe(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(state.cycles).toBe(2);
    await worker.stop();
  });

  it('wake() on a stopped worker does nothing', async () => {
    const { worker, state } = setup();
    worker.wake();
    await vi.advanceTimersByTimeAsync(1000);
    expect(state.cycles).toBe(0);
    worker.start();
    await worker.stop();
    worker.wake();
    await vi.advanceTimersByTimeAsync(60000);
    expect(state.cycles).toBe(0);
  });

  it('stop() cancels the wait and healthy() stays true with idle cycles at the ceiling', async () => {
    const { worker, state } = setup();
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000 + 2000 + 4000 + 8000 + 16000 + 30000);
    const before = state.cycles;
    expect(before).toBe(8);
    // Several ceiling-length idle periods: the 300 s health window is still met.
    for (let i = 0; i < 12; i++) {
      await vi.advanceTimersByTimeAsync(30000);
      expect(worker.healthy(Date.now())).toBe(true);
    }
    expect(state.cycles).toBe(before + 12);
    await worker.stop();
    const stopped = state.cycles;
    await vi.advanceTimersByTimeAsync(120000);
    expect(state.cycles).toBe(stopped);
    expect(worker.healthy()).toBe(false);
  });

  it('a pending message is dispatched within the ceiling plus the cycle time', async () => {
    const { worker, state } = setup();
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000 + 2000 + 4000 + 8000 + 16000 + 30000);
    state.dispatched = 1; // arrives while the worker waits at the ceiling
    await vi.advanceTimersByTimeAsync(29999);
    expect(state.dispatched).toBe(1); // still waiting: the message is not lost, only delayed
    await vi.advanceTimersByTimeAsync(1);
    expect(state.dispatched).toBe(0); // consumed no later than the ceiling after it arrived
    await worker.stop();
  });

  it('a cycle that throws still reports the error and counts as idle, not as work', async () => {
    const { worker, state, errors } = setup({ failReconcile: true });
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000);
    expect(state.cycles).toBe(3);
    expect(errors).toHaveLength(3);
    expect(worker.healthy()).toBe(false);
    await vi.advanceTimersByTimeAsync(1999);
    expect(state.cycles).toBe(3);
    await vi.advanceTimersByTimeAsync(1);
    expect(state.cycles).toBe(4);
    await worker.stop();
  });

  it('without a connection a cycle with no inbox work is idle', async () => {
    const { worker, state } = setup({ connected: false });
    worker.start();
    await vi.advanceTimersByTimeAsync(500 + 500 + 1000);
    expect(state.cycles).toBe(3);
    await vi.advanceTimersByTimeAsync(1999);
    expect(state.cycles).toBe(3);
    await worker.stop();
  });

  it('the Baileys session signals activity on an opened connection and on socket events', async () => {
    const ev = new EventEmitter();
    const socket = { ev, user: { id: '5511999990000:1@s.whatsapp.net' }, sendMessage: vi.fn(), end: vi.fn() };
    const woken = vi.fn();
    const session = new BaileysSession(() => Promise.resolve({ socket: socket as never, saveCreds: () => Promise.resolve() }),
      undefined, undefined, false, woken);
    await session.start();
    expect(woken).not.toHaveBeenCalled();
    ev.emit('connection.update', { connection: 'open' });
    expect(woken).toHaveBeenCalledTimes(1);
    ev.emit('messages.upsert', { type: 'notify', messages: [] });
    expect(woken).toHaveBeenCalledTimes(2);
    ev.emit('messages.update', []);
    expect(woken).toHaveBeenCalledTimes(3);
  });
});
