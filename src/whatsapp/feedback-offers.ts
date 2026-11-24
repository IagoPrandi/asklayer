import { randomUUID } from 'node:crypto';
import { normalizeInteractionCommand } from '../channels/interaction-command.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import { withTransaction, type DatabaseClient, type DatabasePool } from '../db/pool.js';
import { AppError, ConflictError } from '../domain/errors.js';
import { assertNoContactDetails } from '../interactions/contact-guard.js';
import { ANSWER_IDENTITY_COLUMNS, answerIdentityOf, feedbackText, type AnswerIdentityRow } from '../interactions/feedback-text.js';
import { digest, type PrivacyService } from '../interactions/privacy.js';
import { feedbackInputSchema } from '../interactions/schema.js';
import { saveInspection } from '../interactions/service.js';
import type { BaileysAccount } from './baileys/identity.js';
import { queueControlNotice } from './control-notices.js';
import type { InboxRow } from './inbox.js';
import { WHATSAPP_CONSENT_VERSION } from './participation-notice.js';

const sourcePrefix = 'whatsapp-notice:feedback-offer:';
const offerNotice = "'whatsapp-notice:session-ended:'||c.id::text";
const dimensions = ['relevance', 'completeness', 'clarity', 'usefulness'] as const;
const specialistAssessment = feedbackInputSchema.pick({ criteria: true, specialistComment: true }).required().strip();

export function feedbackChoice(content: string) {
  const command = normalizeInteractionCommand(content);
  if (command === 'SIM' || command === 'YES') return 'accepted';
  if (command === 'NAO' || command === 'NO') return 'declined';
  return undefined;
}

export async function hasAnnouncedFeedbackOffer(client: DatabaseClient, namespace: string, sender: string) {
  return !!(await client.query(`SELECT 1 FROM whatsapp_feedback_offers f JOIN calls c ON c.id=f.call_id
    JOIN expert_channel_identities i ON i.id=c.channel_identity_id
    JOIN channel_outbox o ON o.source_key=${offerNotice} AND o.identity_id=i.id
    WHERE f.choice IS NULL AND i.channel='whatsapp' AND i.active AND i.business_account_id=$1 AND i.external_user_id=$2
      AND o.external_message_id IS NOT NULL AND o.state IN ('sending','accepted','delivery_unknown') LIMIT 1`, [namespace, sender])).rowCount;
}

