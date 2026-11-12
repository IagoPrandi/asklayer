import type { WhatsAppInbox } from './inbox.js';
import type { ChannelOutbox } from '../channels/outbox.js';
export class WhatsAppWorker {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private running: Promise<void> | undefined;
    private stopped = true;
    private lastSuccess = 0;
    private failed = false;
    constructor(private readonly inbox: WhatsAppInbox, private readonly onError: (code?: string) => void,
        private readonly dispatcher?: { outbox: ChannelOutbox; connected: () => boolean; beforeDispatch?: () => Promise<void>; beforeProcessing?: () => Promise<void>; afterProcessing?: () => Promise<void> }) { }
    start(): void {
        if (!this.stopped)
            return;
        this.stopped = false;
        this.lastSuccess = 0;
        this.failed = false;
        this.schedule();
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
    private schedule(): void {
        this.timer = setTimeout(() => {
            this.running = this.tick().finally(() => { if (!this.stopped)
                this.schedule(); });
        }, 500);
        this.timer.unref();
    }
    private async tick(): Promise<void> {
        try {
            await this.dispatcher?.beforeProcessing?.();
            await this.inbox.reconcile();
            if (this.dispatcher) await this.dispatcher.outbox.recoverInterrupted();
            for (let i = 0; i < 50 && !this.stopped; i++)
                if (!await this.inbox.processOne())
                    break;
            await this.dispatcher?.afterProcessing?.();
            if (this.dispatcher?.connected() && !this.stopped) {
                await this.dispatcher.beforeDispatch?.();
                if (!this.stopped) await this.dispatcher.outbox.dispatchNext();
            }
            this.lastSuccess = Date.now();
            this.failed = false;
        }
        catch (error) {
            this.failed = true;
            const code = error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message) ? error.message : undefined;
            this.onError(code);
        }
    }
}
