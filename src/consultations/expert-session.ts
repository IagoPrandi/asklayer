import { invitationCommand, normalizeInteractionCommand } from '../channels/interaction-command.js';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import { randomUUID } from 'node:crypto';
import { withTransaction, type DatabaseClient, type DatabasePool } from '../db/pool.js';
import type { PaymentService, RoundRow } from '../payments/service.js';
import type { ExpertMessenger } from '../telegram/client.js';
import { TelegramNoticeService } from '../telegram/notices.js';
import { queueConsultationNotice } from '../whatsapp/consultations.js';
import { MAX_EXPERT_ANSWER_CHARACTERS } from '../channels/expert-text-limits.js';
import { ANSWER_SEPARATOR, answerOverflowText, answerReviewText, isAnswerReviewText } from './answer-notices.js';

export const SESSION_INVITATION = 'A new AskHuman consultation is available. Would you like to start a session? Send ACCEPT to start or DECLINE to decline.';
export const PAID_SESSION_INVITATION = 'A new paid AskHuman consultation is available. Would you like to start a session? Send ACCEPT to start or DECLINE to decline.';
export const SESSION_GUIDANCE = 'Send your answer here. You will be asked to confirm before it is sent. Send DECLINE if you cannot answer this consultation.';
const PORTUGUESE_SESSION_TEXT = {
  [SESSION_INVITATION]: "Uma nova consulta do AskHuman está disponível. Deseja iniciar uma sessão? Envie ACEITAR para iniciar ou RECUSAR para recusar.",
  [PAID_SESSION_INVITATION]: "Uma nova consulta remunerada do AskHuman está disponível. Deseja iniciar uma sessão? Envie ACEITAR para iniciar ou RECUSAR para recusar.",
  [SESSION_GUIDANCE]: "Envie sua resposta aqui. Você deverá confirmá-la antes do envio. Envie RECUSAR se não puder responder a esta consulta.",
  "The session has ended. You can receive new consultation requests.": "A sessão terminou. Você pode receber novas solicitações de consulta.",
  "The requester ended this session. You can receive new consultation requests.": "A pessoa solicitante encerrou esta sessão. Você pode receber novas solicitações de consulta.",
  "This invitation is unavailable. Wait for a new consultation request.": "Este convite não está disponível. Aguarde uma nova solicitação de consulta.",
  "The response window is not open. Your message has not been sent.": "O prazo de resposta não está aberto. Sua mensagem não foi enviada.",
  "Your answer has not been sent. Send your revised answer here.": "Sua resposta não foi enviada. Envie sua resposta revisada aqui.",
  "Wait for the confirmation prompt before confirming your answer.": "Aguarde a solicitação de confirmação antes de confirmar sua resposta.",
  "The response window has ended. Your answer has not been sent.": "O prazo de resposta terminou. Sua resposta não foi enviada.",
  "This question is no longer accepting answers. Your answer has not been sent.": "Esta pergunta não está mais aceitando respostas. Sua resposta não foi enviada.",
  "Your answer has been submitted.": "Sua resposta foi enviada.",
  "There is no answer awaiting confirmation. Send your answer here first.": "Não há resposta aguardando confirmação. Envie sua resposta aqui primeiro.",
  "The invitation has expired. You can receive new consultation requests.": "O convite expirou. Você pode receber novas solicitações de consulta.",
  "The response window has ended. You can receive new consultation requests.": "O prazo de resposta terminou. Você pode receber novas solicitações de consulta.",
  "Half of your response time has passed. Please send and confirm your answer before the response window ends. Send DECLINE if you cannot answer.": "Metade do seu prazo de resposta já passou. Envie e confirme sua resposta antes do fim do prazo. Envie RECUSAR se não puder responder.",
  "Only 20% of your response time remains. Please send and confirm your answer before the response window ends. Send DECLINE if you cannot answer.": "Restam apenas 20% do seu prazo de resposta. Envie e confirme sua resposta antes do fim do prazo. Envie RECUSAR se não puder responder."
};
type SessionMessage = keyof typeof PORTUGUESE_SESSION_TEXT;
export function sessionText(content: SessionMessage, language: InteractionLanguage) {
  return language === 'pt-BR' ? PORTUGUESE_SESSION_TEXT[content] : content;
}
export const DEFAULT_RESPONSE_TIMEOUT_MS = 15 * 60_000;

