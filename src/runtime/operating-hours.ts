import { ServiceUnavailableError } from '../domain/errors.js';

export const OPERATING_TIME_ZONE = 'America/Sao_Paulo';
export const OPERATING_HOURS_MESSAGE = 'AskHuman is available daily from 09:00 to 21:00 (America/Sao_Paulo).';
const localTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: OPERATING_TIME_ZONE, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const localDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: OPERATING_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
});
function secondsOfDay(now: Date) {
  const parts = localTime.formatToParts(now);
  const part = (name: Intl.DateTimeFormatPartTypes) => Number(parts.find(p => p.type === name)!.value);
  return part('hour') * 3600 + part('minute') * 60 + part('second') + now.getUTCMilliseconds() / 1000;
}
export function isOperatingHours(now = new Date()): boolean {
  const seconds = secondsOfDay(now);
  return seconds >= 9 * 3600 && seconds < 21 * 3600;
}
export function assertOperatingHours(now = new Date()): void {
  if (!isOperatingHours(now)) throw new ServiceUnavailableError('OUTSIDE_OPERATING_HOURS', OPERATING_HOURS_MESSAGE);
}
/** Reserve invitation acceptance + the existing 15-minute response window + shutdown margin. */
export function assertWorkFitsWindow(kind: 'invitation' | 'question', now = new Date()): void {
  assertOperatingHours(now);
  const requiredSeconds = (kind === 'invitation' ? 30 : 20) * 60;
  if (21 * 3600 - secondsOfDay(now) < requiredSeconds)
    throw new ServiceUnavailableError('OPERATING_WINDOW_CLOSING',
      `New ${kind === 'invitation' ? 'invitations close at 20:30' : 'questions and follow-ups close at 20:40'} (America/Sao_Paulo). Please return at 09:00.`);
}
export function assertDispatchFitsWindow(kind: 'invitation' | 'question', createdAt: Date | undefined, now = new Date()) {
  assertWorkFitsWindow(kind, now);
  if (!createdAt || localDate.format(createdAt) !== localDate.format(now))
    throw new ServiceUnavailableError('OPERATING_WINDOW_EXPIRED', 'This unsent request belongs to a previous operating window. Reconcile it before starting new work.');
}

export interface DailyRuntime { stop(): Promise<void>; healthy(): boolean; restartRequired?(): boolean }
/** The supervisor stays alive overnight without a database pool or channel socket. */
export async function runDailyRuntime(options: {
  start: () => Promise<DailyRuntime>;
  signal: AbortSignal;
  onChange: (runtime: DailyRuntime | undefined) => void;
  now?: () => Date;
}) {
  const now = options.now ?? (() => new Date());
  let runtime: DailyRuntime | undefined;
  try {
    while (!options.signal.aborted) {
      if (runtime?.restartRequired?.()) {
        const failed = runtime; runtime = undefined; options.onChange(undefined);
        await failed.stop();
      } else if (isOperatingHours(now())) {
        if (!runtime) { runtime = await options.start(); options.onChange(runtime); }
      } else if (runtime) {
        const active = runtime; runtime = undefined; options.onChange(undefined);
        await active.stop();
      }
      if (options.signal.aborted) break;
      await new Promise<void>(resolve => {
        const done = () => { clearTimeout(timer); options.signal.removeEventListener('abort', done); resolve(); };
        const timer = setTimeout(done, 1000);
        options.signal.addEventListener('abort', done, { once: true });
      });
    }
  } finally {
    options.onChange(undefined);
    await runtime?.stop();
  }
}
