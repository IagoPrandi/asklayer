import { randomUUID } from 'node:crypto';
import type { DatabasePool, DatabaseClient } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { AppError, ConflictError, ServiceUnavailableError } from '../domain/errors.js';
import { type PrivacyService, digest } from '../interactions/privacy.js';
import { validateWhatsAppText } from '../whatsapp/client.js';
import { ChannelSendError, type ChannelTransport, type ChannelAddress, type ChannelSend } from './transport.js';
import { validateAccount, type BaileysAccount } from '../whatsapp/baileys/identity.js';
import { isOfferFeedback } from '../whatsapp/feedback-offers.js';
import { privacyDestination } from './privacy.js';
export interface OutboxTerms { phase?: 'enqueue'|'dispatch'; identityId: string; sourceKey: string; purpose: 'question' | 'notice'; content: string; createdAt?: Date }
interface OutboxRow {
    created_at: Date;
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
export const channelTextEnvelope = (row: { identityId: string; sourceKey: string; purpose: 'question' | 'notice'; content: string }, destination: ChannelAddress) => JSON.stringify({ identityId: row.identityId, sourceKey: row.sourceKey, destinationBinding: privacyDestination(destination), purpose: row.purpose, content: row.content });
const binding = (row: Pick<OutboxRow, 'identity_id' | 'source_key' | 'purpose' | 'content'>, destination: ChannelAddress) => channelTextEnvelope({ identityId: row.identity_id, sourceKey: row.source_key, purpose: row.purpose, content: row.content }, destination);
/** Transactional producer. Does not construct a transport, claim rows or send messages. */
export class ChannelOutboxQueue {
    constructor(protected readonly pool: DatabasePool, protected readonly privacy: PrivacyService,
        protected readonly authorize: (client: DatabaseClient, sourceKey: string, terms?: OutboxTerms) => Promise<void | { sharedText: string }>,
        protected readonly account?: BaileysAccount) {
        if (account) validateAccount(account);
    }
    async enqueueText(input: {
        identityId: string;
        operationKey: string;
        sourceKey: string;
        purpose: 'question' | 'notice';
        content: string;
    }, transaction?: DatabaseClient) {
        validateWhatsAppText(input.content);
        const enqueue = async (client: DatabaseClient) => {
            const destination = await this.destination(client, input.identityId);
            const policy = await this.authorize(client, input.sourceKey, input);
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
            const approval = await this.privacy.approveEnvelope(envelope, policy?.sharedText ?? input.content);
            await this.destination(client, input.identityId);
            await this.authorize(client, input.sourceKey, input);
            const inserted = (await client.query<{
                id: string;
            }>(`INSERT INTO channel_outbox(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [input.identityId, input.operationKey, input.sourceKey, input.purpose, input.content, approval.digest, approval.id, approval.policy])).rows[0]!;
            return { outboxId: inserted.id };
        };
        return transaction ? enqueue(transaction) : withTransaction(this.pool, enqueue);
    }
    protected async destination(client: DatabaseClient, identityId: string): Promise<ChannelAddress> {
        const row = (await client.query<{
            business_account_id: string;
            external_user_id: string;
        }>(`SELECT i.business_account_id,i.external_user_id
      FROM expert_channel_identities i
      WHERE i.id=$1 AND i.channel='whatsapp' AND i.active AND i.invitation_consent_at IS NOT NULL AND i.consent_version IS NOT NULL
      AND (($2::text IS NOT NULL AND i.business_account_id=$2 AND EXISTS(SELECT 1 FROM baileys_accounts b WHERE b.namespace=$2 AND b.account_jid=$3))
        OR ($2::text IS NULL AND i.business_account_id NOT LIKE 'baileys:%' AND EXISTS(SELECT 1 FROM whatsapp_service_windows w
          WHERE w.business_account_id=i.business_account_id AND w.external_user_id=i.external_user_id
          AND w.last_message_at>clock_timestamp()-interval '24 hours' AND w.last_message_at<=clock_timestamp())))
      FOR UPDATE OF i`, [identityId, this.account?.namespace ?? null, this.account?.accountJid ?? null])).rows[0];
        if (!row)
            throw new ServiceUnavailableError('WHATSAPP_NOT_READY', 'The WhatsApp identity, consent or service window is unavailable');
        return { channel: 'whatsapp', businessAccountId: row.business_account_id, externalUserId: row.external_user_id };
    }
}

/** Sole dispatcher: the persistent worker owns the real transport and send claims. */
export class ChannelOutbox extends ChannelOutboxQueue {
    constructor(pool: DatabasePool, private readonly transport: ChannelTransport, privacy: PrivacyService,
        authorize: (client: DatabaseClient, sourceKey: string, terms?: OutboxTerms) => Promise<void | { sharedText: string }>, account?: BaileysAccount,
        private readonly onClaim?: (client: DatabaseClient, source: string) => Promise<void>,
        private readonly beforeClaim?: (client: DatabaseClient, source: string) => Promise<void>) {
        super(pool, privacy, authorize, account);
        if (account && !transport.prepareMessageId) throw new Error('BAILEYS_DURABLE_MESSAGE_ID_REQUIRED');
    }
    async dispatchOne(id: string): Promise<void> {
        const claimToken = randomUUID();
        const claimed = await withTransaction(this.pool, async (client) => {
            const source = (await client.query<{source_key:string}>('SELECT source_key FROM channel_outbox WHERE id=$1',[id])).rows[0];
            if (source) await this.beforeClaim?.(client,source.source_key);
            // Same identity-before-outbox lock order as authenticated identity replacement.
            await client.query(`SELECT i.id FROM expert_channel_identities i
              JOIN channel_outbox o ON o.identity_id=i.id WHERE o.id=$1 FOR UPDATE OF i`, [id]);
            const row = (await client.query<OutboxRow>(`SELECT o.*,i.channel,i.business_account_id,i.external_user_id FROM channel_outbox o
        JOIN expert_channel_identities i ON i.id=o.identity_id WHERE o.id=$1 FOR UPDATE OF o`, [id])).rows[0];
            if (!row || row.state !== 'pending')
                return undefined;
            const destination = await this.destination(client, row.identity_id);
            const policy = await this.authorize(client, row.source_key, { phase:'dispatch', identityId: row.identity_id, sourceKey: row.source_key, purpose: row.purpose, content: row.content, createdAt: row.created_at });
            validateWhatsAppText(row.content);
            const envelope = binding(row, destination);
            if (row.envelope_digest !== digest(envelope))
                throw new ConflictError('CHANNEL_ENVELOPE_CHANGED', 'The approved channel envelope changed');
            const approval = await this.privacy.approveEnvelope(envelope, policy?.sharedText ?? row.content);
            await this.destination(client, row.identity_id);
            await this.authorize(client, row.source_key, { phase:'dispatch', identityId: row.identity_id, sourceKey: row.source_key, purpose: row.purpose, content: row.content, createdAt: row.created_at });
            const externalMessageId = this.transport.prepareMessageId?.();
            await client.query(`UPDATE channel_outbox SET state='sending',claimed_at=clock_timestamp(),claim_token=$2,
        inspection_id=$3,inspection_policy=$4,external_message_id=$5 WHERE id=$1`, [id, claimToken, approval.id, approval.policy, externalMessageId ?? null]);
            await this.onClaim?.(client,row.source_key);
            return { destination, content: row.content, purpose: row.purpose, ...(externalMessageId ? { externalMessageId } : {}) } satisfies ChannelSend;
        });
        if (!claimed)
            return;
        let externalId: string | null = null;
        let state = 'accepted';
        try {
            externalId = (await this.transport.send(claimed)).externalMessageId;
            if (!externalId || (claimed.externalMessageId && externalId !== claimed.externalMessageId)) {
                externalId = null;
                throw new ChannelSendError('delivery_unknown');
            }
        }
        catch (error) {
            state = error instanceof ChannelSendError ? error.outcome : 'delivery_unknown';
        }
        await withTransaction(this.pool, async (client) => {
            await client.query(`UPDATE channel_outbox SET state=$3,external_message_id=COALESCE($4,external_message_id),
        accepted_at=CASE WHEN $3='accepted' THEN COALESCE(accepted_at,clock_timestamp()) ELSE accepted_at END,
        failure_code=CASE WHEN provider_failed THEN 'PROVIDER_FAILED' WHEN $3='accepted' THEN NULL ELSE 'TRANSPORT_SEND_FAILED' END
        WHERE id=$1 AND claim_token=$2 AND state IN ('sending','delivery_unknown')`, [id, claimToken, state, externalId]);
            // Authenticated early evidence becomes processable only after exact sender/message mapping is saved.
            if (externalId ?? claimed.externalMessageId)
                await client.query(`UPDATE channel_inbox_events SET state='pending',processed_at=NULL,reason=NULL
        WHERE business_account_id=$1 AND external_user_id=$2 AND external_message_id=$3 AND kind='status'
        AND state='needs_reconciliation' AND reason='outgoing_mapping_unavailable'`, [claimed.destination.businessAccountId, claimed.destination.externalUserId, externalId ?? claimed.externalMessageId]);
        });
    }
    async recoverInterrupted(): Promise<void> {
        await this.pool.query(`UPDATE channel_outbox o SET state='delivery_unknown',failure_code='INTERRUPTED_SEND'
      FROM expert_channel_identities i WHERE i.id=o.identity_id AND i.channel='whatsapp'
      AND (($1::text IS NULL AND i.business_account_id NOT LIKE 'baileys:%') OR i.business_account_id=$1)
      AND o.state='sending' AND o.claimed_at<clock_timestamp()-interval '30 seconds'`, [this.account?.namespace ?? null]);
    }
    async dispatchNext(): Promise<boolean> {
        const row = (await this.pool.query<{ id: string; source_key: string }>(`SELECT o.id,o.source_key FROM channel_outbox o
          JOIN expert_channel_identities i ON i.id=o.identity_id WHERE o.state='pending' AND i.channel='whatsapp'
          AND (o.feedback_retry_at IS NULL OR o.feedback_retry_at<=clock_timestamp())
          AND (($1::text IS NULL AND i.business_account_id NOT LIKE 'baileys:%') OR i.business_account_id=$1)
          ORDER BY o.created_at,o.id LIMIT 1`, [this.account?.namespace ?? null])).rows[0];
        if (!row) return false;
        try { await this.dispatchOne(row.id); }
        catch (error) {
            if (error instanceof AppError && isOfferFeedback(row.source_key)
              && ['CONTENT_INVALID','PERSONAL_CONTACT_NOT_ALLOWED','PRIVACY_BLOCKED','PRIVACY_REVIEW_REQUIRED','PRIVACY_CHECK_UNAVAILABLE'].includes(error.code)) {
                // The claim rolled back. Retry the same bound payload under the current policy.
                await this.pool.query(`UPDATE channel_outbox SET feedback_retry_at=clock_timestamp()+interval '30 seconds',failure_code=$2
                  WHERE id=$1 AND state='pending' AND claimed_at IS NULL`, [row.id, error.code]);
                return true;
            }
            if (error instanceof AppError && ['OPERATING_WINDOW_CLOSING','OPERATING_WINDOW_EXPIRED','SESSION_REMINDER_CLOSED','WHATSAPP_OUTPUT_INVALID','WHATSAPP_QUESTION_CLOSED','WHATSAPP_PAID_DISPATCH_INVALID','WHATSAPP_FEEDBACK_CHANGED','WHATSAPP_INVITATION_INVALID','WHATSAPP_NOT_READY','WHATSAPP_PARTICIPATION_REQUIRED','CHANNEL_ENVELOPE_CHANGED'].includes(error.code))
                await this.pool.query(`UPDATE channel_outbox SET state='cancelled',failure_code=$2 WHERE id=$1 AND state='pending'`,[row.id,error.code]);
            throw error;
        }
        return true;
    }

}
