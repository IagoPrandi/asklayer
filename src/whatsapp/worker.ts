import { performance } from 'node:perf_hooks';
import type { WhatsAppInbox } from './inbox.js';
import type { ChannelOutbox } from '../channels/outbox.js';

/** A cycle slower than this is reported (E27 M27.5, achados 6 e 13). */
export const SLOW_TICK_THRESHOLD_MS = 5_000;
export const SLOW_TICK_CODE = 'BAILEYS_WORKER_SLOW_TICK';
/** Fixed labels only: no message text, no identifiers. Every stage of the cycle, in execution order. */
export const WORKER_STAGES = ['before_processing', 'reconcile', 'recover_interrupted', 'inbox_processing',
    'after_processing', 'before_dispatch', 'dispatch'] as const;
export type WorkerStage = typeof WORKER_STAGES[number];
/** Wait after each idle cycle: it doubles up to the ceiling; work, a socket event or an opened connection returns it to the first step. */
export const IDLE_BACKOFF_MS = [500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000] as const;
export interface SlowTickReport { stage: WorkerStage; stageMs: number; tickMs: number }
export interface WorkerMeasurement { now?: () => number; onSlowTick?: (report: SlowTickReport) => void }

/** One diagnostic line: the code first (so it can be searched), then fixed fields with whole milliseconds. */
export function slowTickDiagnostic(report: SlowTickReport): string {
    return `${SLOW_TICK_CODE} stage=${report.stage} stageMs=${Math.round(report.stageMs)} tickMs=${Math.round(report.tickMs)}`;
}

export class WhatsAppWorker {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private running: Promise<void> | undefined;
    private stopped = true;
    private lastSuccess = 0;
    private failed = false;
    /** Index in IDLE_BACKOFF_MS of the wait before the next cycle. */
    private idleStep = 0;
    /** A wake() arrived while a cycle was running: repeat right after it, waiting 500 ms. */
    private wakePending = false;
    private cycleRunning = false;
    private readonly now: () => number;
    constructor(private readonly inbox: WhatsAppInbox, private readonly onError: (code?: string) => void,
        private readonly dispatcher?: { outbox: ChannelOutbox; connected: () => boolean; beforeDispatch?: () => Promise<void>; beforeProcessing?: () => Promise<void>; afterProcessing?: () => Promise<void> },
        private readonly measurement: WorkerMeasurement = {}) {
        this.now = measurement.now ?? (() => performance.now());
    }
    start(): void {
        if (!this.stopped)
            return;
        this.stopped = false;
        this.lastSuccess = 0;
        this.failed = false;
        this.idleStep = 0;
        this.wakePending = false;
        this.schedule(IDLE_BACKOFF_MS[0]);
    }
    /** Runs a cycle now (or right after the running one) and returns the wait to 500 ms. Does nothing while stopped. */
    wake(): void {
        if (this.stopped) return;
        this.idleStep = 0;
        if (this.cycleRunning) { this.wakePending = true; return; }
        clearTimeout(this.timer);
        this.schedule(0);
    }
    async stop(): Promise<void> {
        this.stopped = true;
        clearTimeout(this.timer);
        await this.running;
    }
    /** Includes inbox, timers and dispatch; a connected socket alone is insufficient. */
    healthy(now = Date.now()): boolean {
        return !this.stopped && !this.failed && this.lastSuccess > 0 && now - this.lastSuccess < 300_000;
    }
    private schedule(delay: number): void {
        this.timer = setTimeout(() => {
            this.cycleRunning = true;
            this.running = this.tick().then(worked => {
                this.cycleRunning = false;
                // A cycle that threw counts as idle, so a database outage does not hammer every 500 ms.
                if (worked || this.wakePending) this.idleStep = 0;
                const wait = IDLE_BACKOFF_MS[this.idleStep]!;
                if (!worked && !this.wakePending) this.idleStep = Math.min(this.idleStep + 1, IDLE_BACKOFF_MS.length - 1);
                this.wakePending = false;
                if (!this.stopped) this.schedule(wait);
            });
        }, delay);
        this.timer.unref();
    }
    /** Times one stage; the result and any failure pass through untouched. */
    private async stage<T>(timings: Map<WorkerStage, number>, name: WorkerStage, run: () => Promise<T>): Promise<T> {
        const started = this.now();
        try { return await run(); }
        finally { timings.set(name, (timings.get(name) ?? 0) + (this.now() - started)); }
    }
    private reportSlow(timings: Map<WorkerStage, number>, tickMs: number): void {
        if (!(tickMs > SLOW_TICK_THRESHOLD_MS) || !this.measurement.onSlowTick) return;
        let slowest: WorkerStage | undefined;
        for (const name of WORKER_STAGES) {
            const ms = timings.get(name);
            if (ms !== undefined && (slowest === undefined || ms > timings.get(slowest)!)) slowest = name;
        }
        if (slowest) this.measurement.onSlowTick({ stage: slowest, stageMs: timings.get(slowest)!, tickMs });
    }
    /** Resolves true when the cycle did work (an inbox event or an outbox message was handled). */
    private async tick(): Promise<boolean> {
        let worked = false;
        const timings = new Map<WorkerStage, number>();
        const started = this.now();
        try {
            const dispatcher = this.dispatcher;
            if (dispatcher?.beforeProcessing) await this.stage(timings, 'before_processing', () => dispatcher.beforeProcessing!());
            await this.stage(timings, 'reconcile', () => this.inbox.reconcile());
            if (dispatcher) await this.stage(timings, 'recover_interrupted', () => dispatcher.outbox.recoverInterrupted());
            await this.stage(timings, 'inbox_processing', async () => {
                for (let i = 0; i < 50 && !this.stopped; i++)
                    if (await this.inbox.processOne()) worked = true;
                    else break;
            });
            if (dispatcher?.afterProcessing) await this.stage(timings, 'after_processing', () => dispatcher.afterProcessing!());
            if (dispatcher?.connected() && !this.stopped) {
                if (dispatcher.beforeDispatch) await this.stage(timings, 'before_dispatch', () => dispatcher.beforeDispatch!());
                if (!this.stopped && await this.stage(timings, 'dispatch', () => dispatcher.outbox.dispatchNext())) worked = true;
            }
            this.lastSuccess = Date.now();
            this.failed = false;
        }
        catch (error) {
            this.failed = true;
            const code = error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message) ? error.message : undefined;
            this.onError(code);
        }
        this.reportSlow(timings, this.now() - started);
        return worked;
    }
}
