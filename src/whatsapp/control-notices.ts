import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ChannelSendError, type ChannelTransport, type ChannelSend } from '../channels/transport.js';
import { digest } from '../interactions/privacy.js';
import type { BaileysAccount } from './baileys/identity.js';
import type { InboxRow } from './inbox.js';
import { validateWhatsAppText } from './client.js';

/** Private command responses, not consultation output. No arbitrary enqueue API. */
export async function queueControlNotice(client: DatabaseClient, event: Pick<InboxRow, 'id'>, content: string, revision?: string) {
  validateWhatsAppText(content);
  const row = (await client.query<{ id: string }>(`INSERT INTO whatsapp_control_notices
    (input_event_id,business_account_id,external_user_id,content,content_digest,revision)
    SELECT id,business_account_id,external_user_id,$2,$3,$4 FROM channel_inbox_events
    WHERE id=$1 AND kind IN ('text','unsupported') RETURNING id`, [event.id, content, digest(content), revision ?? null])).rows[0];
  if (!row) throw new Error('BAILEYS_CONTROL_ORIGIN_REQUIRED');
  return row.id;
}

export class WhatsAppControlNotices {
  constructor(private readonly pool: DatabasePool, private readonly account: BaileysAccount, private readonly transport: ChannelTransport) {
    if (!transport.prepareMessageId) throw new Error('BAILEYS_DURABLE_MESSAGE_ID_REQUIRED');
  }
  async dispatchNext(): Promise<boolean> {
    const claim = await withTransaction(this.pool, async client => {
      await client.query(`UPDATE whatsapp_control_notices SET state='delivery_unknown',content=NULL
        WHERE business_account_id=$1 AND state='sending' AND claimed_at<clock_timestamp()-interval '30 seconds'`, [this.account.namespace]);
      await client.query(`UPDATE whatsapp_control_notices n SET state='cancelled',content=NULL
        WHERE business_account_id=$1 AND state='pending' AND (expires_at<=clock_timestamp() OR
          (revision IS NOT NULL AND NOT EXISTS(SELECT 1 FROM whatsapp_workflow_sessions s
            WHERE s.business_account_id=n.business_account_id AND s.external_user_id=n.external_user_id
              AND s.revision=n.revision AND s.expires_at>clock_timestamp())))`, [this.account.namespace]);
      const row = (await client.query<{ id: string; content: string; content_digest: string; external_user_id: string }>(
        `SELECT n.* FROM whatsapp_control_notices n JOIN channel_inbox_events e ON e.id=n.input_event_id
          JOIN baileys_accounts b ON b.namespace=n.business_account_id
          WHERE n.business_account_id=$1 AND b.account_jid=$2 AND n.state='pending'
            AND e.business_account_id=n.business_account_id AND e.external_user_id=n.external_user_id AND e.kind IN ('text','unsupported')
          ORDER BY n.created_at,n.id LIMIT 1 FOR UPDATE OF n SKIP LOCKED`, [this.account.namespace, this.account.accountJid])).rows[0];
      if (!row) return;
      if (digest(row.content) !== row.content_digest) throw new Error('BAILEYS_CONTROL_CONTENT_CHANGED');
      const externalMessageId = this.transport.prepareMessageId!();
      await client.query(`UPDATE whatsapp_control_notices SET state='sending',external_message_id=$2,claimed_at=clock_timestamp() WHERE id=$1`, [row.id, externalMessageId]);
      return { id: row.id, content: row.content, destination: { channel: 'whatsapp', businessAccountId: this.account.namespace,
        externalUserId: row.external_user_id }, externalMessageId, purpose: 'notice' } satisfies ChannelSend & { id: string };
    });
    if (!claim) return false;
    let state = 'accepted';
    try {
      const accepted = await this.transport.send(claim);
      if (accepted.externalMessageId !== claim.externalMessageId) state = 'delivery_unknown';
    } catch (error) { state = error instanceof ChannelSendError ? error.outcome : 'delivery_unknown'; }
    await this.pool.query(`UPDATE whatsapp_control_notices SET state=$2,content=NULL
      WHERE id=$1 AND state IN ('sending','delivery_unknown')`, [claim.id, state]);
    return true;
  }
}
