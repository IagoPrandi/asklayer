import type { WhatsAppInbox } from './inbox.js';
export class WhatsAppWorker {
    private timer: ReturnType<typeof setTimeout> | undefined;
    private running: Promise<void> | undefined;
    private stopped = true;
    constructor(private readonly inbox: WhatsAppInbox, private readonly onError: () => void) { }
    start(): void {
        if (!this.stopped)
            return;
        this.stopped = false;
        this.schedule();
    }
    async stop(): Promise<void> {
        this.stopped = true;
        clearTimeout(this.timer);
        await this.running;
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
            for (let i = 0; i < 50 && !this.stopped; i++)
                if (!await this.inbox.processOne())
                    break;
        }
        catch {
            this.onError();
        }
    }
}
