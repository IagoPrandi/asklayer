import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ChannelIdentityService } from '../channels/identities.js';
import { whatsappLinkHash, type WhatsAppEvent } from './events.js';
import { validateAccount, type BaileysAccount } from './baileys/identity.js';
import { linkSystemErrorNotice, resolveWebLink } from './web-link.js';
import { queueControlNotice } from './control-notices.js';
import { isAnsweredRefusal, refusalNotice } from './entry-notices.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';
export interface InboxRow {
    id: string;
    kind: 'text' | 'status';
    business_account_id: string;
    external_message_id: string;
    external_user_id: string;
    reply_to_external_id: string | null;
    content: string | null;
    provider_status: 'sent' | 'delivered' | 'read' | 'failed' | null;
    provider_timestamp: Date | null;
    reply_author_jid: string | null;
    reply_chat_jid: string | null;
    received_at: Date;
    attempts: number;
    link_code_hash: string | null;
}
/** Internal authenticated workflow/diagnostic extension; never supplied by API callers. */
export interface WhatsAppInboxExtension {
    readonly reason?: string;
    readonly clearProcessedContent?: boolean;
    processStatus?(client: DatabaseClient, event: InboxRow): Promise<boolean>;
    admit(client: DatabaseClient, event: WhatsAppEvent): Promise<'allow' | 'ignore' | 'default'>;
    process(client: DatabaseClient, event: InboxRow): Promise<boolean>;
}
export interface StagedWhatsAppLink {
    key: string;
    messageId: string;
    userId: string;
    timestamp: Date;
    hash: string;
}

async function knownLink(client: DatabaseClient, hash: string) {
    // Recent web codes can receive guidance even after expiry. The resolver still enforces the original deadline.
    return (await client.query(`SELECT 1 FROM channel_link_challenges
      WHERE code_hash=$1 AND target_channel='whatsapp' AND state IN ('pending','claimed')
      AND expires_at>clock_timestamp() AND attempts<5
      UNION ALL SELECT 1 FROM expert_web_link_challenges
      WHERE code_hash=$1 AND created_at>clock_timestamp()-interval '24 hours' AND attempts<5
      AND outcome IS DISTINCT FROM 'conflict'`, [hash])).rowCount;
}

