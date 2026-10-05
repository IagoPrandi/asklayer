import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ServiceUnavailableError } from '../domain/errors.js';
import type { ExpertMessenger } from './client.js';

/** Telegram has no sendMessage idempotency key. Never blindly replay a claimed send. */
export class TelegramNoticeService {
  constructor(
    private readonly pool: DatabasePool,
    private readonly messenger: ExpertMessenger,
  ) {}

  async enqueue(
    client: DatabaseClient,
    notice: {
      key: string;
      userId: string;
      content: string;
      escrowId?: string;
      updateId?: number;
      callId?: string;
      identityWindowId?: string;
      identityPaymentRequestId?: string;
    },
  ): Promise<void> {
    await client.query(
      `INSERT INTO telegram_notices
        (idempotency_key,telegram_user_id,content,escrow_id,telegram_update_id,call_id,identity_window_id,identity_payment_request_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
      [notice.key, notice.userId, notice.content, notice.escrowId ?? null, notice.updateId ?? null, notice.callId ?? null,
        notice.identityWindowId ?? null, notice.identityPaymentRequestId ?? null],
    );
  }

  async flush(limit = 20): Promise<void> {
    for (let i = 0; i < limit; i++) {
      const notice = await withTransaction(this.pool, async (client) => {
        const result = await client.query<{
          idempotency_key: string;
          telegram_user_id: string;
          content: string;
        }>(
          `UPDATE telegram_notices SET status = 'sending', claimed_at = now()
           WHERE idempotency_key = (
             SELECT idempotency_key FROM telegram_notices WHERE status = 'pending'
             ORDER BY created_at,idempotency_key LIMIT 1 FOR UPDATE SKIP LOCKED
           ) RETURNING idempotency_key,telegram_user_id,content`,
        );
        return result.rows[0];
      });
      if (!notice) return;
      try {
        await this.messenger.sendNotice(notice.telegram_user_id, notice.content);
      } catch {
        await this.pool.query(
          `UPDATE telegram_notices SET status = 'uncertain', last_error = 'TELEGRAM_NOTICE_UNCERTAIN'
           WHERE idempotency_key = $1`,
          [notice.idempotency_key],
        );
        throw new ServiceUnavailableError(
          'TELEGRAM_NOTICE_UNCERTAIN',
          'The operation was saved, but Telegram notice delivery is uncertain',
          502,
        );
      }
      await this.pool.query(
        "UPDATE telegram_notices SET status = 'sent', sent_at = now() WHERE idempotency_key = $1",
        [notice.idempotency_key],
      );
    }
  }
}
