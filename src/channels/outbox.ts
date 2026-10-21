import { randomUUID } from 'node:crypto';
import type { DatabasePool, DatabaseClient } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ConflictError, ServiceUnavailableError } from '../domain/errors.js';
import { type PrivacyService, digest } from '../interactions/privacy.js';
import { validateWhatsAppText, WhatsAppSendError } from '../whatsapp/client.js';
import type { ChannelTransport, ChannelAddress, ChannelSend } from './transport.js';
interface OutboxRow {
    id: string;
    identity_id: string;
    operation_key: string;
    source_key: string;
    purpose: 'question' | 'notice';
    content: string;
    envelope_digest: string;
    state: string;
    channel: 'whatsapp';
    business_account_id: string;
    external_user_id: string;
}
const binding = (row: Pick<OutboxRow, 'identity_id' | 'source_key' | 'purpose' | 'content'>, destination: ChannelAddress) => JSON.stringify({ identityId: row.identity_id, sourceKey: row.source_key, destination, purpose: row.purpose, content: row.content });
/** Internal transport only. M3/M4 must supply domain authorization; there is no public enqueue/send API.
 * Runtime currently runs the inbox worker only. No unapproved real-data rollout or dispatch is enabled.
 */
export class ChannelOutbox {
    constructor(private readonly pool: DatabasePool, private readonly transport: ChannelTransport, private readonly privacy: PrivacyService, private readonly authorize: (client: DatabaseClient, sourceKey: string) => Promise<void>) { }
    async enqueueText(input: {
        identityId: string;
        operationKey: string;
        sourceKey: string;
        purpose: 'question' | 'notice';
        content: string;
    }) {
        validateWhatsAppText(input.content);
        return withTransaction(this.pool, async (client) => {
            const destination = await this.destination(client, input.identityId);
            await this.authorize(client, input.sourceKey);
            const row = { identity_id: input.identityId, source_key: input.sourceKey, purpose: input.purpose, content: input.content };
            const envelope = binding(row, destination);
            const existing = (await client.query<{
                id: string;
                envelope_digest: string;
            }>(`SELECT id,envelope_digest FROM channel_outbox WHERE operation_key=$1 OR source_key=$2`, [input.operationKey, input.sourceKey])).rows[0];
            if (existing) {
                if (existing.envelope_digest !== digest(envelope))
                    throw new ConflictError('CHANNEL_OPERATION_CONFLICT', 'The channel operation already has different terms');
                return { outboxId: existing.id };
            }
            const approval = await this.privacy.approveEnvelope(envelope, input.content);
            await this.destination(client, input.identityId);
            await this.authorize(client, input.sourceKey);
            const inserted = (await client.query<{
                id: string;
            }>(`INSERT INTO channel_outbox(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [input.identityId, input.operationKey, input.sourceKey, input.purpose, input.content, approval.digest, approval.id, approval.policy])).rows[0]!;
            return { outboxId: inserted.id };
        });
    }
    async dispatchOne(id: string): Promise<void> {
        const claimToken = randomUUID();
        const claimed = await withTransaction(this.pool, async (client) => {
            // Same identity-before-outbox lock order as authenticated identity replacement.
            await client.query(`SELECT i.id FROM expert_channel_identities i
              JOIN channel_outbox o ON o.identity_id=i.id WHERE o.id=$1 FOR UPDATE OF i`, [id]);
            const row = (await client.query<OutboxRow>(`SELECT o.*,i.channel,i.business_account_id,i.external_user_id FROM channel_outbox o
        JOIN expert_channel_identities i ON i.id=o.identity_id WHERE o.id=$1 FOR UPDATE OF o`, [id])).rows[0];
            if (!row || row.state !== 'pending')
                return undefined;
            const destination = await this.destination(client, row.identity_id);
            await this.authorize(client, row.source_key);
            validateWhatsAppText(row.content);
            const envelope = binding(row, destination);
            if (row.envelope_digest !== digest(envelope))
                throw new ConflictError('CHANNEL_ENVELOPE_CHANGED', 'The approved channel envelope changed');
            const approval = await this.privacy.approveEnvelope(envelope, row.content);
            await this.destination(client, row.identity_id);
            await this.authorize(client, row.source_key);
            await client.query(`UPDATE channel_outbox SET state='sending',claimed_at=clock_timestamp(),claim_token=$2,
        inspection_id=$3,inspection_policy=$4 WHERE id=$1`, [id, claimToken, approval.id, approval.policy]);
            return { destination, content: row.content, purpose: row.purpose } satisfies ChannelSend;
        });
        if (!claimed)
            return;
        let externalId: string | null = null;
        let state = 'accepted';
        try {
            externalId = (await this.transport.send(claimed)).externalMessageId;
        }
        catch (error) {
            state = error instanceof WhatsAppSendError ? error.outcome : 'delivery_unknown';
        }
        await withTransaction(this.pool, async (client) => {
            await client.query(`UPDATE channel_outbox SET state=$3,external_message_id=$4,
        failure_code=CASE WHEN $3='accepted' THEN NULL ELSE 'TRANSPORT_SEND_FAILED' END
        WHERE id=$1 AND claim_token=$2 AND state IN ('sending','delivery_unknown')`, [id, claimToken, state, externalId]);
            // Authenticated early evidence becomes processable only after exact sender/message mapping is saved.
            if (externalId)
                await client.query(`UPDATE channel_inbox_events SET state='pending',processed_at=NULL,reason=NULL
        WHERE business_account_id=$1 AND external_user_id=$2 AND external_message_id=$3 AND kind='status'
        AND state='needs_reconciliation' AND reason='outgoing_mapping_unavailable'`, [claimed.destination.businessAccountId, claimed.destination.externalUserId, externalId]);
        });
    }
    async recoverInterrupted(): Promise<void> {
        await this.pool.query(`UPDATE channel_outbox SET state='delivery_unknown',failure_code='INTERRUPTED_SEND'
      WHERE state='sending' AND claimed_at<clock_timestamp()-interval '30 seconds'`);
    }
    private async destination(client: DatabaseClient, identityId: string): Promise<ChannelAddress> {
        const row = (await client.query<{
            business_account_id: string;
            external_user_id: string;
        }>(`SELECT i.business_account_id,i.external_user_id
      FROM expert_channel_identities i JOIN whatsapp_service_windows w ON w.business_account_id=i.business_account_id AND w.external_user_id=i.external_user_id
      WHERE i.id=$1 AND i.channel='whatsapp' AND i.business_account_id NOT LIKE 'baileys:%'
      AND i.active AND i.invitation_consent_at IS NOT NULL
      AND w.last_message_at>clock_timestamp()-interval '24 hours' AND w.last_message_at<=clock_timestamp() FOR UPDATE OF i`, [identityId])).rows[0];
        if (!row)
            throw new ServiceUnavailableError('WHATSAPP_NOT_READY', 'The WhatsApp identity, consent or service window is unavailable');
        return { channel: 'whatsapp', businessAccountId: row.business_account_id, externalUserId: row.external_user_id };
    }
}
