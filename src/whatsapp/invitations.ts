import { assertNoContactDetails } from '../interactions/contact-guard.js';
import { invitationCommand } from '../channels/interaction-command.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import type { ChannelOutboxQueue, OutboxTerms } from '../channels/outbox.js';
import { privacyDestination } from '../channels/privacy.js';
import { AppError, ConflictError, InputError, NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import { authorizeInvestigation } from '../interactions/access.js';
import { digest, questionEnvelope, renderQuestion, type PrivacyService } from '../interactions/privacy.js';
import { questionSchema, type QuestionInput } from '../interactions/schema.js';
import { parseInput, saveInspection } from '../interactions/service.js';
import type { InboxRow } from './inbox.js';
import type { BaileysAccount } from './baileys/identity.js';
import { queueControlNotice } from './control-notices.js';
import { WHATSAPP_CONSENT_VERSION } from './participation.js';

export const invitationInputSchema = z.object({ requestId: z.string().uuid(), expertId: z.string().uuid(),
  investigationVersion: z.number().int().positive(), summary: z.string().trim().min(1).max(140).refine(value => !/[\r\n]|[.!?]\s+\S/.test(value), 'Use one sentence for the invitation summary'), question: questionSchema, billing: z.enum(['free','paid']).optional() }).strict();
export const invitationInstructions = 'A new AskHuman consultation is available. Would you like to start a session? Send ACCEPT to start or DECLINE to decline. Send STOP to pause future invitations.';
export const paidInvitationInstructions = invitationInstructions.replace('A new AskHuman consultation','A new paid AskHuman consultation');
export const invitationText = (_id: string, _expires: Date, billing = 'free', language: InteractionLanguage = 'en', summary?: string | null) => (summary ? `${summary}\n\n` : '') + (language === 'pt-BR'
  ? `Uma nova consulta ${billing === 'paid' ? 'remunerada ' : ''}do AskHuman está disponível. Deseja iniciar uma sessão? Envie ACEITAR para iniciar ou RECUSAR para recusar. Envie PARAR para pausar futuros convites.`
  : billing === 'paid' ? paidInvitationInstructions : invitationInstructions);
interface Invitation {
  id: string; investigation_id: string; request_id: string; input_digest: string; identity_id: string; expert_id: string;
  investigation_version: number; question: string; question_digest: string; consent_event_id: string;
  inspection_id: string; summary: string | null;
  billing: 'free' | 'paid'; interaction_language: InteractionLanguage;
  state: 'pending' | 'accepted' | 'consumed' | 'expired' | 'cancelled' | 'invalidated'; expires_at: Date;
}
const source = (id: string) => `whatsapp-invitation:${id}`;
/**
 * The specialist's eligibility is decided once, in the database (migration 032): suspended, paused, without current consent,
 * with an incomplete profile, off the pinned account, or (free invitations) charging. A paid invitation applies the same rule
 * without the charges condition, because its billing mode is matched separately. Used at creation, at every later gate
 * (acceptance, dispatch, consumption) and by the sweep, so none of them restates the rule.
 */
const eligible = (expert: string, namespace: string, paid: string) =>
  `(CASE WHEN ${paid} THEN expert_can_participate(${expert}, ${namespace}) ELSE expert_is_eligible(${expert}, ${namespace}) END)`;
/** Invitations reserve availability, never create calls, question messages or escrow. */
export class WhatsAppInvitationService {
  constructor(private readonly pool: DatabasePool, private readonly privacy: PrivacyService,
    private readonly transport?: () => { outbox: ChannelOutboxQueue; account: BaileysAccount } | undefined, private readonly paidEnabled = false) {}
  async create(investigationId: string, raw: unknown, token?: string) {
    const parsed = parseInput(invitationInputSchema, raw);
    const input = {...parsed,question:renderQuestion(parsed.question)};
    assertNoContactDetails(input.summary);
    assertNoContactDetails(input.question);
    if (input.question.length>3600) throw new InputError('QUESTION_TOO_LONG','Shorten the invitation question to 3,600 rendered characters before submitting it');
    const fingerprint = digest(JSON.stringify(input));
    const billing = input.billing ?? 'free';
    if (billing === 'paid' && !this.paidEnabled) throw new ServiceUnavailableError('WHATSAPP_PAID_NOT_ENABLED','Paid WhatsApp invitations require explicit payment capability');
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
      const identity = (await client.query<{ id: string; consent_event_id: string; interaction_language: InteractionLanguage }>(`SELECT i.id,p.id consent_event_id,e.interaction_language FROM expert_channel_identities i
        JOIN experts e ON e.id=i.expert_id JOIN LATERAL(SELECT id FROM whatsapp_participation_events
          WHERE identity_id=i.id AND kind='opt_in' AND policy=$3 ORDER BY created_at DESC,id DESC LIMIT 1) p ON true
        WHERE e.id=$1 AND e.preferred_channel='whatsapp' AND e.charges=$4 AND i.active AND i.channel='whatsapp'
        AND i.business_account_id=$2 AND i.consent_version=$3 AND i.invitation_consent_at IS NOT NULL AND NOT EXISTS(SELECT 1 FROM whatsapp_operations p WHERE p.business_account_id=i.business_account_id AND NOT p.accepting_work)
        AND ${eligible('e.id', 'i.business_account_id', '$4::boolean')} FOR UPDATE OF i`,
      [input.expertId, transport.account.namespace, WHATSAPP_CONSENT_VERSION, billing === 'paid'])).rows[0];
      if (!identity) throw new ConflictError('WHATSAPP_PARTICIPATION_REQUIRED', 'The specialist must be eligible: not suspended or paused, with a complete profile, the selected billing mode and current invitation consent on the selected WhatsApp account');
      const deliveredQuestion = renderQuestion(parsed.question, identity.interaction_language);
      if (deliveredQuestion.length>3600) throw new InputError('QUESTION_TOO_LONG','Shorten the invitation question to 3,600 rendered characters before submitting it');
      const expiry = (await client.query<{ expires: Date }>(`SELECT LEAST(wait_until,clock_timestamp()+interval '10 minutes') expires
        FROM investigations WHERE id=$1 AND wait_until>clock_timestamp()`, [investigationId])).rows[0];
      if (!expiry) throw new ConflictError('INVESTIGATION_EXPIRED', 'The investigation wait deadline has passed');
      const id = randomUUID();
      const envelope = await this.questionBinding(client, id, investigationId, input.investigationVersion, identity.id, deliveredQuestion, expiry.expires, billing, identity.interaction_language);
      const approval = await this.privacy.approveEnvelope(envelope, questionEnvelope(deliveredQuestion, identity.interaction_language));
      await saveInspection(client, approval, 'whatsapp_invitation_question', investigationId, undefined, envelope);
      try {
        await client.query(`INSERT INTO whatsapp_invitations(id,investigation_id,request_id,input_digest,identity_id,expert_id,
          investigation_version,question,question_digest,inspection_id,consent_event_id,expires_at,billing,interaction_language,summary)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`, [id, investigationId, input.requestId, fingerprint,
          identity.id, input.expertId, input.investigationVersion, deliveredQuestion, digest(envelope), approval.id, identity.consent_event_id, expiry.expires, billing, identity.interaction_language, input.summary]);
      } catch (error) {
        if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505')
          throw new ConflictError('EXPERT_HAS_OPEN_WORK', 'The specialist already has an open consultation or invitation');
        throw error;
      }
      await transport.outbox.enqueueText({ identityId: identity.id, sourceKey: source(id), operationKey: source(id),
        purpose: 'notice', content: invitationText(id, expiry.expires,billing,identity.interaction_language,input.summary) }, client);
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
      || terms.content !== invitationText(row.id, row.expires_at,row.billing,row.interaction_language,row.summary) || !await this.gates(client, row))
      throw new ConflictError('WHATSAPP_INVITATION_INVALID', 'The invitation, consent or investigation terms changed');
    // The exact persisted summary and localized notice are checked against the queued text.
    // The outbox privacy boundary inspects and binds the full specialist-facing envelope.
    return { sharedText: invitationText(row.id,row.expires_at,row.billing,row.interaction_language,row.summary) };
  }
  async acceptReply(client: DatabaseClient, event: InboxRow): Promise<boolean> {
    const matches = (await client.query<Invitation>(`SELECT v.* FROM whatsapp_invitations v JOIN channel_outbox o ON o.source_key=$1||v.id::text
      JOIN expert_channel_identities i ON i.id=v.identity_id WHERE i.active AND i.business_account_id=$2 AND i.external_user_id=$3
      AND o.identity_id=i.id AND o.purpose='notice' AND o.state IN ('sending','accepted','delivery_unknown')
      AND date_trunc('milliseconds',o.claimed_at)<=$5 AND o.external_message_id IS NOT NULL
      AND (CASE WHEN $4::text IS NULL THEN v.state IN ('pending','accepted') AND v.expires_at>clock_timestamp() ELSE o.external_message_id=$4 END)`,
    ['whatsapp-invitation:', event.business_account_id, event.external_user_id, event.reply_to_external_id,event.received_at])).rows;
    if (matches.length !== 1) return false;
    const row=matches[0]!;
    const notice = (text: string) => queueControlNotice(client, event, text);
    const command=invitationCommand(event.content ?? '');
    if (command !== 'ACCEPT' && command !== 'DECLINE') {
      if (!event.reply_to_external_id) return false;
      await notice(row.interaction_language === 'pt-BR' ? 'Envie ACEITAR para iniciar esta sessão ou RECUSAR para recusar.' : 'Send ACCEPT to start this session, or DECLINE to decline.'); return true;
    }
    if (event.reply_to_external_id) {
      const own = (await client.query<{ account_jid: string }>('SELECT account_jid FROM baileys_accounts WHERE namespace=$1', [event.business_account_id])).rows[0];
      if (event.reply_author_jid !== own?.account_jid || event.reply_chat_jid !== event.external_user_id) return false;
    }
    // Same investigation -> expert -> identity order as creation; STOP locks expert -> identity.
    await client.query('SELECT id FROM investigations WHERE id=$1 FOR UPDATE', [row.investigation_id]);
    await client.query('SELECT id FROM experts WHERE id=$1 FOR UPDATE', [row.expert_id]);
    await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 FOR UPDATE', [row.identity_id]);
    const current = (await client.query<Invitation>('SELECT * FROM whatsapp_invitations WHERE id=$1 FOR UPDATE', [row.id])).rows[0]!;
    if (command === 'DECLINE' && ['pending','accepted'].includes(current.state)) {
      await this.close(client,current.id,'cancelled');
      await notice(row.interaction_language === 'pt-BR' ? 'Convite recusado. Você pode receber novas solicitações de consulta.' : 'Invitation declined. You can receive new consultation requests.');return true;
    }
    if (['accepted','consumed'].includes(current.state)) { await notice(row.interaction_language === 'pt-BR' ? 'Esta solicitação de sessão já foi aceita.' : 'This session request has already been accepted.'); return true; }
    if (current.state !== 'pending' || !await this.gates(client, current)) {
      await this.close(client, current.id, 'invalidated');
      await notice(row.interaction_language === 'pt-BR' ? 'Este convite não está mais disponível. Aguarde uma nova solicitação de consulta.' : 'This invitation is no longer available. Wait for a new consultation request.'); return true;
    }
    const envelope = await this.questionBinding(client, current.id, current.investigation_id, current.investigation_version, current.identity_id, current.question, current.expires_at,current.billing,current.interaction_language);
    await client.query('SAVEPOINT invitation_review');
    try {
      const approval = await this.privacy.approveEnvelope(envelope, questionEnvelope(current.question,current.interaction_language));
      await saveInspection(client, approval, 'whatsapp_invitation_acceptance', current.investigation_id, undefined, envelope);
      if (!await this.gates(client, current)) throw new ConflictError('WHATSAPP_INVITATION_INVALID', 'Invitation terms changed during inspection');
      await client.query(`UPDATE whatsapp_invitations SET state='accepted',accepted_event_id=$2,accepted_at=clock_timestamp(),inspection_id=$3 WHERE id=$1`,
        [current.id, event.id, approval.id]);
      await client.query('UPDATE channel_inbox_events SET reply_outbox_id=o.id FROM channel_outbox o WHERE channel_inbox_events.id=$1 AND o.source_key=$2', [event.id, source(current.id)]);
      await notice(row.interaction_language === 'pt-BR' ? 'Convite aceito. Sua sessão está reservada. A pergunta chegará quando estiver pronta. Envie RECUSAR se não puder continuar.' : 'Invitation accepted. Your session is reserved. The question will arrive when it is ready. Send DECLINE if you cannot continue.');
    } catch (error) {
      if (!(error instanceof AppError)) throw error;
      await client.query('ROLLBACK TO SAVEPOINT invitation_review');
      await notice(row.interaction_language === 'pt-BR' ? 'Não foi possível iniciar esta sessão. Sua aceitação não foi salva. Tente novamente mais tarde.' : 'This session could not start. Your acceptance was not saved. Please try again later.');
    }
    return true;
  }
  /** Called with investigation -> expert locks held, in the call-creation transaction. */
  async consume(client: DatabaseClient, investigationId: string | undefined, expertId: string, rawQuestion: QuestionInput, billing: 'free'|'paid') {
    const row = (await client.query<Invitation>(`SELECT * FROM whatsapp_invitations WHERE investigation_id=$1 AND expert_id=$2
      AND state='accepted' FOR UPDATE`,[investigationId,expertId])).rows[0];
    if (!row || row.question !== renderQuestion(rawQuestion,row.interaction_language) || row.billing !== billing || !await this.gates(client,row))
      throw new ConflictError('WHATSAPP_ACCEPTED_INVITATION_REQUIRED','Accept an unexpired invitation for this exact investigation, question and billing mode first');
    const envelope = await this.questionBinding(client,row.id,row.investigation_id,row.investigation_version,row.identity_id,row.question,row.expires_at,row.billing,row.interaction_language);
    const approval = await this.privacy.approveEnvelope(envelope,questionEnvelope(row.question,row.interaction_language));
    await saveInspection(client,approval,'whatsapp_invitation_consumption',investigationId,undefined,envelope);
    if (!await this.gates(client,row)) throw new ConflictError('WHATSAPP_INVITATION_INVALID','Invitation terms changed during inspection');
    await client.query("UPDATE whatsapp_invitations SET state='consumed' WHERE id=$1",[row.id]);
    return {identityId:row.identity_id,invitationId:row.id,interactionLanguage:row.interaction_language};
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
        OR v.state<>'active' OR v.version<>a.investigation_version OR e.charges<>(a.billing='paid') OR e.preferred_channel<>'whatsapp'
        OR NOT i.active OR i.consent_version IS DISTINCT FROM 'whatsapp-participation-1' OR i.invitation_consent_at IS NULL
        OR NOT ${eligible('e.id', 'i.business_account_id', "a.billing='paid'")}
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
    if (row.question_digest !== digest(await this.questionBinding(client, row.id, row.investigation_id, row.investigation_version, row.identity_id, row.question, row.expires_at,row.billing,row.interaction_language))) return false;
    return !!(await client.query(`SELECT 1 FROM investigations v JOIN experts e ON e.id=$2
      JOIN expert_channel_identities i ON i.id=$3 AND i.expert_id=e.id
      JOIN whatsapp_participation_events p ON p.id=$5 AND p.identity_id=i.id AND p.kind='opt_in' AND p.policy=$6
      JOIN privacy_inspections q ON q.id=$7 AND q.digest=$8 AND q.content_digest=$8
        AND q.policy=$11 AND q.investigation_id=v.id AND q.purpose IN ('whatsapp_invitation_question','whatsapp_invitation_acceptance')
      WHERE v.id=$1 AND v.state='active' AND v.version=$4 AND v.wait_until>clock_timestamp()
      AND $9::timestamptz>clock_timestamp() AND i.active AND i.channel='whatsapp' AND i.consent_version=$6
      AND i.invitation_consent_at IS NOT NULL AND e.charges=($10='paid') AND e.preferred_channel='whatsapp'
      AND NOT EXISTS(SELECT 1 FROM whatsapp_operations p WHERE p.business_account_id=i.business_account_id AND NOT p.accepting_work)
      AND ${eligible('e.id', 'i.business_account_id', "$10='paid'")}
      AND NOT EXISTS(SELECT 1 FROM whatsapp_participation_events newer WHERE newer.identity_id=i.id
        AND newer.kind IN ('opt_in','stop') AND newer.created_at>p.created_at)
      AND NOT EXISTS(SELECT 1 FROM calls WHERE expert_id=e.id AND status<>'closed')`,
    [row.investigation_id, row.expert_id, row.identity_id, row.investigation_version, row.consent_event_id,
      WHATSAPP_CONSENT_VERSION, row.inspection_id, row.question_digest, row.expires_at,row.billing,this.privacy.policyVersion])).rowCount;
  }
  private async questionBinding(client: DatabaseClient, id: string, investigationId: string, version: number, identityId: string, question: string, expiresAt: Date, billing = 'free', language: InteractionLanguage = 'en') {
    const identity = (await client.query<{ channel: string; business_account_id: string; external_user_id: string }>(
      'SELECT channel,business_account_id,external_user_id FROM expert_channel_identities WHERE id=$1', [identityId])).rows[0];
    if (!identity) throw new ConflictError('WHATSAPP_INVITATION_INVALID', 'The invitation destination is unavailable');
    const destinationBinding = privacyDestination({channel:'whatsapp',businessAccountId:identity.business_account_id,externalUserId:identity.external_user_id});
    return JSON.stringify({ invitationId: id, investigationId, version, identityId, destinationBinding, expiresAt: expiresAt.toISOString(), purpose: billing === 'paid' ? 'paid-consultation-question':'unpaid-consultation-question', content: questionEnvelope(question,language) });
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
    const call = (await client.query<{id:string}>('SELECT id FROM calls WHERE whatsapp_invitation_id=$1',[id])).rows[0];
    return { invitationId: row.id, status: row.state === 'pending' ? 'awaiting_expert_acceptance' : row.state,
      expiresAt: row.expires_at.toISOString(), consultationReady: row.state === 'accepted', billing: row.billing,
      interactionLanguage: row.interaction_language,
      ...(call ? {callId:call.id}:{}) };
  }
}
