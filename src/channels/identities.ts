import { randomBytes } from 'node:crypto';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ConflictError, NotFoundError } from '../domain/errors.js';
import { digest } from '../interactions/privacy.js';
import type { ChannelAddress } from './transport.js';
import { individualJid } from '../whatsapp/baileys/identity.js';
/** Internal authenticated-provider boundary; never pass an address supplied by an API buyer.
 * Telegram origin commands and durable WhatsApp claims share these transactions.
 * Codes are returned once; only their hashes belong in persistent storage.
 */
export class ChannelIdentityService {
    constructor(private readonly pool: DatabasePool) { }
    async beginLink(source: ChannelAddress, options: { replaceIdentityId?: string } = {}, transaction?: DatabaseClient) {
        return this.transact(transaction, async (client) => {
            const principal = await this.principal(client, source);
            const targetChannel = source.channel === 'telegram' ? 'whatsapp' : 'telegram';
            if (options.replaceIdentityId) {
                const old = await client.query(`SELECT 1 FROM expert_channel_identities
                  WHERE id=$1 AND expert_id=$2 AND channel=$3 AND active`, [options.replaceIdentityId, principal.expert_id, targetChannel]);
                if (!old.rowCount || targetChannel !== 'whatsapp')
                    throw new ConflictError('CHANNEL_REPLACEMENT_INVALID', 'An active WhatsApp identity on this account is required');
            }
            const code = randomBytes(24).toString('base64url');
            await client.query(`UPDATE channel_link_challenges SET state='revoked'
        WHERE source_identity_id=$1 AND state IN ('pending','claimed')`, [principal.id]);
            const row = (await client.query<{
                id: string;
                expires_at: Date;
            }>(`INSERT INTO channel_link_challenges(source_identity_id,code_hash,target_channel,replace_identity_id)
        VALUES($1,$2,$3,$4) RETURNING id,expires_at`, [principal.id, digest(code), targetChannel, options.replaceIdentityId ?? null])).rows[0]!;
            return { challengeId: row.id, code, expiresAt: row.expires_at.toISOString() };
        });
    }
    /** Called inside the transaction processing a provider-authenticated inbox event. */
    async claimLink(client: DatabaseClient, destination: ChannelAddress, code: string): Promise<'claimed' | 'rejected'> {
        if (!/^[A-Za-z0-9_-]{32}$/.test(code))
            return 'rejected';
        return this.claimLinkHash(client, destination, digest(code));
    }
    async claimLinkHash(client: DatabaseClient, destination: ChannelAddress, codeHash: string): Promise<'claimed' | 'rejected'> {
        if (!/^[a-f0-9]{64}$/.test(codeHash) || !await this.validAddress(client, destination))
            return 'rejected';
        const row = (await client.query<{
            id: string;
            state: string;
            attempts: number;
            valid: boolean;
            destination_account_id: string | null;
            destination_user_id: string | null;
            target_channel: string;
        }>(`SELECT *,expires_at>clock_timestamp() valid FROM channel_link_challenges WHERE code_hash=$1 FOR UPDATE`, [codeHash])).rows[0];
        if (!row || row.target_channel !== destination.channel || !row.valid || row.attempts >= 5 || !['pending', 'claimed'].includes(row.state))
            return 'rejected';
        // Lock order matches confirmation: challenge, then destination.
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([destination.channel, destination.businessAccountId, destination.externalUserId])]);
        const attempt = await client.query(`UPDATE channel_link_challenges SET attempts=attempts+1
          WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id`, [row.id]);
        if (!attempt.rowCount)
            return 'rejected';
        if (row.state === 'claimed')
            return row.destination_account_id === destination.businessAccountId && row.destination_user_id === destination.externalUserId ? 'claimed' : 'rejected';
        const conflict = await client.query(`SELECT 1 FROM expert_channel_identities
      WHERE channel=$1 AND business_account_id=$2 AND external_user_id=$3`, [destination.channel, destination.businessAccountId, destination.externalUserId]);
        if (conflict.rowCount)
            return 'rejected';
        const claimed = await client.query(`UPDATE channel_link_challenges SET state='claimed',destination_account_id=$2,destination_user_id=$3
          WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id`, [row.id, destination.businessAccountId, destination.externalUserId]);
        return claimed.rowCount ? 'claimed' : 'rejected';
    }
    async reviewLink(source: ChannelAddress, challengeId: string, transaction?: DatabaseClient) {
        return this.transact(transaction, async (client) => {
            const principal = await this.principal(client, source);
            const row = await this.pendingDestination(client, principal.id, challengeId);
            return { channel: row.target_channel, replacing: row.replace_identity_id !== null,
                maskedDestination: `••••${row.destination_user_id.split('@')[0]!.slice(-4)}`,
                confirmationDigest: this.reviewDigest(challengeId, row) };
        });
    }
    async confirmLink(source: ChannelAddress, challengeId: string, confirmationDigest: string, transaction?: DatabaseClient) {
        return this.transact(transaction, async (client) => {
            const principal = await this.principal(client, source);
            const row = await this.pendingDestination(client, principal.id, challengeId);
            if (confirmationDigest !== this.reviewDigest(challengeId, row))
                throw new ConflictError('CHANNEL_LINK_REVIEW_REQUIRED', 'Review the destination before confirming the link');
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify([row.target_channel, row.destination_account_id, row.destination_user_id])]);
            const conflict = await client.query(`SELECT 1 FROM expert_channel_identities WHERE
        (channel=$4 AND business_account_id=$1 AND external_user_id=$2)
        OR (expert_id=$3 AND channel=$4 AND active AND id IS DISTINCT FROM $5::uuid)`,
                [row.destination_account_id, row.destination_user_id, principal.expert_id, row.target_channel, row.replace_identity_id]);
            if (conflict.rowCount)
                throw new ConflictError('CHANNEL_IDENTITY_CONFLICT', 'The destination or account already has a channel identity');
            if (row.replace_identity_id) {
                // The expert lock serializes this with creation/acceptance. Historical destinations never move.
                if ((await client.query("SELECT 1 FROM calls WHERE expert_id=$1 AND status<>'closed' LIMIT 1", [principal.expert_id])).rowCount)
                    throw new ConflictError('CHANNEL_IDENTITY_IN_USE', 'Close existing consultations before replacing this identity');
                // Lock the destination before checking its outbox so a concurrent claim cannot slip past.
                await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 FOR UPDATE', [row.replace_identity_id]);
                if ((await client.query("SELECT 1 FROM channel_outbox WHERE identity_id=$1 AND state IN ('sending','delivery_unknown') LIMIT 1", [row.replace_identity_id])).rowCount)
                    throw new ConflictError('CHANNEL_SEND_RECONCILIATION_REQUIRED', 'Reconcile outstanding sends before replacing this identity');
                const old = await client.query(`UPDATE expert_channel_identities SET active=false
                  WHERE id=$1 AND expert_id=$2 AND channel=$3 AND active RETURNING id`, [row.replace_identity_id, principal.expert_id, row.target_channel]);
                if (!old.rowCount) throw new ConflictError('CHANNEL_REPLACEMENT_INVALID', 'The identity changed since review');
                await client.query(`UPDATE channel_outbox SET state='cancelled',failure_code='CHANNEL_IDENTITY_REPLACED'
                  WHERE identity_id=$1 AND state='pending'`, [row.replace_identity_id]);
                await client.query(`UPDATE channel_link_challenges SET state='revoked'
                  WHERE source_identity_id=$1 AND state IN ('pending','claimed')`, [row.replace_identity_id]);
            }
            let linked: { id: string };
            if (row.target_channel === 'telegram') {
                // The compatibility trigger creates the real Telegram identity. Never synthesize an ID.
                const updated = await client.query('UPDATE experts SET telegram_user_id=$2 WHERE id=$1 AND telegram_user_id IS NULL RETURNING id',
                    [principal.expert_id, row.destination_user_id]);
                if (!updated.rowCount) throw new ConflictError('CHANNEL_IDENTITY_CONFLICT', 'The account already has a Telegram identity');
                linked = (await client.query<{ id: string }>("SELECT id FROM expert_channel_identities WHERE expert_id=$1 AND channel='telegram' AND active", [principal.expert_id])).rows[0]!;
            } else linked = (await client.query<{
                id: string;
            }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
        VALUES($1,'whatsapp',$2,$3) RETURNING id`, [principal.expert_id, row.destination_account_id, row.destination_user_id])).rows[0]!;
            const consumed = await client.query(`UPDATE channel_link_challenges SET state='consumed'
              WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id`, [challengeId]);
            if (!consumed.rowCount)
                throw new ConflictError('CHANNEL_LINK_INVALID', 'The linking challenge expired before confirmation');
            await client.query(`INSERT INTO channel_identity_events(expert_id,source_identity_id,target_identity_id,kind,challenge_id)
              VALUES($1,$2,$3,$4,$5)`, [principal.expert_id, principal.id, linked.id, row.replace_identity_id ? 'replaced' : 'linked', challengeId]);
            // Linking never changes consent, preferred channel, profile, wallet, billing or open calls.
            return { identityId: linked.id };
        });
    }
    private transact<T>(client: DatabaseClient | undefined, operation: (client: DatabaseClient) => Promise<T>): Promise<T> {
        return client ? operation(client) : withTransaction(this.pool, operation);
    }
    async linkedChannels(source: ChannelAddress, transaction?: DatabaseClient) {
        return this.transact(transaction, async client => {
            const principal = await this.principal(client, source);
            const identities = await client.query<{ channel: string; external_user_id: string }>(
                'SELECT channel,external_user_id FROM expert_channel_identities WHERE expert_id=$1 AND active AND id<>$2 ORDER BY channel',
                [principal.expert_id, principal.id]);
            return identities.rows.map(row => ({ channel: row.channel,
                maskedDestination: `••••${row.external_user_id.split('@')[0]!.slice(-4)}` }));
        });
    }
    /** Authenticated expert action; preference only affects routing of future consultations. */
    async setPreference(source: ChannelAddress, channel: ChannelAddress['channel']) {
        return withTransaction(this.pool, async client => {
            const principal = await this.principal(client, source);
            const target = (await client.query<{ id: string }>('SELECT id FROM expert_channel_identities WHERE expert_id=$1 AND channel=$2 AND active', [principal.expert_id, channel])).rows[0];
            if (!target) throw new ConflictError('CHANNEL_IDENTITY_NOT_FOUND', 'Link and verify this channel before selecting it');
            const changed = await client.query('UPDATE experts SET preferred_channel=$2 WHERE id=$1 AND preferred_channel<>$2 RETURNING id', [principal.expert_id, channel]);
            if (changed.rowCount) await client.query(`INSERT INTO channel_identity_events(expert_id,source_identity_id,target_identity_id,kind)
              VALUES($1,$2,$3,'preferred')`, [principal.expert_id, principal.id, target.id]);
            return { preferredChannel: channel };
        });
    }
    private reviewDigest(challengeId: string, row: { target_channel: string; destination_account_id: string; destination_user_id: string; replace_identity_id: string | null }) {
        return digest(JSON.stringify([challengeId, row.target_channel, row.destination_account_id, row.destination_user_id, row.replace_identity_id]));
    }
    private async pendingDestination(client: DatabaseClient, sourceId: string, challengeId: string) {
        const row = (await client.query<{
            destination_account_id: string;
            destination_user_id: string;
            target_channel: string;
            replace_identity_id: string | null;
        }>(`SELECT destination_account_id,destination_user_id,target_channel,replace_identity_id
      FROM channel_link_challenges WHERE id=$1 AND source_identity_id=$2 AND state='claimed'
      AND attempts<=5 AND expires_at>clock_timestamp() FOR UPDATE`, [challengeId, sourceId])).rows[0];
        if (!row)
            throw new ConflictError('CHANNEL_LINK_INVALID', 'The linking challenge is unavailable or expired');
        return row;
    }
    private async principal(client: DatabaseClient, source: ChannelAddress) {
        if (!await this.validAddress(client, source))
            throw new NotFoundError('CHANNEL_IDENTITY_NOT_FOUND', 'An active authenticated channel identity is required');
        const row = (await client.query<{
            id: string;
            expert_id: string;
        }>(`SELECT i.id,i.expert_id FROM expert_channel_identities i
      JOIN experts e ON e.id=i.expert_id WHERE i.channel=$1 AND i.business_account_id=$2 AND i.external_user_id=$3
      AND i.active FOR UPDATE OF e,i`, [source.channel, source.businessAccountId, source.externalUserId])).rows[0];
        if (!row)
            throw new NotFoundError('CHANNEL_IDENTITY_NOT_FOUND', 'An active authenticated channel identity is required');
        return row;
    }
    private async validAddress(client: DatabaseClient, address: ChannelAddress) {
        if (address.channel === 'telegram') return address.businessAccountId === 'legacy' && /^[1-9][0-9]{0,15}$/.test(address.externalUserId);
        if (address.channel !== 'whatsapp') return false;
        if (!address.businessAccountId.startsWith('baileys:'))
            return /^[0-9]{1,32}$/.test(address.businessAccountId) && /^[0-9]{1,32}$/.test(address.externalUserId);
        try { if (individualJid(address.externalUserId) !== address.externalUserId) return false; }
        catch { return false; }
        return !!(await client.query('SELECT 1 FROM baileys_accounts WHERE namespace=$1', [address.businessAccountId])).rowCount;
    }
}