/** Start once, at the durable dispatch claim. Recovery never extends the window. */
export async function startResponseWindow(client: Pick<DatabaseClient, 'query'>, questionId: string, timeoutMs = DEFAULT_RESPONSE_TIMEOUT_MS) {
  await client.query(`INSERT INTO consultation_response_windows(question_id,started_at,deadline_at)
    SELECT m.id,COALESCE(e.dispatched_at,clock_timestamp()),LEAST(COALESCE(e.response_deadline_at,clock_timestamp()+($2::double precision*interval '1 millisecond')),v.wait_until)
    FROM messages m JOIN calls c ON c.id=m.call_id LEFT JOIN investigations v ON v.id=c.investigation_id
    LEFT JOIN call_escrows e ON e.question_message_id=m.id
    WHERE m.id=$1 AND c.status<>'closed' AND NOT c.invitation_pending
      AND (v.wait_until IS NULL OR v.wait_until>clock_timestamp())
    ON CONFLICT DO NOTHING`, [questionId,timeoutMs]);
}

/** The review notice of the current draft, when it has not been sent yet, will never be sent: a newer one replaces it or the draft is gone. */
async function cancelPendingReview(client: DatabaseClient,callId:string) {
  await client.query(`UPDATE whatsapp_control_notices n SET state='cancelled',content=NULL FROM expert_answer_drafts d
    WHERE d.call_id=$1 AND n.id::text=d.review_key AND n.state='pending'`,[callId]);
}

export async function discardAnswerDraft(client: DatabaseClient,callId:string) {
  await cancelPendingReview(client,callId);
  await client.query('DELETE FROM expert_answer_drafts WHERE call_id=$1',[callId]);
}

interface Session {
  id: string; channel_identity_id: string; status: string; invitation_pending: boolean; interaction_language: InteractionLanguage;
  pending_message_id: string | null; original_message_id: string; invitation_expires_at: Date | null;
}
export interface SessionInput {
  identityId: string;
  content: string;
  receivedAt: Date;
  /** Optional exact legacy attribution. Never use an unknown Reply as plain text. */
  questionId?: string;
  notice: (content: string) => Promise<string>;
  reviewClaimed: (key: string) => Promise<boolean>;
}

/** The channel authenticates the sender; this boundary owns drafts, confirmation and time. */
export class ExpertSessionService {
  private readonly notices: TelegramNoticeService | undefined;
  constructor(private readonly pool: DatabasePool, messenger?: ExpertMessenger, private readonly payments?: PaymentService) {
    this.notices = messenger ? new TelegramNoticeService(pool,messenger) : undefined;
  }

