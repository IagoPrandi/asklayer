import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ChannelIdentityService } from '../channels/identities.js';
import type { WhatsAppEvent } from './events.js';
import { digest } from '../interactions/privacy.js';
interface InboxRow {
    id: string;
    kind: 'text' | 'status';
    business_account_id: string;
    external_message_id: string;
    external_user_id: string;
    reply_to_external_id: string | null;
    content: string | null;
    provider_status: 'sent' | 'delivered' | 'read' | 'failed' | null;
    provider_timestamp: Date;
    received_at: Date;
    attempts: number;
    link_code_hash: string | null;
}
export class WhatsAppInbox {
    private readonly identities: ChannelIdentityService;
    constructor(private readonly pool: DatabasePool, private readonly phoneNumberId: string) {
        this.identities = new ChannelIdentityService(pool);
    }
    async persist(events: WhatsAppEvent[]): Promise<{
        received: number;
        duplicates: number;
        unsupported: number;
    }> {
        return withTransaction(this.pool, async (client) => {
            let received = 0;
            for (const event of events) {
                const link = /^LINK\s+([A-Za-z0-9_-]{32})$/.exec(event.content?.trim() ?? '');
                const result = await client.query(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,
          external_user_id,reply_to_external_id,content,provider_status,provider_timestamp,state,reason,link_code_hash)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT DO NOTHING RETURNING id`, [this.phoneNumberId, event.key, event.kind, event.messageId ?? null, event.userId ?? null, event.replyTo ?? null,
                    link ? null : event.content ?? null, event.status ?? null, event.timestamp ?? null, event.kind === 'unsupported' ? 'unsupported' : 'pending', event.reason ?? null,
                    link ? digest(link[1]!) : null]);
                received += result.rowCount ?? 0;
            }
            return { received, duplicates: events.length - received, unsupported: events.filter(e => e.kind === 'unsupported').length };
        });
    }
    /** DB row lock and domain effects share one transaction; a crash releases the claim. No network I/O. */
    async processOne(): Promise<boolean> {
        let failedId: string | undefined;
        try {
            return await withTransaction(this.pool, async (client) => {
                const row = (await client.query<InboxRow>(`SELECT * FROM channel_inbox_events WHERE business_account_id=$1 AND state='pending'
        ORDER BY received_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`, [this.phoneNumberId])).rows[0];
                if (!row)
                    return false;
                failedId = row.id;
                await client.query('UPDATE channel_inbox_events SET attempts=attempts+1 WHERE id=$1', [row.id]);
                if (row.provider_timestamp > new Date(Date.now() + 5 * 60000) || row.provider_timestamp.getTime() <= 0) {
                    await this.finish(client, row.id, 'unsupported', 'invalid_timestamp');
                    return true;
                }
                if (row.kind === 'status')
                    return this.processStatus(client, row);
                // Provider timestamps, never receipt time, establish the 24-hour window. Old replays cannot extend it.
                await client.query(`INSERT INTO whatsapp_service_windows(business_account_id,external_user_id,last_message_at) VALUES($1,$2,$3)
        ON CONFLICT(business_account_id,external_user_id) DO UPDATE SET last_message_at=GREATEST(whatsapp_service_windows.last_message_at,EXCLUDED.last_message_at)`, [row.business_account_id, row.external_user_id, row.provider_timestamp]);
                if (row.link_code_hash) {
                    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['whatsapp-link-attempt', row.business_account_id, row.external_user_id])]);
                    const attempts = await client.query(`SELECT 1 FROM channel_inbox_events WHERE business_account_id=$1 AND external_user_id=$2
          AND reason IN ('link_claimed','link_rejected') AND processed_at>clock_timestamp()-interval '10 minutes'`, [row.business_account_id, row.external_user_id]);
                    const outcome = (attempts.rowCount ?? 0) >= 5 ? 'rejected' : await this.identities.claimLinkHash(client, { channel: 'whatsapp', businessAccountId: row.business_account_id, externalUserId: row.external_user_id }, row.link_code_hash);
                    await this.finish(client, row.id, 'processed', `link_${outcome}`);
                }
                else {
                    // M3/M4 owns registration, commands and Reply-to-domain attribution. Never infer the latest call.
                    await this.finish(client, row.id, 'needs_reconciliation', 'channel_workflow_not_enabled');
                }
                return true;
            });
        }
        catch (error) {
            if (failedId)
                await this.pool.query(`UPDATE channel_inbox_events SET attempts=attempts+1,reason='processing_failed',
        state=CASE WHEN attempts>=4 THEN 'needs_reconciliation' ELSE 'pending' END
        WHERE id=$1 AND state='pending'`, [failedId]);
            throw error;
        }
    }
    private async processStatus(client: DatabaseClient, row: InboxRow): Promise<boolean> {
        const outbox = (await client.query<{
            id: string;
        }>(`SELECT o.id FROM channel_outbox o JOIN expert_channel_identities i ON i.id=o.identity_id
      WHERE i.channel='whatsapp' AND i.business_account_id=$1 AND i.external_user_id=$2 AND o.external_message_id=$3 FOR UPDATE OF o`, [row.business_account_id, row.external_user_id, row.external_message_id])).rows[0];
        if (!outbox) {
            // Keep early status events retryable without busy-looping. Reconciliation explicitly requeues them.
            await this.finish(client, row.id, 'needs_reconciliation', 'outgoing_mapping_unavailable');
            return true;
        }
        await client.query(`INSERT INTO channel_delivery_evidence(event_id,outbox_id,status,provider_timestamp)
      VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING`, [row.id, outbox.id, row.provider_status, row.provider_timestamp]);
        if (row.provider_status === 'failed')
            await client.query(`UPDATE channel_outbox SET provider_failed=true,failure_code='PROVIDER_FAILED' WHERE id=$1`, [outbox.id]);
        else
            await client.query(`UPDATE channel_outbox SET provider_status=CASE
        WHEN provider_status='read' OR $2='read' THEN 'read'
        WHEN provider_status='delivered' OR $2='delivered' THEN 'delivered' ELSE 'sent' END WHERE id=$1`, [outbox.id, row.provider_status]);
        await this.finish(client, row.id, 'processed', null);
        return true;
    }
    private async finish(client: DatabaseClient, id: string, state: string, reason: string | null) {
        await client.query('UPDATE channel_inbox_events SET state=$2,reason=$3,processed_at=clock_timestamp() WHERE id=$1', [id, state, reason]);
    }
}