export async function processFeedbackReply(client: DatabaseClient, account: BaileysAccount, event: InboxRow,
  identity: { id: string; interaction_language: InteractionLanguage }) {
  const choice = feedbackChoice(event.content ?? '');
  if (!choice) return false;
  if (event.reply_to_external_id && (event.reply_author_jid !== account.accountJid || event.reply_chat_jid !== event.external_user_id))
    return false;

  if (!event.reply_to_external_id) {
    if (!await hasAnnouncedFeedbackOffer(client, account.namespace, event.external_user_id)) return false;
    // New invitations and outbox claims for this destination serialize on its identity.
    await client.query('SAVEPOINT loose_feedback_choice');
    await client.query('SELECT id FROM expert_channel_identities WHERE id=$1 FOR UPDATE', [identity.id]);
  }
  const offers = (await client.query<{ call_id: string; outbox_id: string | null; announced: boolean | null; choice: string | null }>(
    `SELECT f.call_id,f.choice,o.id outbox_id,
      o.external_message_id IS NOT NULL AND o.state IN ('sending','accepted','delivery_unknown')
        AND date_trunc('milliseconds',o.claimed_at)<=$3 announced
    FROM whatsapp_feedback_offers f JOIN calls c ON c.id=f.call_id
    JOIN expert_channel_identities i ON i.id=c.channel_identity_id
    LEFT JOIN channel_outbox o ON o.source_key=${offerNotice} AND o.identity_id=i.id
    WHERE i.id=$1 AND i.active AND i.channel='whatsapp' AND i.business_account_id=$4 AND i.external_user_id=$5
      AND (CASE WHEN $2::text IS NULL THEN f.choice IS NULL ELSE o.external_message_id=$2 END)
    ORDER BY announced DESC NULLS LAST,f.call_id LIMIT 2`, [identity.id, event.reply_to_external_id, event.received_at, account.namespace, event.external_user_id])).rows;
  const offer = offers[0];
  if (event.reply_to_external_id) {
    if (!offer) return false;
    if (!offer.announced || offer.choice) return true;
  } else {
    if (!offers.some(row => row.announced)) {
      // Restore normal invitation lock order when an event predates the offer claim.
      await client.query('ROLLBACK TO SAVEPOINT loose_feedback_choice');
      await client.query('RELEASE SAVEPOINT loose_feedback_choice');
      return false;
    }
    await client.query('RELEASE SAVEPOINT loose_feedback_choice');
    const concurrent = await client.query<{ present: boolean }>(`SELECT
      EXISTS(SELECT 1 FROM calls WHERE channel_identity_id=$1 AND status<>'closed')
      OR EXISTS(SELECT 1 FROM whatsapp_invitations WHERE identity_id=$1
        AND state IN ('pending','accepted') AND expires_at>clock_timestamp()) AS present`, [identity.id]);
    if (offers.length !== 1 || concurrent.rows[0]?.present) {
      await queueControlNotice(client, event, identity.interaction_language === 'pt-BR'
        ? 'Responda diretamente ao aviso de feedback com SIM ou NÃO. Para um convite, use ACEITAR ou RECUSAR. Para uma resposta da sessão, use ENVIAR ou EDITAR.'
        : 'Reply directly to the feedback offer with YES or NO. For an invitation, use ACCEPT or DECLINE. For a session answer, use ENVIAR to send or EDITAR to edit.');
      return true;
    }
  }
  await client.query(`UPDATE whatsapp_feedback_offers SET choice=$2,decided_at=clock_timestamp(),decision_event_id=$3
    WHERE call_id=$1 AND choice IS NULL`, [offer!.call_id, choice, event.id]);
  await client.query('UPDATE channel_inbox_events SET reply_outbox_id=$2 WHERE id=$1', [event.id, offer!.outbox_id]);
  return true;
}

interface Candidate extends AnswerIdentityRow {
  call_id: string;
  identity_id: string;
  investigation_id: string;
  interaction_language: InteractionLanguage;
  source_key: string;
  feedback_id: string;
  assessment: unknown;
}

function contentFor(candidate: Pick<Candidate, 'assessment' | 'interaction_language' | keyof AnswerIdentityRow>) {
  const parsed = specialistAssessment.safeParse(candidate.assessment);
  if (!parsed.success) throw new ConflictError('WHATSAPP_FEEDBACK_INVALID', 'The specialist feedback is unavailable');
  const { criteria, specialistComment } = parsed.data;
  const content = feedbackText(criteria, [...dimensions], specialistComment, candidate.interaction_language, answerIdentityOf(candidate));
  assertNoContactDetails(content);
  return { content, specialistComment };
}

/** Read the exact signed-off answer version again at enqueue and dispatch. */
export async function authorizeOfferFeedback(client: DatabaseClient, source: string, content: string) {
  const feedback = (await client.query<Pick<Candidate, 'assessment' | 'interaction_language' | keyof AnswerIdentityRow>>(`
    SELECT f.assessment,c.interaction_language,${ANSWER_IDENTITY_COLUMNS} FROM whatsapp_consultation_outputs w
    JOIN feedback_deliveries d ON d.id=w.feedback_id
    JOIN answer_feedback f ON f.id=d.feedback_id
    JOIN messages m ON m.id=f.answer_id AND m.call_id=w.call_id AND m.version=f.answer_version
    JOIN calls c ON c.id=m.call_id AND c.investigation_id=f.investigation_id
    JOIN whatsapp_feedback_offers offer ON offer.call_id=c.id
    WHERE w.source_key=$1 AND w.source_key=$2||m.id::text||':'||m.version::text
      AND offer.choice='accepted' AND c.status='closed' AND f.origin='agent'
      AND m.author='expert' AND m.release_status IN ('not_required','released')
      AND d.state='pending' AND d.content=$3`, [source, sourcePrefix, content])).rows[0];
  if (!feedback || contentFor(feedback).content !== content)
    throw new ConflictError('WHATSAPP_FEEDBACK_CHANGED', 'Shared feedback terms changed');
  return { sharedText: content };
}

