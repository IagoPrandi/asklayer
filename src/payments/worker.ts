import type { PaymentTelemetry } from './telemetry.js';

/** Sequential ticks prevent overlapping batches. Database locks handle replicas. */
export class PaymentWorker {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = true;
  private nextIdentityTick = 0;
  constructor(
    private readonly service: { runBatch(): Promise<void> },
    private readonly telemetry: PaymentTelemetry,
    private readonly intervalMs = 1000,
    private readonly identityWindows?: { runBatch(): Promise<void> },
  ) {}
  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }
  async stop(): Promise<void> {
    this.stopped = true;
    clearTimeout(this.timer);
    await this.running;
  }
  private schedule(ms: number): void {
    this.timer = setTimeout(() => {
      this.running = this.runBatch()
        .catch(() => {
          this.telemetry({
            stage: 'worker_failed',
            code: 'PAYMENT_BATCH_FAILED',
          });
        })
        .finally(() => {
          if (!this.stopped) this.schedule(this.intervalMs);
        });
    }, ms);
    this.timer.unref();
  }
  private async runBatch(): Promise<void> {
    try { await this.service.runBatch(); }
    finally {
      if (this.identityWindows && Date.now() >= this.nextIdentityTick) {
        this.nextIdentityTick = Date.now() + 5000;
        await this.identityWindows.runBatch();
      }
    }
  }
}
