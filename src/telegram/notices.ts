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
        await client.query(`UPDATE telegram_notices n SET status='cancelled'
          WHERE n.status='pending' AND (
            n.idempotency_key LIKE 'session-invite:%' AND NOT EXISTS(SELECT 1 FROM calls c WHERE c.id=n.call_id
              AND c.invitation_pending AND c.status<>'closed' AND c.invitation_expires_at>clock_timestamp())
            OR n.idempotency_key LIKE 'session-reminder:%' AND NOT EXISTS(SELECT 1 FROM calls c
              JOIN consultation_response_windows w ON w.question_id=c.pending_message_id WHERE c.id=n.call_id
              AND n.idempotency_key LIKE 'session-reminder:'||w.question_id::text||':%' AND c.status='open' AND w.deadline_at>clock_timestamp()
              AND NOT EXISTS(SELECT 1 FROM messages a WHERE a.reply_to_message_id=w.question_id AND a.author='expert'))
            OR n.idempotency_key LIKE 'answer-review:%' AND NOT EXISTS(SELECT 1 FROM expert_answer_drafts d
              JOIN calls c ON c.id=d.call_id JOIN consultation_response_windows w ON w.question_id=d.question_id
              WHERE d.review_key=n.idempotency_key AND c.status<>'closed' AND w.deadline_at>clock_timestamp())
          )`);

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
