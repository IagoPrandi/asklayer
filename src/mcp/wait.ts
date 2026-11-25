import type { CallAnswerResult } from './api-client.js';

/**
 * PRD-27 §5.5 (D-E27-5). `long` keeps one call open for up to 180 s and reports progress every 15 s; `loop` is the
 * fallback: calls of at most 45 s that tell the agent to call again. The responsible chose `long` as the default
 * (24/11/2026); the production rehearsal of M27.6 measures it per client and may return the default to `loop` by
 * changing only this constant. A call without `progressToken` always uses `loop`. M27.7 (D-E27-12): the claude.ai connector
 * cuts a call between 225 s and 240 s (270 s failed 3 of 3; 90 s and 180 s passed), so the long mode is capped at 180 s and
 * the agent repeats the call until the answer, the end of the consultation or the deadline. A larger `timeoutSeconds` is
 * limited to the cap, without error.
 */
export type WaitMode = 'long' | 'loop';
export const DEFAULT_WAIT_MODE: WaitMode = 'long';
export const WAIT_LIMITS = {
  loop: { defaultSeconds: 40, maxSeconds: 45 },
  long: { defaultSeconds: 180, maxSeconds: 180 },
} as const;
/** M27.7: what the agent does when a wait call ends with an error instead of a result; shared by the instructions and the descriptions. */
export const WAIT_REPEAT_RULES = 'The wait ends only with an answer, the end of the consultation or the deadline. If a wait call ends with a connection or timeout error (for example "no response or progress", "timeout" or a closed connection), call wait_for_answer again at once, without handing the turn back to the user, until there is an answer, the consultation ends or the deadline passes. If after such an error the consultation is answered but the call did not bring the message (reading the wait consumes it), read get_investigation_history to recover it before waiting again.';
export const WAIT_POLL_MS = 2_000;
export const WAIT_PROGRESS_MS = 15_000;

export interface WaitTiming {
  pollMs: number;
  progressMs: number;
  now: () => number;
}
export const DEFAULT_WAIT_TIMING: WaitTiming = { pollMs: WAIT_POLL_MS, progressMs: WAIT_PROGRESS_MS, now: () => Date.now() };

export type WaitOutcome =
  | { kind: 'answer'; answer: CallAnswerResult }
  | { kind: 'timeout'; last: CallAnswerResult | undefined }
  | { kind: 'cancelled' };

export type PollOutcome<T> =
  | { kind: 'done'; value: T }
  | { kind: 'timeout'; last: T | undefined }
  | { kind: 'cancelled' };

export interface PollRequest<T> {
  /** Reads the state; must honour the signal. The loop never starts a read once the signal is aborted. */
  read: (signal: AbortSignal) => Promise<T>;
  /** The state no longer changes in a way the caller waits for: the wait ends at once. */
  isOver: (value: T) => boolean;
  /** Client cancellation. */
  signal: AbortSignal;
  timeoutMs: number;
  timing: WaitTiming;
  /** Called every `progressMs` while waiting, only in long mode. */
  progress?: (update: { elapsedSeconds: number; last: T | undefined }) => Promise<void>;
}

export type WaitRequest = Omit<PollRequest<CallAnswerResult>, 'isOver'>;

/** The consultation is over for the agent: an answer arrived, the call closed or the specialist session ended. */
export function waitIsOver(answer: CallAnswerResult): boolean {
  return answer.messages.length > 0 || answer.status === 'closed' || answer.expertSession?.state === 'ended';
}

/** Which mode a call uses and for how long: the long mode needs a progress token to keep the client connection alive. */
export function waitPlan(mode: WaitMode, progressToken: unknown, timeoutSeconds: number | undefined): { longMode: boolean; seconds: number } {
  const longMode = mode === 'long' && progressToken !== undefined;
  const bounds = longMode ? WAIT_LIMITS.long : WAIT_LIMITS.loop;
  return { longMode, seconds: Math.min(timeoutSeconds ?? bounds.defaultSeconds, bounds.maxSeconds) };
}

/**
 * Waits for the answer. A draft the specialist has not sent (`activity: drafting`) never ends the wait. A message that
 * arrives ends it at the next read (every `pollMs`). Cancelling or running out of time interrupts the sleep and the
 * read at once, and no new read starts afterwards.
 */
export async function waitForAnswer(request: WaitRequest): Promise<WaitOutcome> {
  const outcome = await pollUntil({ ...request, isOver: waitIsOver });
  return outcome.kind === 'done' ? { kind: 'answer', answer: outcome.value } : outcome;
}

/** The loop of `waitForAnswer` for any state (the answer of a call, the acceptance of an invitation). */
export async function pollUntil<T>({ read, isOver, signal, timeoutMs, timing, progress }: PollRequest<T>): Promise<PollOutcome<T>> {
  const started = timing.now();
  const deadline = started + timeoutMs;
  let nextProgress = started + timing.progressMs;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), timeoutMs);
  const onCancel = () => stop.abort();
  signal.addEventListener('abort', onCancel, { once: true });
  if (signal.aborted) stop.abort();
  let last: T | undefined;
  try {
    while (!stop.signal.aborted) {
      const value = await interruptible(stop.signal, read(stop.signal));
      if (value === undefined) break;
      last = value;
      if (isOver(value)) return { kind: 'done', value };
      const remaining = deadline - timing.now();
      if (remaining <= 0) break;
      if (progress && timing.now() >= nextProgress) {
        nextProgress += timing.progressMs;
        await progress({ elapsedSeconds: Math.round((timing.now() - started) / 1000), last });
      }
      await sleep(stop.signal, Math.max(0, Math.min(timing.pollMs, remaining, progress ? nextProgress - timing.now() : Infinity)));
    }
    return signal.aborted ? { kind: 'cancelled' } : { kind: 'timeout', last };
  } catch (error) {
    // The read was cut short by the client leaving or by the time limit: that is the outcome, not a failure.
    if (stop.signal.aborted) return signal.aborted ? { kind: 'cancelled' } : { kind: 'timeout', last };
    throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', onCancel);
  }
}

/** Resolves undefined as soon as the signal aborts; a late result of the read is discarded. */
function interruptible<T>(signal: AbortSignal, work: Promise<T>): Promise<T | undefined> {
  return new Promise<T | undefined>((resolve, reject) => {
    const done = () => resolve(undefined);
    if (signal.aborted) { done(); work.catch(() => undefined); return; }
    signal.addEventListener('abort', done, { once: true });
    work.then(resolve, reject).finally(() => signal.removeEventListener('abort', done));
  });
}

function sleep(signal: AbortSignal, ms: number): Promise<void> {
  return new Promise<void>(resolve => {
    if (signal.aborted) { resolve(); return; }
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done, { once: true });
  });
}
