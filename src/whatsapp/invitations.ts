import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ChannelOutbox, OutboxTerms } from '../channels/outbox.js';
import { AppError, ConflictError, NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import { authorizeInvestigation } from '../interactions/access.js';
import { digest, questionEnvelope, type PrivacyService } from '../interactions/privacy.js';
import { parseInput, saveInspection } from '../interactions/service.js';
import type { InboxRow } from './inbox.js';
import type { BaileysAccount } from './baileys/identity.js';
import { queueControlNotice } from './control-notices.js';
import { WHATSAPP_CONSENT_VERSION } from './participation.js';

export const invitationInputSchema = z.object({ requestId: z.string().uuid(), expertId: z.string().uuid(),
  investigationVersion: z.number().int().positive(), question: z.string().trim().min(1).max(3600) }).strict();
export const invitationInstructions = 'A new AskHuman consultation is available. Use Reply on this exact invitation and send ACCEPT to accept this unpaid consultation. No question is shared until all consultation gates pass. Send STOP to pause invitations.';
export const invitationText = (id: string, expires: Date) => `A new AskHuman consultation is available.\nReference: ${id}\nExpires: ${expires.toUTCString()}.\nUse Reply on this exact invitation and send ACCEPT to accept this unpaid consultation. No question is shared until all consultation gates pass. Send STOP to pause invitations.`;
interface Invitation {
  id: string; investigation_id: string; request_id: string; input_digest: string; identity_id: string; expert_id: string;
  investigation_version: number; question: string; question_digest: string; consent_event_id: string;
  inspection_id: string;
  state: 'pending' | 'accepted' | 'expired' | 'cancelled' | 'invalidated'; expires_at: Date;
}
const source = (id: string) => `whatsapp-invitation:${id}`;
/** Invitations reserve availability, never create calls, question messages or escrow. */
export class WhatsAppInvitationService {
  constructor(private readonly pool: DatabasePool, private readonly privacy: PrivacyService,
    private readonly transport?: () => { outbox: ChannelOutbox; account: BaileysAccount } | undefined) {}
  async create(investigationId: string, raw: unknown, token?: string) {
    const input = parseInput(invitationInputSchema, raw);
    const fingerprint = digest(JSON.stringify(input));
    return withTransaction(this.pool, async client => {
      const investigation = await authorizeInvestigation(client, investigationId, token, true);
      const existing = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE investigation_id=$1 AND request_id=$2', [investigationId, input.requestId])).rows[0];
      if (existing) {
        if (existing.input_digest !== fingerprint) throw new ConflictError('IDEMPOTENCY_CONFLICT', 'The invitation request already has different terms');
        await this.expire(client, existing);
        return this.view(client, existing.id);
      }
      const transport = this.transport?.();
      if (!transport) throw new ServiceUnavailableError('EXPERT_CHANNEL_UNAVAILABLE', 'The WhatsApp product runtime is unavailable');
      if (investigation.version !== input.investigationVersion || investigation.state !== 'active')
        throw new ConflictError('INVITATION_CONTEXT_CHANGED', 'Use the current active investigation version');
      await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [input.expertId]);
      const identity = (await client.query<{ id: string; consent_event_id: string }>(`SELECT i.id,p.id consent_event_id FROM expert_channel_identities i
        JOIN experts e ON e.id=i.expert_id JOIN LATERAL(SELECT id FROM whatsapp_participation_events
          WHERE identity_id=i.id AND kind='opt_in' AND policy=$3 ORDER BY created_at DESC,id DESC LIMIT 1) p ON true
        WHERE e.id=$1 AND e.preferred_channel='whatsapp' AND NOT e.charges AND i.active AND i.channel='whatsapp'
        AND i.business_account_id=$2 AND i.consent_version=$3 AND i.invitation_consent_at IS NOT NULL FOR UPDATE OF i`,
      [input.expertId, transport.account.namespace, WHATSAPP_CONSENT_VERSION])).rows[0];
      if (!identity) throw new ConflictError('WHATSAPP_PARTICIPATION_REQUIRED', 'The specialist must confirm free participation and current invitation consent on the selected WhatsApp account');
      const expiry = (await client.query<{ expires: Date }>(`SELECT LEAST(wait_until,clock_timestamp()+interval '10 minutes') expires
        FROM investigations WHERE id=$1 AND wait_until>clock_timestamp()`, [investigationId])).rows[0];
      if (!expiry) throw new ConflictError('INVESTIGATION_EXPIRED', 'The investigation wait deadline has passed');
      const id = randomUUID();
      const envelope = await this.questionBinding(client, id, investigationId, input.investigationVersion, identity.id, input.question, expiry.expires);
      const approval = await this.privacy.approveEnvelope(envelope, questionEnvelope(input.question));
      await saveInspection(client, approval, 'whatsapp_invitation_question', investigationId, undefined, envelope);
      try {
        await client.query(`INSERT INTO whatsapp_invitations(id,investigation_id,request_id,input_digest,identity_id,expert_id,
          investigation_version,question,question_digest,inspection_id,consent_event_id,expires_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`, [id, investigationId, input.requestId, fingerprint,
          identity.id, input.expertId, input.investigationVersion, input.question, digest(envelope), approval.id, identity.consent_event_id, expiry.expires]);
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505')
          throw new ConflictError('EXPERT_HAS_OPEN_WORK', 'The specialist already has an open consultation or invitation');
        throw error;
      }
      await transport.outbox.enqueueText({ identityId: identity.id, sourceKey: source(id), operationKey: source(id),
        purpose: 'notice', content: invitationText(id, expiry.expires) }, client);
      return this.view(client, id);
    });
  }
  async get(investigationId: string, invitationId: string, token?: string) {
    return withTransaction(this.pool, async client => {
      await authorizeInvestigation(client, investigationId, token, true);
      const row = await this.owned(client, investigationId, invitationId);
      await this.expire(client, row);
      return this.view(client, row.id);
    });
  }
  async cancel(investigationId: string, invitationId: string, token?: string) {
    return withTransaction(this.pool, async client => {
      await authorizeInvestigation(client, investigationId, token, true);
      const row = await this.owned(client, investigationId, invitationId);
      await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [row.expert_id]);
      await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 FOR UPDATE', [row.identity_id]);
      await this.close(client, row.id, 'cancelled');
      return this.view(client, row.id);
    });
  }
  /** Exact domain source/content gate. Generic arbitrary notices and questions stay closed. */
  async authorize(client: DatabaseClient, sourceKey: string, terms?: OutboxTerms) {
    const id = /^whatsapp-invitation:([a-f0-9-]{36})$/.exec(sourceKey)?.[1];
    if (!id) throw new ServiceUnavailableError('BAILEYS_DOMAIN_WORKFLOW_NOT_ENABLED', 'Only M3 invitation output is enabled');
    const row = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE id=$1', [id])).rows[0];
    if (!row || row.state !== 'pending' || !terms || terms.identityId !== row.identity_id || terms.purpose !== 'notice'
      || terms.content !== invitationText(row.id, row.expires_at) || !await this.gates(client, row))
      throw new ConflictError('WHATSAPP_INVITATION_INVALID', 'The invitation, consent or investigation terms changed');
    // Only these exact fixed words are free text. The opaque reference/deadline are
    // generated metadata; contextual review still sees and binds the entire envelope.
    return { sharedText: invitationInstructions };
  }
  async acceptReply(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    const row = (await client.query<Invitation>(`SELECT v.* FROM whatsapp_invitations v JOIN channel_outbox o ON o.source_key=$1||v.id::text
      JOIN expert_channel_identities i ON i.id=v.identity_id WHERE i.business_account_id=$2 AND i.external_user_id=$3
      AND o.identity_id=i.id AND o.external_message_id=$4 AND o.purpose='notice' AND o.state IN ('sending','accepted','delivery_unknown')`,
    ['whatsapp-invitation:', event.business_account_id, event.external_user_id, event.reply_to_external_id])).rows[0];
    if (!row) return false;
    const notice = (text: string) => queueControlNotice(client, event, text);
    if (event.content?.trim().toUpperCase() !== 'ACCEPT') {
      await notice('Use Reply on the exact invitation to send ACCEPT, or send STOP to pause invitations. Reading or replying with other text does not accept it.'); return true;
    }
    const own = (await client.query<{ account_jid: string }>('SELECT account_jid FROM baileys_accounts WHERE namespace=$1', [event.business_account_id])).rows[0];
    if (event.reply_author_jid !== own?.account_jid || event.reply_chat_jid !== event.external_user_id) return false;
    // Same investigation -> expert -> identity order as creation; STOP locks expert -> identity.
    await client.query('SELECT id FROM investigations WHERE id=$1 FOR UPDATE', [row.investigation_id]);
    await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [row.expert_id]);
    await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 FOR UPDATE', [row.identity_id]);
    const current = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE id=$1 FOR UPDATE', [row.id])).rows[0]!;
    if (current.state === 'accepted') { await notice('This invitation was already accepted. No duplicate consultation or payment was created.'); return true; }
    if (current.state !== 'pending' || !await this.gates(client, current)) {
      await this.close(client, current.id, 'invalidated');
      await notice('This invitation is unavailable, expired or its terms changed. No consultation or payment was created.'); return true;
    }
    const envelope = await this.questionBinding(client, current.id, current.investigation_id, current.investigation_version, current.identity_id, current.question, current.expires_at);
    await client.query('SAVEPOINT invitation_review');
    try {
      const approval = await this.privacy.approveEnvelope(envelope, questionEnvelope(current.question));
      await saveInspection(client, approval, 'whatsapp_invitation_acceptance', current.investigation_id, undefined, envelope);
      if (!await this.gates(client, current)) throw new ConflictError('WHATSAPP_INVITATION_INVALID', 'Invitation terms changed during inspection');
      await client.query(`UPDATE whatsapp_invitations SET state='accepted',accepted_event_id=$2,accepted_at=clock_timestamp(),inspection_id=$3 WHERE id=$1`,
        [current.id, event.id, approval.id]);
      await client.query('UPDATE channel_inbox_events SET reply_outbox_id=o.id FROM channel_outbox o WHERE channel_inbox_events.id=$1 AND o.source_key=$2', [event.id, source(current.id)]);
      await notice('Invitation accepted for the reviewed unpaid request. Availability is reserved until the invitation deadline. Question delivery is not enabled yet; no consultation, answer release or payment was created. STOP or CANCEL cancels the reservation.');
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await client.query('ROLLBACK TO SAVEPOINT invitation_review');
      await notice('Acceptance could not pass the current privacy or participation gates. No consultation or payment was created. Reply ACCEPT again only after the issue is resolved and before expiry.');
    }
    return true;
  }
  async cancelForIdentity(client: DatabaseClient, identityId: string) {
    await client.query(`UPDATE whatsapp_invitations SET state='cancelled' WHERE identity_id=$1 AND state IN ('pending','accepted')`, [identityId]);
    await client.query(`UPDATE channel_outbox SET state='cancelled',failure_code='PARTICIPATION_STOPPED'
      WHERE identity_id=$1 AND state='pending'`, [identityId]);
  }
  async sweep(): Promise<void> {
    // Process one bounded batch with the domain lock order; never dispatch revoked work.
    const rows = (await this.pool.query<Invitation>(`SELECT a.* FROM whatsapp_invitations a JOIN investigations v ON v.id=a.investigation_id
      JOIN experts e ON e.id=a.expert_id JOIN expert_channel_identities i ON i.id=a.identity_id
      WHERE a.state IN ('pending','accepted') AND (a.expires_at<=clock_timestamp() OR v.wait_until<=clock_timestamp()
        OR v.state<>'active' OR v.version<>a.investigation_version OR e.charges OR e.preferred_channel<>'whatsapp'
        OR NOT i.active OR i.consent_version IS DISTINCT FROM 'whatsapp-participation-1' OR i.invitation_consent_at IS NULL
        OR EXISTS(SELECT 1 FROM whatsapp_participation_events newer JOIN whatsapp_participation_events original
          ON original.id=a.consent_event_id WHERE newer.identity_id=i.id AND newer.kind IN ('opt_in','stop')
          AND newer.created_at>original.created_at))
      ORDER BY a.created_at,a.id LIMIT 50`)).rows;
    for (const row of rows) await withTransaction(this.pool, async client => {
      await client.query('SELECT id FROM investigations WHERE id=$1 FOR UPDATE', [row.investigation_id]);
      await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [row.expert_id]);
      await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 FOR UPDATE', [row.identity_id]);
      await this.expire(client, row);
    });
    await this.pool.query('DELETE FROM whatsapp_workflow_sessions WHERE expires_at<=clock_timestamp()');
  }
  private async gates(client: DatabaseClient, row: Invitation) {
    if (row.question_digest !== digest(await this.questionBinding(client, row.id, row.investigation_id, row.investigation_version, row.identity_id, row.question, row.expires_at))) return false;
    return !!(await client.query(`SELECT 1 FROM investigations v JOIN experts e ON e.id=$2
      JOIN expert_channel_identities i ON i.id=$3 AND i.expert_id=e.id
      JOIN whatsapp_participation_events p ON p.id=$5 AND p.identity_id=i.id AND p.kind='opt_in' AND p.policy=$6
      JOIN privacy_inspections q ON q.id=$7 AND q.digest=$8 AND q.content_digest=$8
        AND q.policy='consultation-1' AND q.investigation_id=v.id AND q.purpose IN ('whatsapp_invitation_question','whatsapp_invitation_acceptance')
      WHERE v.id=$1 AND v.state='active' AND v.version=$4 AND v.wait_until>clock_timestamp()
      AND $9::timestamptz>clock_timestamp() AND i.active AND i.channel='whatsapp' AND i.consent_version=$6
      AND i.invitation_consent_at IS NOT NULL AND NOT e.charges AND e.preferred_channel='whatsapp'
      AND NOT EXISTS(SELECT 1 FROM whatsapp_participation_events newer WHERE newer.identity_id=i.id
        AND newer.kind IN ('opt_in','stop') AND newer.created_at>p.created_at)
      AND NOT EXISTS(SELECT 1 FROM calls WHERE expert_id=e.id AND status<>'closed')
      AND (SELECT count(*) FROM messages m JOIN calls c ON c.id=m.call_id WHERE c.investigation_id=v.id AND m.author='user')
        + (SELECT count(*) FROM whatsapp_invitations a WHERE a.investigation_id=v.id AND a.state IN ('pending','accepted')
          AND a.expires_at>clock_timestamp()) <= v.max_rounds`,
    [row.investigation_id, row.expert_id, row.identity_id, row.investigation_version, row.consent_event_id,
      WHATSAPP_CONSENT_VERSION, row.inspection_id, row.question_digest, row.expires_at])).rowCount;
  }
  private async questionBinding(client: DatabaseClient, id: string, investigationId: string, version: number, identityId: string, question: string, expiresAt: Date) {
    const identity = (await client.query<{ channel: string; business_account_id: string; external_user_id: string }>(
      'SELECT channel,business_account_id,external_user_id FROM expert_channel_identities WHERE id=$1', [identityId])).rows[0];
    return JSON.stringify({ invitationId: id, investigationId, version, identityId, destination: identity, expiresAt: expiresAt.toISOString(), purpose: 'unpaid-consultation-question', content: questionEnvelope(question) });
  }
  private async owned(client: DatabaseClient, investigationId: string, id: string) {
    const row = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE id=$1 AND investigation_id=$2', [id, investigationId])).rows[0];
    if (!row) throw new NotFoundError('INVITATION_NOT_FOUND', 'Invitation not found');
    return row;
  }
  private async expire(client: DatabaseClient, row: Invitation) {
    const current = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE id=$1', [row.id])).rows[0]!;
    if (['pending','accepted'].includes(current.state) && !await this.gates(client, current))
      await this.close(client, current.id, (await client.query<{ expired: boolean }>('SELECT expires_at<=clock_timestamp() AS expired FROM whatsapp_invitations WHERE id=$1', [current.id])).rows[0]!.expired ? 'expired' : 'invalidated');
  }
  private async close(client: DatabaseClient, id: string, state: string) {
    await client.query(`UPDATE whatsapp_invitations SET state=$2 WHERE id=$1 AND state IN ('pending','accepted')`, [id, state]);
    await client.query(`UPDATE channel_outbox SET state='cancelled',failure_code='INVITATION_CLOSED' WHERE source_key=$1 AND state='pending'`, [source(id)]);
  }
  private async view(client: DatabaseClient, id: string) {
    const row = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE id=$1', [id])).rows[0]!;
    return { invitationId: row.id, status: row.state === 'pending' ? 'awaiting_expert_acceptance' : row.state,
      expiresAt: row.expires_at.toISOString(), consultationReady: false };
  }
}
