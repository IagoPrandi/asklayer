import type { PaymentService } from './service.js';
import type { PaymentTelemetry } from './telemetry.js';

/** Sequential ticks prevent overlapping batches. Database locks handle replicas. */
export class PaymentWorker {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  private stopped = true;
  constructor(
    private readonly service: PaymentService,
    private readonly telemetry: PaymentTelemetry,
    private readonly intervalMs = 1000,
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
      this.running = this.service
        .runBatch()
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
}
