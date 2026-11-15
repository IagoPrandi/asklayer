import { randomUUID } from 'node:crypto';
import { withTransaction, type DatabaseClient, type DatabasePool } from '../db/pool.js';
import type { PaymentService, RoundRow } from '../payments/service.js';
import type { ExpertMessenger } from '../telegram/client.js';
import { TelegramNoticeService } from '../telegram/notices.js';
import { queueConsultationNotice } from '../whatsapp/consultations.js';

export const SESSION_INVITATION = 'A new AskHuman consultation is available. Would you like to start a session? Send ACCEPT to start or DECLINE to decline.';
export const PAID_SESSION_INVITATION=SESSION_INVITATION.replace('A new AskHuman consultation','A new paid AskHuman consultation');
export const ANSWER_REVIEW = 'Your answer has not been sent. Are you sure you want to send it? Send YES to send it, or NO to edit it. Send DECLINE if you cannot answer this consultation.';
export const SESSION_GUIDANCE = 'Send your answer here. You will be asked to confirm before it is sent. Send DECLINE if you cannot answer this consultation.';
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

export async function discardAnswerDraft(client: DatabaseClient,callId:string) {
  await client.query(`UPDATE whatsapp_control_notices n SET state='cancelled',content=NULL FROM expert_answer_drafts d
    WHERE d.call_id=$1 AND n.id::text=d.review_key AND n.state='pending'`,[callId]);
  await client.query('DELETE FROM expert_answer_drafts WHERE call_id=$1',[callId]);
}

interface Session {
  id: string; channel_identity_id: string; status: string; invitation_pending: boolean;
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
    const command = input.content.trim().toUpperCase();
    if (command === 'DECLINE') {
      await this.close(client,call.id,'The session has ended. You can receive new consultation requests.');
      return {handled:true};
    }
    if (call.invitation_pending) {
      const live = (await client.query(`SELECT 1 FROM calls c JOIN telegram_notices n ON n.idempotency_key='session-invite:'||c.id::text
        LEFT JOIN investigations v ON v.id=c.investigation_id
        WHERE c.id=$1 AND c.invitation_expires_at>clock_timestamp() AND date_trunc('milliseconds',n.claimed_at)<=$2
          AND n.status IN ('sending','sent','uncertain') AND (v.id IS NULL OR v.state='active' AND v.wait_until>clock_timestamp())`,[call.id,input.receivedAt])).rowCount;
      if (!live) { await input.notice('This invitation is unavailable. Wait for a new consultation request.'); return {handled:true}; }
      if (command !== 'ACCEPT') { await input.notice(SESSION_INVITATION); return {handled:true}; }
      await client.query('UPDATE calls SET invitation_pending=false WHERE id=$1',[call.id]);
      return {handled:true,dispatch:call.id};
    }
    if (command === 'ACCEPT') {await input.notice(SESSION_GUIDANCE);return {handled:true};}
    const draft = (await client.query<{question_id:string;content:string;review_key:string}>(
      'SELECT * FROM expert_answer_drafts WHERE call_id=$1 AND identity_id=$2',[call.id,input.identityId])).rows[0];
    const questionId = (draft && ['YES','NO'].includes(command) ? draft.question_id:input.questionId) ?? call.pending_message_id ?? (await client.query<{id:string}>(
      "SELECT m.id FROM messages m JOIN consultation_response_windows w ON w.question_id=m.id WHERE m.call_id=$1 AND m.author='user' ORDER BY m.created_at DESC,m.id DESC LIMIT 1",[call.id])).rows[0]?.id;
    const live = questionId && (await client.query(`SELECT 1 FROM consultation_response_windows w JOIN messages m ON m.id=w.question_id
      WHERE m.id=$1 AND m.call_id=$2 AND m.author='user' AND date_trunc('milliseconds',w.started_at)<=$3 AND w.deadline_at>=$3`,
    [questionId,call.id,input.receivedAt])).rowCount;
    if (!live) { await input.notice('The response window is not open. Your message has not been sent.'); return {handled:true}; }
    if (draft && command === 'NO') {
      await discardAnswerDraft(client,call.id);
      await input.notice('Your answer has not been sent. Send your revised answer here.'); return {handled:true};
    }
    if (draft && command === 'YES') {
      if (input.questionId && input.questionId !== draft.question_id || !await input.reviewClaimed(draft.review_key)) {
        await input.notice('Wait for the confirmation prompt before confirming your answer.'); return {handled:true};
      }
      // Confirmation uses the original draft question, even if a newer question exists.
      const valid = (await client.query('SELECT 1 FROM consultation_response_windows WHERE question_id=$1 AND deadline_at>=$2',
        [draft.question_id,input.receivedAt])).rowCount;
      if (!valid) { await input.notice('The response window has ended. Your answer has not been sent.'); return {handled:true}; }
      const round = (await client.query<RoundRow>(`SELECT * FROM call_escrows WHERE call_id=$1 AND question_message_id=$2${this.payments ? ' FOR UPDATE' : ''}`,[call.id,draft.question_id])).rows[0];
      if (round && (!this.payments || !await this.payments.acceptReply(client,round,draft.question_id,input.receivedAt))) {
        await input.notice('This question is no longer accepting answers. Your answer has not been sent.'); return {handled:true};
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
      await input.notice('Your answer has been submitted.');
      return {handled:true,accepted:answer.id};
    }
    if (!draft && ['YES','NO'].includes(command) && (call.pending_message_id === null
      || (await client.query("SELECT 1 FROM messages WHERE reply_to_message_id=$1 AND author='expert'",[questionId])).rowCount)) {
      await input.notice('There is no answer awaiting confirmation. Send your answer here first.'); return {handled:true};
    }
    if (input.content.length>4000) {
      await input.notice('Please shorten your answer to 4,000 characters before sending it. Your message has not been sent.');return {handled:true};
    }
    if (draft) await discardAnswerDraft(client,call.id);
    const reviewKey = await input.notice(ANSWER_REVIEW);
    await client.query(`INSERT INTO expert_answer_drafts(call_id,question_id,identity_id,content,review_key)
      VALUES($1,$2,$3,$4,$5) ON CONFLICT(call_id) DO UPDATE SET question_id=EXCLUDED.question_id,
      identity_id=EXCLUDED.identity_id,content=EXCLUDED.content,review_key=EXCLUDED.review_key,created_at=clock_timestamp()`,
    [call.id,questionId,input.identityId,input.content,reviewKey]);
    return {handled:true};
  }

  async close(client: DatabaseClient, callId: string, content: string) {
    if ((await client.query<{status:string}>('SELECT status FROM calls WHERE id=$1',[callId])).rows[0]?.status === 'closed') return;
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
    await this.notice(client,callId,`session-ended:${callId}`,content);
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
          percentage === 50 ? 'Half of your response time has passed. Please send and confirm your answer before the response window ends. Send DECLINE if you cannot answer.'
            : 'Only 20% of your response time remains. Please send and confirm your answer before the response window ends. Send DECLINE if you cannot answer.');
      }
    });
    await this.notices?.flush();
  }

  reviewKey(content: string) { return `${content === ANSWER_REVIEW ? 'answer-review':'session-message'}:${randomUUID()}`; }
}
