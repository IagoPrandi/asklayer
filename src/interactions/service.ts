import { isWhatsAppCall, queueConsultationNotice, type WhatsAppConsultationService } from '../whatsapp/consultations.js';
import { z } from 'zod';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import { telegramCallDestination } from '../channels/legacy-telegram.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { AppError, ConflictError, InputError, NotFoundError } from '../domain/errors.js';
import type { ExpertMessenger } from '../telegram/client.js';
import { authorizeInvestigation, ownerHash } from './access.js';
import { presentReport, reportSourceIds, releasedReportSources } from './report.js';
import {
  digest,
  type PrivacyService,
  type PrivacyApproval,
} from './privacy.js';
import {
  feedbackInputSchema,
  investigationInputSchema,
  investigationUpdateSchema,
  investigationReportSchema,
  shareFeedbackSchema,
} from './schema.js';

type FeedbackCriteria = z.infer<typeof feedbackInputSchema>['criteria'];
const hasAgentFeedback = `EXISTS(SELECT 1 FROM answer_feedback f
  WHERE f.investigation_id=c.investigation_id AND f.answer_id=m.id AND f.answer_version=m.version AND f.origin='agent')`;
const portugueseCriteria: Record<keyof FeedbackCriteria, string> = {
  relevance: 'Relevância', completeness: 'Completude', clarity: 'Clareza', usefulness: 'Utilidade',
};
const portugueseAssessment: Record<FeedbackCriteria[keyof FeedbackCriteria], string> = {
  met: 'Atendido', partially_met: 'Parcialmente atendido', not_met: 'Não atendido', not_assessed: 'Não avaliado',
};

