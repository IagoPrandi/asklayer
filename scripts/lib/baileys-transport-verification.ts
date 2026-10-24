import { randomBytes } from 'node:crypto';
import { withTransaction, type DatabaseClient, type DatabasePool } from '../../src/db/pool.js';
import { channelTextEnvelope } from '../../src/channels/outbox.js';
import { digest, PrivacyService, type PrivacyVerdict } from '../../src/interactions/privacy.js';
import type { WhatsAppEvent } from '../../src/whatsapp/events.js';
import type { InboxRow, WhatsAppInboxExtension } from '../../src/whatsapp/inbox.js';
import { individualJid, type BaileysAccount } from '../../src/whatsapp/baileys/identity.js';

export const VERIFICATION_TEXT = 'AskHuman transport verification. This is a single technical test, not a consultation. Reply to this exact message with: VERIFIED';
export const VERIFICATION_TERMS = 'The second WhatsApp account agrees to one fixed technical message and to recording its sender identity, Reply and delivery/read evidence in an isolated local test database. No consultation, invitation subscription or payment is created.';
interface Run { id: string; participant_jid: string | null; identity_id: string | null; state: string; expires_at: Date; reviewed_digest: string | null }

/** Diagnostic fixture only. Never instantiated by the application or used to merge existing experts. */
export class BaileysTransportVerification implements WhatsAppInboxExtension {
  constructor(private readonly pool: DatabasePool, readonly account: BaileysAccount) {}
  async initialize(): Promise<void> {
    const name = (await this.pool.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name;
    if (!name?.endsWith('_test')) throw new Error('BAILEYS_VERIFICATION_DATABASE_REQUIRED');
    await this.pool.query(`CREATE SCHEMA IF NOT EXISTS askhuman_transport_verification;
      CREATE TABLE IF NOT EXISTS askhuman_transport_verification.runs(
        id uuid PRIMARY KEY DEFAULT gen_random_uuid(), namespace text NOT NULL,
        code_hash text NOT NULL UNIQUE, participant_jid text, identity_id uuid REFERENCES expert_channel_identities(id),
        state text NOT NULL DEFAULT 'awaiting_claim' CHECK(state IN ('awaiting_claim','claimed','confirmed','approved','cancelled')),
        reviewed_digest text, expires_at timestamptz NOT NULL DEFAULT now()+interval '20 minutes',
        created_at timestamptz NOT NULL DEFAULT now());
      ALTER TABLE askhuman_transport_verification.runs DROP CONSTRAINT IF EXISTS runs_namespace_fkey`);
  }
  async begin() {
    const code = randomBytes(24).toString('base64url');
    const run = await withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`verification:${this.account.namespace}`]);
      if (!(await client.query('SELECT 1 FROM baileys_accounts WHERE namespace=$1 AND account_jid=$2',
        [this.account.namespace, this.account.accountJid])).rowCount) throw new Error('BAILEYS_ACCOUNT_CHANGED');
      if ((await client.query(`SELECT 1 FROM askhuman_transport_verification.runs WHERE namespace=$1
        AND state IN ('confirmed','approved')`, [this.account.namespace])).rowCount)
        throw new Error('BAILEYS_VERIFICATION_ALREADY_CONFIRMED');
      await client.query(`UPDATE askhuman_transport_verification.runs SET state='cancelled'
        WHERE namespace=$1 AND state IN ('awaiting_claim','claimed')`, [this.account.namespace]);
      return (await client.query<Run>(`INSERT INTO askhuman_transport_verification.runs(namespace,code_hash)
        VALUES($1,$2) RETURNING *`, [this.account.namespace, digest(code)])).rows[0]!;
    });
    return { runId: run.id, message: `LINK ${code}`, terms: VERIFICATION_TERMS, expiresAt: run.expires_at.toISOString() };
  }
  async admit(client: DatabaseClient, event: WhatsAppEvent): Promise<'allow' | 'ignore' | 'default'> {
    if (event.kind !== 'text') return 'default';
    if (event.userId === this.account.accountJid) return 'ignore';
    const code = !event.replyTo && /^LINK\s+([A-Za-z0-9_-]{32})$/.exec(event.content?.trim() ?? '');
    if (code) {
      const row = await client.query(`SELECT 1 FROM askhuman_transport_verification.runs
        WHERE namespace=$1 AND code_hash=$2 AND state IN ('awaiting_claim','claimed') AND expires_at>clock_timestamp()
        AND (participant_jid IS NULL OR participant_jid=$3)`, [this.account.namespace, digest(code[1]!), event.userId]);
      return row.rowCount ? 'allow' : 'ignore';
    }
    if (event.content?.trim() !== 'VERIFIED') return 'ignore';
    return (await client.query(`SELECT 1 FROM askhuman_transport_verification.runs WHERE namespace=$1
      AND participant_jid=$2 AND state='approved' AND expires_at>clock_timestamp()`,
    [this.account.namespace, event.userId])).rowCount ? 'allow' : 'ignore';
  }
  async process(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    if (!event.link_code_hash) return false;
    const result = await client.query(`UPDATE askhuman_transport_verification.runs SET participant_jid=$3,state='claimed'
      WHERE namespace=$1 AND code_hash=$2 AND state IN ('awaiting_claim','claimed') AND expires_at>clock_timestamp()
      AND (participant_jid IS NULL OR participant_jid=$3) RETURNING id`,
    [this.account.namespace, event.link_code_hash, event.external_user_id]);
    return !!result.rowCount;
  }
  async confirm(runId: string): Promise<void> {
    await withTransaction(this.pool, async client => {
      const row = await this.run(client, runId);
      if (row.state !== 'claimed' || !row.participant_jid) throw new Error('BAILEYS_VERIFICATION_CLAIM_REQUIRED');
      individualJid(row.participant_jid);
      if ((await client.query(`SELECT 1 FROM expert_channel_identities WHERE channel='whatsapp'
        AND business_account_id=$1 AND external_user_id=$2`, [this.account.namespace, row.participant_jid])).rowCount)
        throw new Error('BAILEYS_VERIFICATION_EXISTING_IDENTITY');
      // Explicitly labelled test fixture, not an impersonated specialist registration or Telegram ID.
      const expert = (await client.query<{ id: string }>(`INSERT INTO experts(name,specialty,preferred_channel)
        VALUES('Transport verification fixture','Transport verification','whatsapp') RETURNING id`)).rows[0]!;
      const identity = (await client.query<{ id: string }>(`INSERT INTO expert_channel_identities
        (expert_id,channel,business_account_id,external_user_id,invitation_consent_at,consent_version)
        VALUES($1,'whatsapp',$2,$3,clock_timestamp(),'transport-verification-only-1') RETURNING id`,
      [expert.id, this.account.namespace, row.participant_jid])).rows[0]!;
      await client.query(`UPDATE askhuman_transport_verification.runs SET identity_id=$2,state='confirmed' WHERE id=$1`, [row.id, identity.id]);
    });
  }
  async review(runId: string) {
    return withTransaction(this.pool, async client => {
      const row = await this.run(client, runId);
      if (!['confirmed','approved'].includes(row.state) || !row.identity_id || !row.participant_jid)
        throw new Error('BAILEYS_VERIFICATION_CONFIRMATION_REQUIRED');
      const input = this.input(row);
      const envelope = channelTextEnvelope(input, { channel: 'whatsapp', businessAccountId: this.account.namespace, externalUserId: row.participant_jid });
      return { envelope, reviewDigest: digest(envelope), content: VERIFICATION_TEXT };
    });
  }
  async approve(runId: string, reviewDigest: string) {
    const reviewed = await this.review(runId);
    if (reviewed.reviewDigest !== reviewDigest) throw new Error('BAILEYS_VERIFICATION_REVIEW_CHANGED');
    await this.pool.query(`UPDATE askhuman_transport_verification.runs SET reviewed_digest=$2,state='approved'
      WHERE id=$1 AND namespace=$3 AND state IN ('confirmed','approved') AND expires_at>clock_timestamp()`,
    [runId, reviewDigest, this.account.namespace]);
    return withTransaction(this.pool, async client => {
      const row = await this.run(client, runId);
      if (row.state !== 'approved') throw new Error('BAILEYS_VERIFICATION_APPROVAL_REQUIRED');
      return this.input(row);
    });
  }
  readonly authorize = async (client: DatabaseClient, sourceKey: string): Promise<void> => {
    const row = await this.run(client, sourceKey);
    if (row.state !== 'approved' || !row.reviewed_digest) throw new Error('BAILEYS_VERIFICATION_APPROVAL_REQUIRED');
  };
  async inspectReviewedEnvelope(envelope: string): Promise<PrivacyVerdict> {
    const found = await this.pool.query(`SELECT 1 FROM askhuman_transport_verification.runs
      WHERE namespace=$1 AND reviewed_digest=$2 AND state='approved' AND expires_at>clock_timestamp()`,
    [this.account.namespace, digest(envelope)]);
    return found.rowCount ? { status: 'approved', reasons: [] } : { status: 'review_required', reasons: ['uncertain'] };
  }
  async status() {
    const result = await this.pool.query<Run & { send_state: string | null; provider_status: string | null;
      provider_failed: boolean | null; reply_mapped: boolean; delivered: boolean; read: boolean }>(`SELECT r.*,o.state send_state,o.provider_status,o.provider_failed,
      EXISTS(SELECT 1 FROM channel_inbox_events e WHERE e.reply_outbox_id=o.id AND e.content='VERIFIED') reply_mapped,
      EXISTS(SELECT 1 FROM channel_delivery_evidence d WHERE d.outbox_id=o.id AND d.status='delivered') delivered,
      EXISTS(SELECT 1 FROM channel_delivery_evidence d WHERE d.outbox_id=o.id AND d.status='read') read
      FROM askhuman_transport_verification.runs r LEFT JOIN channel_outbox o ON o.source_key=r.id::text
      WHERE r.namespace=$1 AND r.state<>'cancelled' ORDER BY r.created_at DESC LIMIT 1`, [this.account.namespace]);
    const row = result.rows[0];
    return row ? { runId: row.id, state: row.state, expiresAt: row.expires_at.toISOString(),
      maskedParticipant: row.participant_jid ? `••••${row.participant_jid.split('@')[0]!.slice(-4)}` : null,
      participantJidKind: row.participant_jid?.endsWith('@lid') ? 'lid' : row.participant_jid ? 'pn' : null,
      sendState: row.send_state, providerStatus: row.provider_status, providerFailed: row.provider_failed,
      replyMapped: row.reply_mapped, delivered: row.delivered, read: row.read,
      expired: row.expires_at.getTime() <= Date.now(), crossChannelLinkVerified: false } : null;
  }
  private async run(client: DatabaseClient, id: string): Promise<Run> {
    if (!/^[a-f0-9-]{36}$/.test(id)) throw new Error('BAILEYS_VERIFICATION_RUN_INVALID');
    const row = (await client.query<Run>(`SELECT * FROM askhuman_transport_verification.runs
      WHERE id=$1 AND namespace=$2 AND expires_at>clock_timestamp() FOR UPDATE`, [id, this.account.namespace])).rows[0];
    if (!row) throw new Error('BAILEYS_VERIFICATION_RUN_EXPIRED');
    return row;
  }
  private input(row: Run) {
    if (!row.identity_id) throw new Error('BAILEYS_VERIFICATION_CONFIRMATION_REQUIRED');
    return { identityId: row.identity_id, sourceKey: row.id, operationKey: `transport-verification:${row.id}`,
      purpose: 'question' as const, content: VERIFICATION_TEXT };
  }
}

/** Explicit authorized-operator review of the diagnostic envelope; distinct from product native review. */
export class OperatorReviewedVerificationPrivacy extends PrivacyService {
  constructor(service: BaileysTransportVerification) { super({ inspect: text => service.inspectReviewedEnvelope(text) }); }
  override async approveEnvelope(envelope: string, sharedText: string) {
    const approval = await super.approveEnvelope(envelope, sharedText);
    return { ...approval, policy: 'transport-verification-operator-review-1' };
  }
}