  async handle(client: DatabaseClient, input: SessionInput): Promise<{handled: boolean; accepted?: string; dispatch?: string}> {
    const candidates = (await client.query<Session>(`SELECT * FROM calls WHERE channel_identity_id=$1 AND status<>'closed'`,[input.identityId])).rows;
    // Older databases can contain several answered calls. Never guess their session.
    if (candidates.length !== 1) return {handled:false};
    await this.payments?.lockBudgetForCall(client,candidates[0]!.id);
    const call = (await client.query<Session>('SELECT * FROM calls WHERE id=$1 FOR UPDATE',[candidates[0]!.id])).rows[0]!;
    if (call.status === 'closed') return {handled:false};
    const rawCommand = normalizeInteractionCommand(input.content);
    const command = rawCommand === 'RECUSAR' ? 'DECLINE' : rawCommand === 'ENVIAR' || rawCommand === 'SIM' ? 'YES' : rawCommand === 'EDITAR' || rawCommand === 'NAO' ? 'NO' : rawCommand === 'ACEITAR' ? 'ACCEPT' : rawCommand;
    if (command === 'DECLINE' || (call.invitation_pending && invitationCommand(input.content) === 'DECLINE')) {
      await this.close(client,call.id,'The session has ended. You can receive new consultation requests.');
      return {handled:true};
    }
    if (call.invitation_pending) {
      const live = (await client.query(`SELECT 1 FROM calls c JOIN telegram_notices n ON n.idempotency_key='session-invite:'||c.id::text
        LEFT JOIN investigations v ON v.id=c.investigation_id
        WHERE c.id=$1 AND c.invitation_expires_at>clock_timestamp() AND date_trunc('milliseconds',n.claimed_at)<=$2
          AND n.status IN ('sending','sent','uncertain') AND (v.id IS NULL OR v.state='active' AND v.wait_until>clock_timestamp())`,[call.id,input.receivedAt])).rowCount;
      if (!live) { await input.notice(sessionText('This invitation is unavailable. Wait for a new consultation request.',call.interaction_language)); return {handled:true}; }
      if (invitationCommand(input.content) !== 'ACCEPT') { await input.notice(sessionText(SESSION_INVITATION,call.interaction_language)); return {handled:true}; }
      await client.query('UPDATE calls SET invitation_pending=false WHERE id=$1',[call.id]);
      return {handled:true,dispatch:call.id};
    }
    if (command === 'ACCEPT') {await input.notice(sessionText(SESSION_GUIDANCE,call.interaction_language));return {handled:true};}
    const draft = (await client.query<{question_id:string;content:string;review_key:string;parts:number}>(
      'SELECT * FROM expert_answer_drafts WHERE call_id=$1 AND identity_id=$2',[call.id,input.identityId])).rows[0];
    const questionId = (draft && ['YES','NO'].includes(command) ? draft.question_id:input.questionId) ?? call.pending_message_id ?? (await client.query<{id:string}>(
      "SELECT m.id FROM messages m JOIN consultation_response_windows w ON w.question_id=m.id WHERE m.call_id=$1 AND m.author='user' ORDER BY m.created_at DESC,m.id DESC LIMIT 1",[call.id])).rows[0]?.id;
    const live = questionId && (await client.query(`SELECT 1 FROM consultation_response_windows w JOIN messages m ON m.id=w.question_id
      WHERE m.id=$1 AND m.call_id=$2 AND m.author='user' AND date_trunc('milliseconds',w.started_at)<=$3 AND w.deadline_at>=$3`,
    [questionId,call.id,input.receivedAt])).rowCount;
    if (!live) { await input.notice(sessionText('The response window is not open. Your message has not been sent.',call.interaction_language)); return {handled:true}; }
    if (draft && command === 'NO') {
      await discardAnswerDraft(client,call.id);
      await input.notice(sessionText('Your answer has not been sent. Send your revised answer here.',call.interaction_language)); return {handled:true};
    }
    if (draft && command === 'YES') {
      if (input.questionId && input.questionId !== draft.question_id || !await input.reviewClaimed(draft.review_key)) {
        await input.notice(sessionText('Wait for the confirmation prompt before confirming your answer.',call.interaction_language)); return {handled:true};
      }
      // Confirmation uses the original draft question, even if a newer question exists.
      const valid = (await client.query('SELECT 1 FROM consultation_response_windows WHERE question_id=$1 AND deadline_at>=$2',
        [draft.question_id,input.receivedAt])).rowCount;
      if (!valid) { await input.notice(sessionText('The response window has ended. Your answer has not been sent.',call.interaction_language)); return {handled:true}; }
      const round = (await client.query<RoundRow>(`SELECT * FROM call_escrows WHERE call_id=$1 AND question_message_id=$2${this.payments ? ' FOR UPDATE' : ''}`,[call.id,draft.question_id])).rows[0];
      if (round && (!this.payments || !await this.payments.acceptReply(client,round,draft.question_id,input.receivedAt))) {
        await input.notice(sessionText('This question is no longer accepting answers. Your answer has not been sent.',call.interaction_language)); return {handled:true};
      }
      const answer = (await client.query<{id:string}>(`INSERT INTO messages(call_id,author,content,reply_to_message_id,release_status)
        VALUES($1,'expert',$2,$3,$4) RETURNING id`,[call.id,draft.content,draft.question_id,round ? 'held':'not_required'])).rows[0]!;
      if (!round && call.pending_message_id === draft.question_id)
        await client.query("UPDATE calls SET status='answered',pending_message_id=NULL WHERE id=$1",[call.id]);
      await discardAnswerDraft(client,call.id);
      await client.query(`UPDATE channel_outbox SET state='cancelled',failure_code='ANSWER_CONFIRMED'
        WHERE state='pending' AND source_key LIKE $1`,[`whatsapp-notice:session-reminder:${draft.question_id}:%`]);
      await client.query(`UPDATE whatsapp_consultation_outputs SET blocked_reason=NULL WHERE source_key LIKE $1`,
        [`whatsapp-notice:session-reminder:${draft.question_id}:%`]);
      await input.notice(sessionText('Your answer has been submitted.',call.interaction_language));
      return {handled:true,accepted:answer.id};
    }
    if (!draft && ['YES','NO'].includes(command) && (call.pending_message_id === null
      || (await client.query("SELECT 1 FROM messages WHERE reply_to_message_id=$1 AND author='expert'",[questionId])).rowCount)) {
      await input.notice(sessionText('There is no answer awaiting confirmation. Send your answer here first.',call.interaction_language)); return {handled:true};
    }
    // M27.3: a message adds to the answer being written; only the specialist's EDITAR/NO or the confirmation ends it.
    const adds = draft?.question_id === questionId ? draft : undefined;
    const used = adds ? adds.content.length+ANSWER_SEPARATOR.length : 0;
    if (used+input.content.length>MAX_EXPERT_ANSWER_CHARACTERS) {
      await input.notice(answerOverflowText(call.interaction_language,adds ? {parts:adds.parts,length:adds.content.length}:undefined,input.content.length));return {handled:true};
    }
    if (draft && !adds) await discardAnswerDraft(client,call.id);
    else if (adds) await cancelPendingReview(client,call.id);
    const parts = adds ? adds.parts+1 : 1, length = adds ? adds.content.length+ANSWER_SEPARATOR.length+input.content.length : input.content.length;
    const reviewKey = await input.notice(answerReviewText(parts,length,call.interaction_language));
    if (adds) await client.query(`UPDATE expert_answer_drafts SET content=content||$2||$3,parts=parts+1,review_key=$4,updated_at=clock_timestamp() WHERE call_id=$1`,
      [call.id,ANSWER_SEPARATOR,input.content,reviewKey]);
    else await client.query(`INSERT INTO expert_answer_drafts(call_id,question_id,identity_id,content,review_key) VALUES($1,$2,$3,$4,$5)
      ON CONFLICT(call_id) DO UPDATE SET question_id=EXCLUDED.question_id,identity_id=EXCLUDED.identity_id,content=EXCLUDED.content,
      review_key=EXCLUDED.review_key,parts=1,created_at=clock_timestamp(),updated_at=clock_timestamp()`,
      [call.id,questionId,input.identityId,input.content,reviewKey]);
    return {handled:true};
  }

