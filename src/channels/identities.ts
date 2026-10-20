import { randomBytes } from 'node:crypto';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ConflictError, NotFoundError } from '../domain/errors.js';
import { digest } from '../interactions/privacy.js';
import type { ChannelAddress } from './transport.js';
/** Internal authenticated-provider boundary; never pass an address supplied by an API buyer.
 * Origin confirmation UX is intentionally left to M3. Codes are returned once, never persisted.
 */
export class ChannelIdentityService {
    constructor(private readonly pool: DatabasePool) { }
    async beginLink(source: ChannelAddress) {
        return withTransaction(this.pool, async (client) => {
            const principal = await this.principal(client, source);
            const code = randomBytes(24).toString('base64url');
            await client.query(`UPDATE channel_link_challenges SET state='revoked'
        WHERE source_identity_id=$1 AND state IN ('pending','claimed')`, [principal.id]);
            const row = (await client.query<{
                id: string;
                expires_at: Date;
            }>(`INSERT INTO channel_link_challenges(source_identity_id,code_hash)
        VALUES($1,$2) RETURNING id,expires_at`, [principal.id, digest(code)])).rows[0]!;
            return { challengeId: row.id, code, expiresAt: row.expires_at.toISOString() };
        });
    }
    /** Called inside the transaction processing a signature-authenticated inbox event. */
    async claimLink(client: DatabaseClient, destination: ChannelAddress, code: string): Promise<'claimed' | 'rejected'> {
        if (destination.channel !== 'whatsapp' || !/^[A-Za-z0-9_-]{32}$/.test(code))
            return 'rejected';
        return this.claimLinkHash(client, destination, digest(code));
    }
    async claimLinkHash(client: DatabaseClient, destination: ChannelAddress, codeHash: string): Promise<'claimed' | 'rejected'> {
        if (destination.channel !== 'whatsapp' || !/^[a-f0-9]{64}$/.test(codeHash))
            return 'rejected';
        const row = (await client.query<{
            id: string;
            state: string;
            attempts: number;
            valid: boolean;
            destination_account_id: string | null;
            destination_user_id: string | null;
        }>(`SELECT *,expires_at>clock_timestamp() valid FROM channel_link_challenges WHERE code_hash=$1 FOR UPDATE`, [codeHash])).rows[0];
        if (!row || !row.valid || row.attempts >= 5 || !['pending', 'claimed'].includes(row.state))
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
      WHERE channel='whatsapp' AND business_account_id=$1 AND external_user_id=$2`, [destination.businessAccountId, destination.externalUserId]);
        if (conflict.rowCount)
            return 'rejected';
        const claimed = await client.query(`UPDATE channel_link_challenges SET state='claimed',destination_account_id=$2,destination_user_id=$3
          WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id`, [row.id, destination.businessAccountId, destination.externalUserId]);
        return claimed.rowCount ? 'claimed' : 'rejected';
    }
    async reviewLink(source: ChannelAddress, challengeId: string) {
        return withTransaction(this.pool, async (client) => {
            const principal = await this.principal(client, source);
            const row = await this.pendingDestination(client, principal.id, challengeId);
            return { maskedDestination: `••••${row.destination_user_id.slice(-4)}`,
                confirmationDigest: digest(JSON.stringify([challengeId, row.destination_account_id, row.destination_user_id])) };
        });
    }
    async confirmLink(source: ChannelAddress, challengeId: string, confirmationDigest: string) {
        return withTransaction(this.pool, async (client) => {
            const principal = await this.principal(client, source);
            const row = await this.pendingDestination(client, principal.id, challengeId);
            if (confirmationDigest !== digest(JSON.stringify([challengeId, row.destination_account_id, row.destination_user_id])))
                throw new ConflictError('CHANNEL_LINK_REVIEW_REQUIRED', 'Review the destination before confirming the link');
            await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [JSON.stringify(['whatsapp', row.destination_account_id, row.destination_user_id])]);
            const conflict = await client.query(`SELECT 1 FROM expert_channel_identities WHERE
        (channel='whatsapp' AND business_account_id=$1 AND external_user_id=$2)
        OR (expert_id=$3 AND channel='whatsapp' AND active)`, [row.destination_account_id, row.destination_user_id, principal.expert_id]);
            if (conflict.rowCount)
                throw new ConflictError('CHANNEL_IDENTITY_CONFLICT', 'The destination or account already has a WhatsApp identity');
            const linked = (await client.query<{
                id: string;
            }>(`INSERT INTO expert_channel_identities(expert_id,channel,business_account_id,external_user_id)
        VALUES($1,'whatsapp',$2,$3) RETURNING id`, [principal.expert_id, row.destination_account_id, row.destination_user_id])).rows[0]!;
            const consumed = await client.query(`UPDATE channel_link_challenges SET state='consumed'
              WHERE id=$1 AND expires_at>clock_timestamp() RETURNING id`, [challengeId]);
            if (!consumed.rowCount)
                throw new ConflictError('CHANNEL_LINK_INVALID', 'The linking challenge expired before confirmation');
            // Linking never changes consent, preferred channel, profile, wallet, billing or open calls.
            return { identityId: linked.id };
        });
    }
    private async pendingDestination(client: DatabaseClient, sourceId: string, challengeId: string) {
        const row = (await client.query<{
            destination_account_id: string;
            destination_user_id: string;
        }>(`SELECT destination_account_id,destination_user_id
      FROM channel_link_challenges WHERE id=$1 AND source_identity_id=$2 AND state='claimed'
      AND attempts<=5 AND expires_at>clock_timestamp() FOR UPDATE`, [challengeId, sourceId])).rows[0];
        if (!row)
            throw new ConflictError('CHANNEL_LINK_INVALID', 'The linking challenge is unavailable or expired');
        return row;
    }
    private async principal(client: DatabaseClient, source: ChannelAddress) {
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
}
