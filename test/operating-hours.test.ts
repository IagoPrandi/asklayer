import { afterEach, describe, expect, it, vi } from 'vitest';
import { assertDispatchFitsWindow, assertOperatingHours, assertWorkFitsWindow, isOperatingHours, runDailyRuntime } from '../src/runtime/operating-hours.js';

afterEach(() => vi.useRealTimers());
describe('Daily operating window in America/Sao_Paulo', () => {
  it.each([
    ['2026-11-12T11:59:59.999Z', false], ['2026-11-12T12:00:00Z', true],
    ['2026-11-12T23:59:59.999Z', true], ['2026-11-13T00:00:00Z', false],
    ['2026-11-13T03:00:00Z', false], ['2026-11-13T12:00:00Z', true],
    // The named timezone also handles historical daylight saving without assuming UTC-3.
    ['2018-12-01T10:59:59Z', false], ['2018-12-01T11:00:00Z', true],
  ])('evaluates %s as %s', (date, open) => expect(isOperatingHours(new Date(date))).toBe(open));

  it('reserves acceptance, response and shutdown time without changing response deadlines', () => {
    expect(() => assertWorkFitsWindow('invitation', new Date('2026-11-12T23:30:00Z'))).not.toThrow();
    expect(() => assertWorkFitsWindow('invitation', new Date('2026-11-12T23:30:00.001Z'))).toThrow(/20:30/);
    expect(() => assertWorkFitsWindow('question', new Date('2026-11-12T23:40:00Z'))).not.toThrow();
    expect(() => assertWorkFitsWindow('question', new Date('2026-11-12T23:40:00.001Z'))).toThrow(/20:40/);
    expect(() => assertOperatingHours(new Date('2026-11-13T00:00:00Z'))).toThrow(/09:00 to 21:00/);
  });
  it('refuses blind dispatch of unsent work from yesterday after an overnight restart', () => {
    const today = new Date('2026-11-13T12:00:00Z');
    expect(() => assertDispatchFitsWindow('question', new Date('2026-11-12T23:00:00Z'), today)).toThrow(/previous operating window/);
    expect(() => assertDispatchFitsWindow('question', undefined, today)).toThrow(/previous operating window/);
    expect(() => assertDispatchFitsWindow('question', new Date('2026-11-13T12:00:00Z'), today)).not.toThrow();
  });

  it('boots closed, starts at 09:00, releases the runtime at 21:00 and starts a new owner the next day', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-12T11:59:59Z'));
    const stop = vi.fn().mockResolvedValue(undefined);
    const start = vi.fn().mockResolvedValue({ stop, healthy: () => true });
    const onChange = vi.fn(); const controller = new AbortController();
    const task = runDailyRuntime({ start, onChange, signal: controller.signal });
    expect(start).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000); expect(start).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-11-13T00:00:00Z'));
    await vi.advanceTimersByTimeAsync(1000); expect(stop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60000); expect(start).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-11-13T12:00:00Z'));
    await vi.advanceTimersByTimeAsync(1000); expect(start).toHaveBeenCalledTimes(2);
    controller.abort(); await task;
    expect(stop).toHaveBeenCalledTimes(2); expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(vi.getTimerCount()).toBe(0);
  });
  it('does not start after an overnight shutdown or conceal startup failure', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-12T12:00:00Z'));
    const controller = new AbortController(); controller.abort();
    const start = vi.fn().mockRejectedValue(new Error('BAILEYS_SESSION_LOCK_UNAVAILABLE'));
    await runDailyRuntime({ start, signal: controller.signal, onChange: () => {} });
    expect(start).not.toHaveBeenCalled();
    await expect(runDailyRuntime({ start, signal: new AbortController().signal, onChange: () => {} }))
      .rejects.toThrow('BAILEYS_SESSION_LOCK_UNAVAILABLE');
    expect(start).toHaveBeenCalledTimes(1);
  });
  it('releases the failed owner before restarting within the operating window', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-12T12:00:00Z'));
    let failed = false;
    const stop = vi.fn().mockResolvedValue(undefined);
    const start = vi.fn().mockResolvedValueOnce({ stop, healthy: () => !failed, restartRequired: () => failed })
      .mockResolvedValue({ stop, healthy: () => true });
    const onChange = vi.fn();
    const controller = new AbortController();
    const task = runDailyRuntime({ start, onChange, signal: controller.signal });
    await vi.advanceTimersByTimeAsync(0);
    failed = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(undefined);
    expect(start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(start).toHaveBeenCalledTimes(2);
    controller.abort();
    await task;
  });
});