export class WhatsAppInbox {
    private readonly identities: ChannelIdentityService;
    constructor(private readonly pool: DatabasePool, private readonly phoneNumberId: string, private readonly account?: BaileysAccount,
        private readonly extension?: WhatsAppInboxExtension) {
        if (account) {
            validateAccount(account);
            if (account.namespace !== phoneNumberId) throw new Error('BAILEYS_ACCOUNT_CHANGED');
        } else if (phoneNumberId.startsWith('baileys:')) throw new Error('BAILEYS_ACCOUNT_REQUIRED');
        this.identities = new ChannelIdentityService(pool);
    }
    async persist(events: WhatsAppEvent[]): Promise<{
        received: number;
        duplicates: number;
        unsupported: number;
        ignored?: number;
    }> {
        return withTransaction(this.pool, async (client) => {
            let received = 0;
            let ignored = 0;
            for (const event of events) {
                const admission = this.extension ? await this.extension.admit(client, event) : 'default';
                if (admission === 'ignore') { ignored++; continue; }
                // A refused specialist message is stored (reason only, no content) and answered once, but only for an admitted sender.
                const refusal = event.kind === 'unsupported' && event.userId && isAnsweredRefusal(event.reason) ? event.reason : undefined;
                let language: InteractionLanguage | undefined;
                if (refusal) {
                    language = admission === 'allow' && this.account ? (await client.query<{ interaction_language: InteractionLanguage }>(
                        `SELECT e.interaction_language FROM expert_channel_identities i JOIN experts e ON e.id=i.expert_id
                          WHERE i.channel='whatsapp' AND i.business_account_id=$1 AND i.external_user_id=$2 AND i.active
                          AND i.invitation_consent_at IS NOT NULL`, [this.phoneNumberId, event.userId])).rows[0]?.interaction_language : undefined;
                    if (!language) { ignored++; continue; }
                }
                const link = event.kind === 'text' ? whatsappLinkHash(event.content) : undefined;
                if (this.account && link && event.replyTo) { ignored++; continue; }
                if (admission !== 'allow' && this.account && event.kind === 'text') {
                    // A linked personal account receives unrelated conversations. Do not import them.
                    const identity = await client.query(`SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'
                      AND business_account_id=$1 AND external_user_id=$2 AND active AND invitation_consent_at IS NOT NULL`,
                    [this.phoneNumberId, event.userId]);
                    if (!identity.rowCount) {
                        if (!link || !await knownLink(client, link)) { ignored++; continue; }
                    }
                }
                const result = await client.query<{ id: string }>(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,
          external_user_id,reply_to_external_id,content,provider_status,provider_timestamp,state,reason,link_code_hash,reply_author_jid,reply_chat_jid)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT DO NOTHING RETURNING id`, [this.phoneNumberId, event.key, event.kind, event.messageId ?? null, event.userId ?? null, event.replyTo ?? null,
                    link ? null : event.content ?? null, event.status ?? null, event.timestamp ?? null, event.kind === 'unsupported' ? 'unsupported' : 'pending', event.reason ?? null,
                    link ?? null, event.replyAuthorJid ?? null, event.replyChatJid ?? null]);
                received += result.rowCount ?? 0;
                if (refusal && language && result.rows[0]) await queueControlNotice(client, result.rows[0], refusalNotice(refusal, language, event.length));
            }
            return { received, duplicates: events.length - received - ignored, unsupported: events.filter(e => e.kind === 'unsupported').length,
                ...(this.account ? { ignored } : {}) };
        });
    }

    /** Recheck the database capability after durable local ingress. Unknown codes never create inbox rows. */
    async persistStagedLink(event: StagedWhatsAppLink): Promise<void> {
        if (!this.account) throw new Error('BAILEYS_ACCOUNT_REQUIRED');
        await withTransaction(this.pool, async client => {
            if (!await knownLink(client, event.hash)) return;
            await client.query(`INSERT INTO channel_inbox_events(business_account_id,event_key,kind,external_message_id,
              external_user_id,provider_timestamp,state,link_code_hash)
              VALUES($1,$2,'text',$3,$4,$5,'pending',$6) ON CONFLICT DO NOTHING`,
            [this.phoneNumberId, event.key, event.messageId, event.userId, event.timestamp, event.hash]);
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
                if ((!row.provider_timestamp && !(this.account && row.kind === 'status')) ||
                    (row.provider_timestamp && (row.provider_timestamp > new Date(Date.now() + 5 * 60000) || row.provider_timestamp.getTime() <= 0))) {
                    await this.finish(client, row.id, 'unsupported', 'invalid_timestamp');
                    return true;
                }
                if (row.kind === 'status' && this.extension?.processStatus && await this.extension.processStatus(client, row)) {
                    await this.finish(client, row.id, 'processed', 'control_delivery_evidence');
                    return true;
                }
                if (row.kind === 'status')
                    return this.processStatus(client, row);
                if (this.extension && await this.extension.process(client, row)) {
                    await this.finish(client, row.id, 'processed', this.extension.reason ?? 'verification_identity_claim');
                    if (this.extension.clearProcessedContent) await client.query('UPDATE channel_inbox_events SET content=NULL WHERE id=$1', [row.id]);
                    return true;
                }
                if (this.account && row.link_code_hash) {
                    await this.processLink(client, row);
                    return true;
                }
                if (this.account) {
                    if (row.reply_to_external_id) {
                        if (row.reply_author_jid !== this.account.accountJid || row.reply_chat_jid !== row.external_user_id) {
                            await this.finish(client, row.id, 'unsupported', 'invalid_reply_context');
                            return true;
                        }
                        const mapping = (await client.query<{ id: string }>(`SELECT o.id FROM channel_outbox o
                              JOIN expert_channel_identities i ON i.id=o.identity_id
                              WHERE i.channel='whatsapp' AND i.business_account_id=$1 AND i.external_user_id=$2
                              AND o.external_message_id=$3 AND o.purpose='question'
                              AND o.state IN ('sending','accepted','delivery_unknown')`,
                            [row.business_account_id, row.external_user_id, row.reply_to_external_id])).rows[0];
                        if (!mapping) {
                            await this.finish(client, row.id, 'needs_reconciliation', 'reply_mapping_unavailable');
                            return true;
                        }
                        await client.query('UPDATE channel_inbox_events SET reply_outbox_id=$2 WHERE id=$1', [row.id, mapping.id]);
                    }
                    // Durable transport is ready; M3/M4 own commands and all answer effects.
                    await this.finish(client, row.id, 'needs_reconciliation', 'channel_workflow_not_enabled');
                    return true;
                }
                // Provider timestamps, never receipt time, establish the 24-hour window. Old replays cannot extend it.
                await client.query(`INSERT INTO whatsapp_service_windows(business_account_id,external_user_id,last_message_at) VALUES($1,$2,$3)
        ON CONFLICT(business_account_id,external_user_id) DO UPDATE SET last_message_at=GREATEST(whatsapp_service_windows.last_message_at,EXCLUDED.last_message_at)`, [row.business_account_id, row.external_user_id, row.provider_timestamp]);
                if (row.link_code_hash) {
                    await this.processLink(client, row);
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
                await this.recordProcessingFailure(failedId);
            throw error;
        }
    }
    /**
     * Counts a failed attempt. When the last retry is spent, a sender whose `LINK` message could not be processed because of a
     * system error is told that nothing changed and to send it again; the notice and the new state commit together. If the
     * notice cannot be written the event is still closed, under a distinct reason, so that the unnotified sender stays visible.
     */
    private async recordProcessingFailure(id: string): Promise<void> {
        try {
            await withTransaction(this.pool, async (client) => {
                const row = (await client.query<InboxRow & { state: string }>(`UPDATE channel_inbox_events SET attempts=attempts+1,reason='processing_failed',
        state=CASE WHEN attempts>=4 THEN 'needs_reconciliation' ELSE 'pending' END
        WHERE id=$1 AND state='pending' RETURNING *`, [id])).rows[0];
                if (this.account && row?.state === 'needs_reconciliation' && row.link_code_hash)
                    await queueControlNotice(client, row, await linkSystemErrorNotice(client, row));
            });
        }
        catch {
            await this.pool.query(`UPDATE channel_inbox_events SET attempts=attempts+1,
        reason=CASE WHEN attempts>=4 THEN 'processing_failed_unnotified' ELSE 'processing_failed' END,
        state=CASE WHEN attempts>=4 THEN 'needs_reconciliation' ELSE 'pending' END
        WHERE id=$1 AND state='pending'`, [id]);
        }
    }
    private async processLink(client: DatabaseClient, row: InboxRow): Promise<void> {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['whatsapp-link-attempt', row.business_account_id, row.external_user_id])]);
        const attempts = await client.query(`SELECT 1 FROM channel_inbox_events WHERE business_account_id=$1 AND external_user_id=$2
          AND reason IN ('link_claimed','link_rejected') AND processed_at>clock_timestamp()-interval '10 minutes'`, [row.business_account_id, row.external_user_id]);
        // A code the web portal created is resolved by the web link (which answers the sender); any other code is the
        // Telegram-started challenge.
        const outcome = (attempts.rowCount ?? 0) >= 5 ? 'rejected'
            : await resolveWebLink(client, row) ?? await this.identities.claimLinkHash(client,
                { channel: 'whatsapp', businessAccountId: row.business_account_id, externalUserId: row.external_user_id }, row.link_code_hash!);
        await this.finish(client, row.id, 'processed', `link_${outcome}`);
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
        await client.query(`INSERT INTO channel_delivery_evidence(event_id,outbox_id,status,provider_timestamp,observed_at)
      VALUES($1,$2,$3,$4,(SELECT received_at FROM channel_inbox_events WHERE id=$1)) ON CONFLICT DO NOTHING`,
        [row.id, outbox.id, row.provider_status, row.provider_timestamp]);
        if (row.provider_status === 'failed')
            await client.query(`UPDATE channel_outbox SET provider_failed=true,failure_code='PROVIDER_FAILED' WHERE id=$1`, [outbox.id]);
        else
            await client.query(`UPDATE channel_outbox SET provider_status=CASE
        WHEN provider_status='read' OR $2='read' THEN 'read'
        WHEN provider_status='delivered' OR $2='delivered' THEN 'delivered' ELSE 'sent' END WHERE id=$1`, [outbox.id, row.provider_status]);
        await this.finish(client, row.id, 'processed', null);
        return true;
    }
    /** Bounded by exact account/chat/message mapping; no time-based guessing or synthetic webhook. */
    async reconcile(): Promise<void> {
        await this.pool.query(`UPDATE channel_inbox_events e SET state='pending',reason=NULL,processed_at=NULL
          WHERE e.business_account_id=$1 AND e.state='needs_reconciliation'
          AND ((e.kind='status' AND e.reason='outgoing_mapping_unavailable')
            OR (e.kind='text' AND e.reason='reply_mapping_unavailable'))
          AND EXISTS(SELECT 1 FROM channel_outbox o JOIN expert_channel_identities i ON i.id=o.identity_id
            WHERE i.channel='whatsapp' AND i.business_account_id=e.business_account_id AND i.external_user_id=e.external_user_id
            AND o.external_message_id=CASE WHEN e.kind='status' THEN e.external_message_id ELSE e.reply_to_external_id END
            AND (e.kind='status' OR (o.purpose='question' AND o.state IN ('sending','accepted','delivery_unknown'))))`, [this.phoneNumberId]);
    }
    private async finish(client: DatabaseClient, id: string, state: string, reason: string | null) {
        await client.query('UPDATE channel_inbox_events SET state=$2,reason=$3,processed_at=clock_timestamp() WHERE id=$1', [id, state, reason]);
    }
}