export function isOfferFeedback(source: string) {
  return source.startsWith(sourcePrefix);
}

/** Project only accepted offers. Do not store unchecked comments in transport rows. */
export async function queueAcceptedFeedback(pool: DatabasePool, namespace: string, privacy: PrivacyService,
  enqueue: (client: DatabaseClient, candidate: Candidate, content: string, deliveryId: string) => Promise<void>) {
  await withTransaction(pool, async client => {
    const ready = (await client.query<Candidate>(`SELECT c.id call_id,c.investigation_id,c.interaction_language,
        i.id identity_id, $3||m.id::text||':'||m.version::text source_key, f.id feedback_id, f.assessment,${ANSWER_IDENTITY_COLUMNS}
      FROM whatsapp_feedback_offers offer
      JOIN calls c ON c.id=offer.call_id
      JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      JOIN messages m ON m.call_id=c.id AND m.author='expert' AND m.release_status IN ('not_required','released')
      JOIN LATERAL(SELECT id,assessment FROM answer_feedback
        WHERE answer_id=m.id AND answer_version=m.version AND investigation_id=c.investigation_id AND origin='agent'
        ORDER BY version DESC LIMIT 1) f ON true
      LEFT JOIN whatsapp_consultation_outputs w ON w.source_key=$3||m.id::text||':'||m.version::text
      WHERE offer.choice='accepted' AND c.status='closed' AND i.channel='whatsapp' AND i.active
        AND i.business_account_id=$1 AND i.consent_version=$2 AND i.invitation_consent_at IS NOT NULL
        AND NULLIF(btrim(f.assessment->>'specialistComment'),'') IS NOT NULL
        AND w.feedback_id IS NULL AND (w.feedback_retry_at IS NULL OR w.feedback_retry_at<=clock_timestamp())
      ORDER BY COALESCE(w.feedback_retry_at,offer.decided_at),m.created_at,m.id LIMIT 20 FOR UPDATE OF offer SKIP LOCKED`,
    [namespace, WHATSAPP_CONSENT_VERSION, sourcePrefix])).rows;

    for (const candidate of ready) {
      // The selection snapshot may predate a previous worker committing this output.
      const existing = await client.query('SELECT 1 FROM whatsapp_consultation_outputs WHERE source_key=$1 AND feedback_id IS NOT NULL',
        [candidate.source_key]);
      if (existing.rowCount) continue;
      await client.query('SAVEPOINT feedback_offer_dispatch');
      try {
        const { content } = contentFor(candidate);
        const approval = await privacy.approveEnvelope(content, content);
        await saveInspection(client, approval, 'whatsapp_offered_feedback', candidate.investigation_id);
        const deliveryId = randomUUID();
        await client.query(`INSERT INTO feedback_deliveries(id,feedback_id,request_id,input_hash,content,inspection_id)
          VALUES($1,$2,$1,$3,$4,$5)`, [deliveryId, candidate.feedback_id, digest(content), content, approval.id]);
        await client.query('DELETE FROM whatsapp_consultation_outputs WHERE source_key=$1 AND feedback_id IS NULL', [candidate.source_key]);
        await enqueue(client, candidate, content, deliveryId);
        // channel_outbox.created_at defaults to the transaction start, so the feedbacks of one consultation would tie and be
        // delivered by random id. A real clock reading, taken in the order of the answers, makes the claim (created_at, id) follow it.
        await client.query('UPDATE channel_outbox SET created_at=clock_timestamp() WHERE source_key=$1', [candidate.source_key]);
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        await client.query('ROLLBACK TO SAVEPOINT feedback_offer_dispatch');
        await client.query(`INSERT INTO whatsapp_consultation_outputs(source_key,call_id,content_digest,blocked_reason,feedback_retry_at)
          VALUES($1,$2,$3,$4,clock_timestamp()+interval '30 seconds') ON CONFLICT(source_key) DO UPDATE
          SET blocked_reason=EXCLUDED.blocked_reason,feedback_retry_at=EXCLUDED.feedback_retry_at`,
        [candidate.source_key, candidate.call_id, digest(''), error.code]);
      }
      await client.query('RELEASE SAVEPOINT feedback_offer_dispatch');
    }
  });
}