  async close(client: DatabaseClient, callId: string, content: SessionMessage) {
    const call = (await client.query<{status:string; interaction_language:InteractionLanguage}>(
      'SELECT status,interaction_language FROM calls WHERE id=$1',[callId])).rows[0]!;
    if (call.status === 'closed') return;
    const round = (await client.query<RoundRow>(`SELECT * FROM call_escrows WHERE call_id=$1 ORDER BY round DESC LIMIT 1${this.payments ? ' FOR UPDATE' : ''}`,[callId])).rows[0];
    if (round && ['awaiting_deposit','funded'].includes(round.status)) {
      if (!this.payments) throw new Error('PAYMENTS_REQUIRED_TO_END_SESSION');
      await this.payments.stopResponses(client,round,false);
    }
    await client.query("UPDATE calls SET status='closed',pending_message_id=NULL,invitation_pending=false WHERE id=$1",[callId]);
    await discardAnswerDraft(client,callId);
    await client.query(`UPDATE channel_outbox o SET state='cancelled',failure_code='SESSION_ENDED' FROM whatsapp_consultation_outputs w
      WHERE o.source_key=w.source_key AND w.call_id=$1 AND o.state='pending' AND (o.purpose='question' OR w.source_key LIKE 'whatsapp-notice:session-reminder:%')`,[callId]);
    await client.query(`UPDATE whatsapp_consultation_outputs SET blocked_reason=NULL WHERE call_id=$1
      AND source_key LIKE 'whatsapp-notice:session-reminder:%'`,[callId]);
    const offer = await client.query(`INSERT INTO whatsapp_feedback_offers(call_id)
      SELECT c.id FROM calls c LEFT JOIN whatsapp_invitations v ON v.id=c.whatsapp_invitation_id
      JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      WHERE c.id=$1 AND c.investigation_id IS NOT NULL AND i.channel='whatsapp'
        AND COALESCE(v.billing,'free')='free' AND NOT $2::boolean
        AND EXISTS(SELECT 1 FROM messages m WHERE m.call_id=c.id AND m.author='expert'
          AND m.release_status IN ('not_required','released'))
      ON CONFLICT DO NOTHING`, [callId, !!round]);
    const text = sessionText(content,call.interaction_language);
    const question = call.interaction_language === 'pt-BR'
      ? 'Você gostaria de receber feedback sobre suas respostas? Se quiser, responda SIM. Se não quiser, responda NÃO'
      : 'Would you like to receive feedback on your answers? If you would, reply YES. If not, reply NO.';
    await this.notice(client,callId,`session-ended:${callId}`,offer.rowCount ? `${text}\n\n${question}` : text);
  }