export function parseInput<T>(schema: z.ZodType<T>, raw: unknown): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success)
    throw new InputError(
      'INTERACTION_INPUT_INVALID',
      'The interaction payload is invalid',
    );
  return parsed.data;
}
export async function saveInspection(
  client: DatabaseClient,
  approval: PrivacyApproval,
  purpose: string,
  investigationId?: string,
  messageId?: string,
  boundContent?: string,
) {
  await client.query(
    `INSERT INTO privacy_inspections(id,policy,digest,purpose,investigation_id,message_id,content_digest) VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [
      approval.id,
      approval.policy,
      approval.digest,
      purpose,
      investigationId ?? null,
      messageId ?? null,
      boundContent === undefined ? null : digest(boundContent),
    ],
  );
}

export class InteractionService {
  constructor(
    private readonly pool: DatabasePool,
    private readonly privacy: PrivacyService,
    private readonly messenger: ExpertMessenger,
    private readonly whatsapp?: () => WhatsAppConsultationService | undefined,
    private readonly options: { freePrivacy?: boolean; requireCompletionFeedback?: boolean } = {},
  ) {}

  async create(raw: unknown, token?: string) {
    const hash = ownerHash(token);
    const input = parseInput(investigationInputSchema, raw);
    const fingerprint = digest(JSON.stringify(input));
    const approval = await this.privacy.approve(
      JSON.stringify({
        objective: input.objective,
        deliverable: input.deliverable,
        plan: input.plan,
        completionCriteria: input.completionCriteria,
      }),
    );
    return withTransaction(this.pool, async (client) => {
      await client.query(
        'SELECT pg_advisory_xact_lock(1984021117,hashtext($1))',
        [hash],
      );
      const replay = (
        await client.query<{ id: string; input_hash: string; max_rounds: number }>(
          'SELECT id,input_hash,max_rounds FROM investigations WHERE owner_hash=$1 AND request_id=$2',
          [hash, input.requestId],
        )
      ).rows[0];
      if (replay) {
        const { maxWaitSeconds, ...legacyFields } = input;
        const legacyFingerprint = digest(JSON.stringify({ ...legacyFields, maxRounds: replay.max_rounds, maxWaitSeconds }));
        if (replay.input_hash !== fingerprint && replay.input_hash !== legacyFingerprint)
          throw new ConflictError(
            'IDEMPOTENCY_CONFLICT',
            'Request ID already has different investigation terms',
          );
        return this.detail(client, replay.id, token);
      }
      const dossier = {
        deliverable: input.deliverable,
        plan: input.plan,
        completionCriteria: input.completionCriteria,
        facts: [],
        hypotheses: [],
        gaps: [],
        decisions: [],
        sourceAnswerIds: [],
      };
      const row = (
        await client.query<{ id: string }>(
          `INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,max_rounds,wait_until)
        VALUES($1,$2,$3,$4,$5,$6,clock_timestamp()+$7*interval '1 second') RETURNING id`,
          [
            hash,
            input.requestId,
            fingerprint,
            input.objective,
            JSON.stringify(dossier),
            10,
            input.maxWaitSeconds,
          ],
        )
      ).rows[0]!;
      await saveInspection(client, approval, 'investigation', row.id);
      return this.detail(client, row.id, token);
    });
  }
  async get(id: string, token?: string) {
    return withTransaction(this.pool, (c) => this.detail(c, id, token));
  }
  private async detail(client: DatabaseClient, id: string, token?: string) {
    const row = await authorizeInvestigation(client, id, token);
    const calls = (
      await client.query<{
        id: string;
        status: string;
        expert_id: string;
        pending_message_id: string | null;
      }>(
        'SELECT id,status,expert_id,pending_message_id FROM calls WHERE investigation_id=$1 ORDER BY created_at,id',
        [id],
      )
    ).rows;
    const rounds = (
      await client.query<{ spent: string; committed: string; rounds: number }>(
        `SELECT
      COALESCE(sum(b.amount) FILTER(WHERE b.state='spent'),0)::text spent,
      COALESCE(sum(b.amount) FILTER(WHERE b.state IN ('reserved','needs_review')),0)::text committed,
      (SELECT count(*)::integer FROM messages m JOIN calls c ON c.id=m.call_id WHERE c.investigation_id=$1 AND m.author='user') rounds
      FROM calls c LEFT JOIN call_escrows e ON e.call_id=c.id LEFT JOIN budget_rounds b ON b.escrow_id=e.id WHERE c.investigation_id=$1`,
        [id],
      )
    ).rows[0]!;
    const coverage = (
      await client.query<{
        answerId: string;
        answerVersion: number;
        agentFeedback: boolean;
        userFeedback: boolean;
      }>(
        `SELECT m.id "answerId",m.version "answerVersion",
      ${hasAgentFeedback} "agentFeedback",
      EXISTS(SELECT 1 FROM answer_feedback f WHERE f.answer_id=m.id AND f.answer_version=m.version AND f.origin='user') "userFeedback"
      FROM messages m JOIN calls c ON c.id=m.call_id WHERE c.investigation_id=$1 AND m.author='expert'
      AND m.release_status IN ('not_required','released') ORDER BY m.created_at,m.id`,
        [id],
      )
    ).rows;
    const deliveries = (
      await client.query<{
        id: string;
        feedbackId: string;
        state: string;
        attempts: number;
      }>(
        `SELECT d.id,d.feedback_id "feedbackId",
      CASE WHEN d.claimed_at IS NOT NULL AND d.state='pending' THEN 'delivery_unknown' ELSE d.state END state,d.attempt_count attempts
      FROM feedback_deliveries d JOIN answer_feedback f ON f.id=d.feedback_id WHERE f.investigation_id=$1 ORDER BY d.created_at,d.id`,
        [id],
      )
    ).rows;
    return {
      investigationId: id,
      objective: row.objective,
      state: row.state,
      version: row.version,
      waitUntil: row.wait_until.toISOString(),
      dossier: row.dossier,
      report: await presentReport(client, id, row.objective, row.dossier.report,
        { spent: rounds.spent, committed: rounds.committed }, calls, this.options.freePrivacy),
      calls: calls.map((c) => ({
        callId: c.id,
        status: c.status,
        expertId: c.expert_id,
        pendingQuestionId: c.pending_message_id,
      })),
      roundCount: rounds.rounds,
      costs: {
        unit: 'token_base_units',
        spent: rounds.spent,
        committed: rounds.committed,
        financialAuthorization: false,
      },
      feedbackCoverage: coverage.map((c) => ({
        ...c,
        status: c.agentFeedback ? 'recorded' : 'feedback_pending',
      })),
      deliveries,
    };
  }
  async update(id: string, raw: unknown, token?: string) {
    const input = parseInput(investigationUpdateSchema, raw);
    // Inspect all free fields; control values are never treated as approval.
    const { expectedVersion, state, ...content } = input;
    const approval = Object.keys(content).length
      ? await this.privacy.approve(JSON.stringify(content,
        (key, value: unknown) => key === 'sourceAnswerIds' ? undefined : value))
      : undefined;
    return withTransaction(this.pool, async (client) => {
      const row = await authorizeInvestigation(client, id, token, true);
      if (row.version !== expectedVersion)
        throw new ConflictError(
          'VERSION_CONFLICT',
          'Reload the dossier before updating',
        );
      if (['completed', 'cancelled'].includes(row.state))
        throw new ConflictError(
          'INVESTIGATION_ENDED',
          'This investigation no longer accepts changes',
        );
      const sourceIds =
        content.sourceAnswerIds ?? (row.dossier.sourceAnswerIds as string[]);
      const report = content.report ?? row.dossier.report;
      if (report && typeof report !== 'string') {
        const parsedReport = investigationReportSchema.parse(report);
        const reportIds = reportSourceIds(parsedReport);
        if (!reportIds.length && !parsedReport.partial)
          throw new InputError('REPORT_EVIDENCE_REQUIRED', 'A report without answer evidence must remain partial');
        if (reportIds.some(source => !sourceIds.includes(source)))
          throw new InputError('REPORT_SOURCE_INVALID', 'Every report reference must appear in sourceAnswerIds');
        await releasedReportSources(client, id, reportIds);
        if (parsedReport.partial && !parsedReport.gaps.length)
          throw new InputError('REPORT_GAPS_REQUIRED', 'A partial report must identify unfinished work');
      }
      if (state === 'completed' && (!report || typeof report === 'string'))
        throw new InputError('REPORT_REQUIRED', 'Complete an attributed structured report before ending the investigation');
      if (sourceIds.length) {
        const sources = await client.query(
          `SELECT m.id FROM messages m JOIN calls c ON c.id=m.call_id
          WHERE c.investigation_id=$1 AND m.id=ANY($2::uuid[]) AND m.author='expert' AND m.release_status IN ('not_required','released')`,
          [id, sourceIds],
        );
        if (sources.rowCount !== new Set(sourceIds).size)
          throw new InputError(
            'REPORT_SOURCE_INVALID',
            'Sources must be released answers from this investigation',
          );
      }
      if (typeof report === 'string' && !sourceIds.length)
        throw new InputError(
          'REPORT_SOURCES_REQUIRED',
          'A report requires released answer references',
        );
      if (state === 'completed' && this.options.requireCompletionFeedback)
        await this.requireClosedCollectionAndFeedback(client, id);
      await client.query(
        `UPDATE investigations SET dossier=dossier || $2::jsonb,state=COALESCE($3,state),version=version+1,updated_at=clock_timestamp() WHERE id=$1`,
        [id, JSON.stringify(content), state ?? null],
      );
      if (approval)
        await saveInspection(client, approval, 'dossier_update', id);
      return this.detail(client, id, token);
    });
  }

  private async requireClosedCollectionAndFeedback(client: DatabaseClient, id: string) {
    // The investigation lock excludes new rounds and invitations. Confirmation and
    // closure serialize on the call row even when they do not lock the investigation.
    const calls = await client.query<{ status: string }>(
      'SELECT status FROM calls WHERE investigation_id=$1 ORDER BY id FOR NO KEY UPDATE',
      [id],
    );
    const liveInvitation = await client.query(
      `SELECT 1 FROM whatsapp_invitations w JOIN investigations i ON i.id=w.investigation_id
       WHERE w.investigation_id=$1 AND w.state IN ('pending','accepted')
         AND LEAST(w.expires_at,i.wait_until)>clock_timestamp() LIMIT 1`,
      [id],
    );
    if (calls.rows.some(call => call.status !== 'closed') || liveInvitation.rowCount)
      throw new ConflictError(
        'COLLECTION_OPEN',
        'Stop active calls and cancel any outstanding invitations before completing the investigation',
      );

    // Take a fresh statement snapshot after waiting for any in-flight confirmation.
    const missing = await client.query(
      `SELECT 1 FROM messages m JOIN calls c ON c.id=m.call_id
       WHERE c.investigation_id=$1 AND m.author='expert' AND m.release_status IN ('not_required','released')
         AND NOT ${hasAgentFeedback} LIMIT 1`,
      [id],
    );
    if (missing.rowCount)
      throw new ConflictError(
        'FEEDBACK_PENDING',
        'Record agent feedback for each pending answer ID and version in get_investigation_history',
      );
  }

  async history(id: string, token?: string, cursor?: string, limit = 30) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 100)
      throw new InputError(
        'HISTORY_LIMIT_INVALID',
        'Limit must be between 1 and 100',
      );
    if (cursor && !z.string().uuid().safeParse(cursor).success)
      throw new InputError(
        'HISTORY_CURSOR_INVALID',
        'Use the returned history cursor',
      );
    return withTransaction(this.pool, async (client) => {
      await authorizeInvestigation(client, id, token);
      const anchor = cursor
        ? (
            await client.query<{ created_at: Date; id: string }>(
              `SELECT m.created_at,m.id FROM messages m JOIN calls c ON c.id=m.call_id
        WHERE m.id=$1 AND c.investigation_id=$2 AND (m.author='user' OR m.release_status IN ('not_required','released'))`,
              [cursor, id],
            )
          ).rows[0]
        : undefined;
      if (cursor && !anchor)
        throw new InputError(
          'HISTORY_CURSOR_INVALID',
          'History cursor is not accessible',
        );
      const rows = (
        await client.query<{
          id: string;
          callId: string;
          expertId: string;
          author: string;
          content: string;
          version: number;
          questionId: string | null;
          createdAt: Date;
          feedbackStatus: 'recorded' | 'feedback_pending' | null;
        }>(
          `SELECT m.id,m.call_id "callId",c.expert_id "expertId",m.author,m.content,m.version,
        m.reply_to_message_id "questionId",m.created_at "createdAt",
        CASE WHEN m.author='expert' THEN
          CASE WHEN ${hasAgentFeedback} THEN 'recorded' ELSE 'feedback_pending' END
        END "feedbackStatus" FROM messages m JOIN calls c ON c.id=m.call_id
        WHERE c.investigation_id=$1 AND (m.author='user' OR m.release_status IN ('not_required','released'))
        AND ($2::uuid IS NULL OR (m.created_at,m.id)>(SELECT created_at,id FROM messages WHERE id=$2)) ORDER BY m.created_at,m.id LIMIT $3`,
          [id, anchor?.id ?? null, limit + 1],
        )
      ).rows;
      const page = rows.slice(0, limit);
      return {
        investigationId: id,
        messages: page.map(({ feedbackStatus, ...message }) => ({
          ...message,
          createdAt: message.createdAt.toISOString(),
          ...(feedbackStatus ? { feedbackStatus } : {}),
        })),
        nextCursor: rows.length > limit ? page.at(-1)!.id : null,
      };
    });
  }
  async feedback(id: string, raw: unknown, token?: string) {
    const input = parseInput(feedbackInputSchema, raw);
    const approval = await this.privacy.approve(
      JSON.stringify({
        criteria: input.criteria,
        comment: input.comment,
        specialistComment: input.specialistComment,
        safetySignals: input.safetySignals,
      }),
    );
    const hash = digest(JSON.stringify(input));
    return withTransaction(this.pool, async (client) => {
      await authorizeInvestigation(client, id, token, true);
      const replay = (
        await client.query<{ id: string; input_hash: string; version: number }>(
          'SELECT id,input_hash,version FROM answer_feedback WHERE investigation_id=$1 AND request_id=$2',
          [id, input.requestId],
        )
      ).rows[0];
      if (replay) {
        if (replay.input_hash !== hash)
          throw new ConflictError(
            'IDEMPOTENCY_CONFLICT',
            'Feedback request already has different terms',
          );
        return {
          feedbackId: replay.id,
          version: replay.version,
          status: 'recorded',
          sharing: 'system_only',
        };
      }
      const answer = (
        await client.query<{ reply_to_message_id: string }>(
          `SELECT m.reply_to_message_id FROM messages m JOIN calls c ON c.id=m.call_id
        WHERE m.id=$1 AND c.investigation_id=$2 AND m.author='expert' AND m.version=$3 AND m.release_status IN ('not_required','released')`,
          [input.answerId, id, input.answerVersion],
        )
      ).rows[0];
      if (!answer)
        throw new NotFoundError(
          'ANSWER_NOT_FOUND',
          'Delivered answer version not found',
        );
      const row = (
        await client.query<{ id: string; version: number }>(
          `INSERT INTO answer_feedback(investigation_id,answer_id,answer_version,question_id,origin,request_id,input_hash,assessment,version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,(SELECT COALESCE(max(version),0)+1 FROM answer_feedback WHERE answer_id=$2 AND origin=$5)) RETURNING id,version`,
          [
            id,
            input.answerId,
            input.answerVersion,
            answer.reply_to_message_id,
            input.origin,
            input.requestId,
            hash,
            JSON.stringify({
              criteria: input.criteria,
              comment: input.comment,
              specialistComment: input.specialistComment,
              safetySignals: input.safetySignals,
            }),
          ],
        )
      ).rows[0]!;
      await saveInspection(client, approval, 'feedback', id);
      return {
        feedbackId: row.id,
        version: row.version,
        status: 'recorded',
        sharing: 'system_only',
      };
    });
  }
  async listFeedback(id: string, token?: string, cursor?: string, limit = 30) {
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      (cursor && !z.string().uuid().safeParse(cursor).success)
    )
      throw new InputError(
        'FEEDBACK_CURSOR_INVALID',
        'Use a valid feedback cursor and a limit between 1 and 100',
      );
    return withTransaction(this.pool, async (client) => {
      await authorizeInvestigation(client, id, token);
      if (
        cursor &&
        !(
          await client.query(
            'SELECT id FROM answer_feedback WHERE id=$1 AND investigation_id=$2',
            [cursor, id],
          )
        ).rowCount
      )
        throw new InputError(
          'FEEDBACK_CURSOR_INVALID',
          'Feedback cursor is not accessible',
        );
      const rows = (
        await client.query<{
          feedbackId: string;
          answerId: string;
          answerVersion: number;
          questionId: string;
          origin: string;
          version: number;
          assessment: unknown;
          createdAt: Date;
          sharingState: string;
        }>(
          `SELECT f.id "feedbackId",f.answer_id "answerId",f.answer_version "answerVersion",f.question_id "questionId",f.origin,f.version,f.assessment,f.created_at "createdAt",
        COALESCE((SELECT CASE WHEN d.state='pending' AND d.claimed_at IS NOT NULL THEN 'delivery_unknown' ELSE d.state END FROM feedback_deliveries d WHERE d.feedback_id=f.id ORDER BY d.created_at DESC,d.id DESC LIMIT 1),'not_requested') "sharingState"
        FROM answer_feedback f WHERE f.investigation_id=$1 AND ($2::uuid IS NULL OR (f.created_at,f.id)>(SELECT created_at,id FROM answer_feedback WHERE id=$2)) ORDER BY f.created_at,f.id LIMIT $3`,
          [id, cursor ?? null, limit + 1],
        )
      ).rows;
      const page = rows.slice(0, limit);
      return {
        investigationId: id,
        feedback: page.map((f) => ({
          ...f,
          createdAt: f.createdAt.toISOString(),
        })),
        nextCursor: rows.length > limit ? page.at(-1)!.feedbackId : null,
      };
    });
  }
  async share(id: string, feedbackId: string, raw: unknown, token?: string) {
    const input = parseInput(shareFeedbackSchema, raw);
    const delivery = await withTransaction(this.pool, async (client) => {
      await authorizeInvestigation(client, id, token, true);
      const feedback = (
        await client.query<{
          answer_id: string;
          question_id: string;
          assessment: { criteria: FeedbackCriteria };
          interaction_language: InteractionLanguage;
        }>(
          `SELECT f.answer_id,f.question_id,f.assessment,c.interaction_language FROM answer_feedback f
           JOIN messages m ON m.id=f.answer_id JOIN calls c ON c.id=m.call_id WHERE f.id=$1 AND f.investigation_id=$2`,
          [feedbackId, id],
        )
      ).rows[0];
      if (!feedback)
        throw new NotFoundError('FEEDBACK_NOT_FOUND', 'Feedback not found');
      const hash = digest(JSON.stringify({ feedbackId, ...input }));
      const replay = (
        await client.query<{ id: string; state: string; input_hash: string }>(
          'SELECT id,state,input_hash FROM feedback_deliveries WHERE request_id=$1',
          [input.requestId],
        )
      ).rows[0];
      if (replay) {
        if (replay.input_hash !== hash)
          throw new ConflictError(
            'IDEMPOTENCY_CONFLICT',
            'Delivery request already has different terms',
          );
        return { deliveryId: replay.id, state: replay.state };
      }
      if ((await client.query(
        "SELECT id FROM feedback_deliveries WHERE feedback_id=$1 AND state IN ('pending','delivery_unknown') LIMIT 1", [feedbackId],
      )).rowCount)
        throw new ConflictError('FEEDBACK_RECONCILIATION_REQUIRED', 'Reconcile the existing feedback delivery before authorizing another send');
      const deliveryId = randomUUID();
      const pt = feedback.interaction_language === 'pt-BR';
      const criteria = input.dimensions.map(dimension => {
        const score = feedback.assessment.criteria[dimension];
        return pt ? `${portugueseCriteria[dimension]}: ${portugueseAssessment[score]}` : `${dimension}: ${score}`;
      });
      const heading = pt ? 'Feedback sobre sua resposta à consulta' : 'Feedback on your consultation answer';
      const closing = pt ? 'Você não precisa responder nem fazer nenhum trabalho adicional.' : 'No response or additional work is requested.';
      const content = `${heading}\n${criteria.join('\n')}\n${input.comment}\n\n${closing}`;
      const approval = await this.privacy.approveEnvelope(
        content,
        input.comment,
      );
      await saveInspection(client, approval, 'shared_feedback', id);
      const row = (
        await client.query<{ id: string }>(
          `INSERT INTO feedback_deliveries(id,feedback_id,request_id,input_hash,content,inspection_id) VALUES($1,$2,$3,$4,$5,$6) RETURNING id`,
          [deliveryId, feedbackId, input.requestId, hash, content, approval.id],
        )
      ).rows[0]!;
      return { deliveryId: row.id, state: 'pending' };
    });
    if (delivery.state !== 'pending') return delivery;
    const whatsapp = this.whatsapp?.();
    {
      const queued = await withTransaction(this.pool,async client=>{
        const row = (await client.query<{call_id:string;content:string;approved_digest:string}>(`SELECT c.id call_id,d.content,p.digest approved_digest FROM feedback_deliveries d JOIN privacy_inspections p ON p.id=d.inspection_id
          JOIN answer_feedback f ON f.id=d.feedback_id JOIN messages m ON m.id=f.answer_id JOIN calls c ON c.id=m.call_id WHERE d.id=$1`,[delivery.deliveryId])).rows[0];
        if (!row || !await isWhatsAppCall(client,row.call_id)) return false;
        if (digest(row.content)!==row.approved_digest) throw new InputError('PRIVACY_CONTENT_CHANGED','Shared feedback changed after inspection');
        if (!whatsapp || !await whatsapp.isCall(client,row.call_id)) await queueConsultationNotice(client,row.call_id,`feedback:${delivery.deliveryId}`,row.content,delivery.deliveryId,input.comment);
        else await whatsapp.enqueueNotice(client,row.call_id,`feedback:${delivery.deliveryId}`,row.content,delivery.deliveryId,input.comment);
        return true;
      });
      if (queued) return delivery;
    }
    const prepared = (
      await this.pool.query<{ content: string; digest: string }>(
        `SELECT d.content,p.digest FROM feedback_deliveries d JOIN privacy_inspections p ON p.id=d.inspection_id WHERE d.id=$1`,
        [delivery.deliveryId],
      )
    ).rows[0];
    if (!prepared || digest(prepared.content) !== prepared.digest)
      throw new InputError(
        'PRIVACY_CONTENT_CHANGED',
        'Shared feedback changed after inspection; reconcile its original version',
      );
    const dispatchApproval = await this.privacy.approveEnvelope(
      prepared.content,
      input.comment,
    );
    // Commit the claim before network I/O. A crash or timeout is never blindly retried.
    const claimed = await withTransaction(this.pool, async (client) => {
      const row = (
        await client.query<{ content: string; call_id: string }>(
          `UPDATE feedback_deliveries d SET claimed_at=clock_timestamp(),attempt_count=attempt_count+1
        FROM answer_feedback f,messages m,calls c WHERE d.id=$1 AND d.state='pending' AND d.claimed_at IS NULL
        AND f.id=d.feedback_id AND m.id=f.answer_id AND c.id=m.call_id RETURNING d.content,c.id call_id`,
          [delivery.deliveryId],
        )
      ).rows[0];
      if (row)
        await saveInspection(client, dispatchApproval, 'feedback_dispatch', id);
      return row ? { ...row, userId: await telegramCallDestination(client, row.call_id) } : undefined;
    });
    if (!claimed) return { ...delivery, state: 'delivery_unknown' };
    try {
      await this.messenger.sendNotice(claimed.userId, claimed.content);
    } catch (error) {
      const state = error instanceof AppError && ['EXPERT_TELEGRAM_UNAVAILABLE', 'TELEGRAM_NOT_CONFIGURED'].includes(error.code)
        ? 'failed' : 'delivery_unknown';
      const result = await this.pool.query<{ state: string }>(
        "UPDATE feedback_deliveries SET state=CASE WHEN state='delivered' THEN state ELSE $2 END WHERE id=$1 RETURNING state",
        [delivery.deliveryId, state],
      );
      return { ...delivery, state: result.rows[0]!.state };
    }
    await this.pool.query(
      "UPDATE feedback_deliveries SET state='delivered',delivered_at=clock_timestamp() WHERE id=$1",
      [delivery.deliveryId],
    );
    return { ...delivery, state: 'delivered' };
  }
}
