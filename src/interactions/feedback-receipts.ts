import { z } from 'zod';
import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';

/** An authenticated receipt can reconcile a lost send acknowledgement, never resend it. */
export class FeedbackReceiptService {
  constructor(private readonly pool: DatabasePool) {}

  async acknowledge(input: {
    telegramUserId: string; updateId: number; deliveryId: string;
  }): Promise<void> {
    if (!z.string().uuid().safeParse(input.deliveryId).success) return;
    await withTransaction(this.pool, async client => {
      const delivery = (await client.query<{ id: string }>(
        `SELECT d.id FROM feedback_deliveries d
         JOIN answer_feedback f ON f.id=d.feedback_id JOIN messages m ON m.id=f.answer_id
         JOIN calls c ON c.id=m.call_id JOIN expert_channel_identities i ON i.id=c.channel_identity_id AND i.expert_id=c.expert_id
         WHERE d.id=$1 AND i.channel='telegram' AND i.business_account_id='legacy' AND i.external_user_id=$2 AND i.active AND d.claimed_at IS NOT NULL
         AND d.state IN ('pending','delivery_unknown','delivered') FOR UPDATE OF d`,
        [input.deliveryId, input.telegramUserId],
      )).rows[0];
      if (!delivery) return;
      const receipt = await client.query(
        `INSERT INTO feedback_delivery_receipts(delivery_id,telegram_update_id)
         VALUES($1,$2) ON CONFLICT DO NOTHING`, [delivery.id, input.updateId],
      );
      if (!receipt.rowCount) return;
      await client.query(
        `UPDATE feedback_deliveries SET state='delivered',
         delivered_at=COALESCE(delivered_at,clock_timestamp()) WHERE id=$1`, [delivery.id],
      );
    });
  }
}