  async notice(client: DatabaseClient, callId: string, key: string, content: string) {
    const identity = (await client.query<{channel:string;external_user_id:string}>(`SELECT i.* FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id WHERE c.id=$1`,[callId])).rows[0]!;
    if (identity.channel === 'whatsapp') await queueConsultationNotice(client,callId,key,content,undefined,'');
    else {
      if (!this.notices) throw new Error('TELEGRAM_SESSION_MESSENGER_REQUIRED');
      await this.notices.enqueue(client,{key,callId,userId:identity.external_user_id,content});
    }
  }

  /** Bounded durable scheduler. Each operation rechecks the call under its normal locks. */
  async tick(namespace?: string) {
    const rows = (await this.pool.query<{id:string}>(`SELECT c.id FROM calls c JOIN expert_channel_identities i ON i.id=c.channel_identity_id
      LEFT JOIN messages m ON m.id=(SELECT m.id FROM messages m JOIN consultation_response_windows rw ON rw.question_id=m.id WHERE m.call_id=c.id AND m.author='user' ORDER BY m.created_at DESC,m.id DESC LIMIT 1)
      LEFT JOIN consultation_response_windows w ON w.question_id=m.id
      WHERE c.status<>'closed' AND (CASE WHEN $1::text IS NULL THEN i.channel='telegram' ELSE i.channel='whatsapp' AND i.business_account_id=$1 END)
        AND (c.invitation_pending AND c.invitation_expires_at<=clock_timestamp() OR w.deadline_at<=clock_timestamp()
          OR c.pending_message_id=w.question_id AND NOT EXISTS(SELECT 1 FROM messages a WHERE a.reply_to_message_id=w.question_id AND a.author='expert')
          AND (w.started_at+(w.deadline_at-w.started_at)*0.5<=clock_timestamp()
            AND NOT EXISTS(SELECT 1 FROM consultation_reminders r WHERE r.question_id=w.question_id AND r.percentage=50)
            OR w.started_at+(w.deadline_at-w.started_at)*0.8<=clock_timestamp()
            AND NOT EXISTS(SELECT 1 FROM consultation_reminders r WHERE r.question_id=w.question_id AND r.percentage=80)))
      ORDER BY c.created_at,c.id LIMIT 50`,[namespace ?? null])).rows;
    for (const row of rows) await withTransaction(this.pool,async client=>{
      await this.payments?.lockBudgetForCall(client,row.id);
      const call = (await client.query<Session>('SELECT * FROM calls WHERE id=$1 FOR UPDATE',[row.id])).rows[0]!;
      if (call.status === 'closed') return;
      if (call.invitation_pending) {
        if (call.invitation_expires_at && call.invitation_expires_at.getTime()<=Date.now())
          await this.close(client,call.id,'The invitation has expired. You can receive new consultation requests.');
        return;
      }
      const window = (await client.query<{question_id:string;expired:boolean;elapsed:number}>(`SELECT w.*,
        w.deadline_at<=clock_timestamp() expired,extract(epoch FROM clock_timestamp()-w.started_at)/extract(epoch FROM w.deadline_at-w.started_at) elapsed
        FROM consultation_response_windows w JOIN messages m ON m.id=w.question_id WHERE m.call_id=$1
        ORDER BY m.created_at DESC,m.id DESC LIMIT 1`,[call.id])).rows[0];
      if (!window) return;
      if (window.expired) { await this.close(client,call.id,'The response window has ended. You can receive new consultation requests.'); return; }
      if (call.pending_message_id !== window.question_id || (await client.query("SELECT 1 FROM messages WHERE reply_to_message_id=$1 AND author='expert'",[window.question_id])).rowCount) return;
      for (const percentage of [50,80]) {
        if (Number(window.elapsed)*100<percentage) continue;
        const inserted = await client.query(`INSERT INTO consultation_reminders(question_id,percentage) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING question_id`,[window.question_id,percentage]);
        if (inserted.rowCount) await this.notice(client,call.id,`session-reminder:${window.question_id}:${percentage}`,
          sessionText(percentage === 50 ? 'Half of your response time has passed. Please send and confirm your answer before the response window ends. Send DECLINE if you cannot answer.'
            : 'Only 20% of your response time remains. Please send and confirm your answer before the response window ends. Send DECLINE if you cannot answer.',call.interaction_language));
      }
    });
    await this.notices?.flush();
  }

  reviewKey(content: string) { return `${isAnswerReviewText(content) ? 'answer-review':'session-message'}:${randomUUID()}`; }
}
