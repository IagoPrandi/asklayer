import { InputError, ServiceUnavailableError, expertRequiredError } from '../domain/errors.js';
import { DEFAULT_WAIT_MODE, DEFAULT_WAIT_TIMING, WAIT_LIMITS, WAIT_PROGRESS_MS, WAIT_REPEAT_RULES, pollUntil, waitForAnswer, waitPlan, type WaitMode, type WaitTiming } from './wait.js';
import type { CallAnswerResult } from './api-client.js';
import { invitationInputSchema } from '../whatsapp/invitations.js';
import { paymentSummarySchema } from '../payments/schema.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js';
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import type { AskHumanApi } from './api-client.js';
import { publicToolError } from './api-client.js';
import { CONSULTATION_INSTRUCTIONS } from './instructions.js';
import { consultationContextSchema, expertSessionSchema, publicExpertSchema, sessionDetailSchema, startSessionSchema } from '../consultations/schema.js';
import { questionSchema, feedbackInputSchema, investigationInputSchema, investigationUpdateSchema, shareFeedbackSchema,expertFilterSchema,type ExpertFilters } from '../interactions/schema.js';

const SERVER_NAME = 'askhuman';
const SERVER_VERSION = '0.5.0';
// Public free ingress already caps bodies at 16 KiB. Even the widest structured reports fit well under this element count.
const FREE_TOOL_INPUT_MAX_ELEMENTS = 2_048;

const FREE_CONTEXT_DESCRIPTION = 'Discover registered free specialists, specialties, participation availability and the first-release content policy. '
  + 'Without a subject or a specialization nothing is searched: the response lists the specialties available now (search.status "directory"). '
  + 'With a subject, the results are filtered to the specialists whose specialty, specializations or practice contexts share a word with it, and the specialization filter also qualifies a specialist. '
  + 'The response carries search with a notice and the availability of specialties when nothing matches; an empty result does not prove that there are no specialists, so use the listed specialties to choose a real term. '
  + 'Use limit (1-25, default 5) and nextCursor to visit all results with unchanged filters. No wallet or payment is required.';
const FREE_SUBJECT_DESCRIPTION = 'Optional. A term from one of the listed specialties or the real topic of the question: generic and non-identifying, never private user context. '
  + 'Do not use meta-subjects such as "specialists" or "availability". Omit it to list the available specialties.';

const callIdSchema = z
  .string()
  .uuid()
  .describe('The Expert Call identifier returned by ask_expert');
const statusSchema = z.enum(['open', 'answered', 'closed', 'awaiting_deposit']);

export interface McpServerOptions {
  /** Default of the wait: see `DEFAULT_WAIT_MODE`. Tests and a deployment can force the other one (`loop`). */
  waitMode?: WaitMode;
  waitTiming?: Partial<WaitTiming>;
}

export function createAskHumanMcpServer(api: AskHumanApi, instructions = CONSULTATION_INSTRUCTIONS, financialTools = true, options: McpServerOptions = {}): McpServer {
  const waitMode = options.waitMode ?? DEFAULT_WAIT_MODE;
  const waitTiming: WaitTiming = { ...DEFAULT_WAIT_TIMING, ...options.waitTiming };
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions,
      ...(!financialTools ? { maxToolInputElements: FREE_TOOL_INPUT_MAX_ELEMENTS } : {}),
    },
  );
  const idInput = {investigationId:z.string().uuid()};
  if (api.getServiceStatus) server.registerTool('get_service_status', {
    description: 'Read public access, operating hours and launch availability. Does not contact specialists or release answers.',
    inputSchema: {}, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async () => {
    try { const result = await api.getServiceStatus!(); return toolResult(result, JSON.stringify(result)); }
    catch (error) { return publicToolError(error); }
  });
  const operations = [
    {name:'invite_expert',description:'Send a WhatsApp invitation with the required non-identifying summary for an exact investigation question and billing mode. Write the question in the selected specialist’s interactionLanguage. No consultation, deposit or question dispatch occurs until exact authenticated ACCEPT and ask_expert. Requires explicit expertId and owner access. After inviting, wait for the acceptance with get_expert_invitation and timeoutSeconds, then ask with ask_expert; do not ask the user to check whether the specialist accepted.',schema:invitationInputSchema.extend(idInput)},
    {name:'get_expert_invitation',description:invitationDescription(waitMode),schema:z.object({...idInput,invitationId:z.string().uuid(),timeoutSeconds:timeoutSecondsSchema(`Optional. Wait for the acceptance for up to this many seconds instead of reading once. Without progress support it is limited to ${WAIT_LIMITS.loop.maxSeconds} (default ${WAIT_LIMITS.loop.defaultSeconds}); with it, to ${WAIT_LIMITS.long.maxSeconds}`)})},
    {name:'cancel_expert_invitation',description:'Cancel an unconsumed owned invitation. A consumed invitation keeps its consultation; use stop_responses for that call.',schema:z.object({...idInput,invitationId:z.string().uuid()})},
    { name:'create_investigation', description:'Create a private, persistent dossier. This grants no spending permission. Requires the configured owner access token.', schema:investigationInputSchema },
    { name:'get_investigation', description:'Recover objective, versioned synthesis, time limits, costs, pending calls and feedback coverage. Does not consume answers.', schema:z.object(idInput) },
    { name:'update_investigation', description:'Update sanitized facts, hypotheses, gaps, decisions and an attributed report v1. Claims distinguish expert_finding from inference/hypothesis; disagreements cite distinct answers. Include all references in sourceAnswerIds. Completion requires a structured report. Use expectedVersion. Pausing blocks new questions but does not stop pending collection or financial recovery.'
      + (financialTools ? '' : ' Before completion, record agent feedback for every released answer, including answers omitted from the report, and then stop collection (stop_responses needs that feedback).'), schema:investigationUpdateSchema.extend(idInput) },
    { name:'get_investigation_history', description:'Read authorized paginated questions and released answers after restart, including consumed replies. Each released answer provides its ID, version and feedback status. Keep attribution; held answers remain hidden.', schema:z.object({...idInput,cursor:z.string().uuid().optional(),limit:z.number().int().min(1).max(100).optional()}) },
    { name:'get_answer_feedback', description:'Review private answer feedback, distinct agent/user versions and actual sharing states. Authenticated, paginated and free.', schema:z.object({...idInput,cursor:z.string().uuid().optional(),limit:z.number().int().min(1).max(100).optional()}) },
    { name:'record_answer_feedback', description:'Record private feedback for the exact released answer ID and version. Use origin agent for your assessment and not_assessed for criteria with insufficient evidence. Use specialistComment for feedback prepared for the specialist, separate from the private comment and safety signals. This tool does not send feedback.'
      + (financialTools ? '' : ' Always include specialistComment: without it, the feedback the specialist accepts to receive stays pending. Record it for every released answer before stop_responses, which is refused with FEEDBACK_PENDING until then.'), schema:feedbackInputSchema.extend(idInput) },
    { name:'share_answer_feedback', description:'Only after explicit user choice and preview: send selected dimensions and the sanitized comment to the answer author. No work or payment is requested. delivery_unknown requires reconciliation, never blind retry.', schema:shareFeedbackSchema.extend({...idInput,feedbackId:z.string().uuid()}) },
  ];
  for (const operation of operations) server.registerTool(operation.name,{
    description:operation.description,inputSchema:operation.schema,
    annotations:{readOnlyHint:operation.name.startsWith('get_'),destructiveHint:false,openWorldHint:['share_answer_feedback','invite_expert'].includes(operation.name)},
  },async (input:Record<string,unknown>,extra:RequestHandlerExtra<ServerRequest,ServerNotification>)=>{
    try {
      if (!api.interaction) throw new ServiceUnavailableError('INTERACTION_UNSUPPORTED', 'This client does not support investigation operations');
      const { timeoutSeconds, ...rest } = input;
      if (operation.name === 'get_expert_invitation' && typeof timeoutSeconds === 'number') {
        // PRD-27 §5.10 (D-E27-10): wait for the acceptance with the same two modes as wait_for_answer.
        const progressToken = extra._meta?.progressToken;
        const { longMode, seconds } = waitPlan(waitMode, progressToken, timeoutSeconds);
        const read = api.interaction.bind(api);
        const outcome = await pollUntil<Record<string, unknown>>({
          read: signal => read('get_expert_invitation', rest, signal), isOver: view => view.status !== PENDING_INVITATION,
          signal: extra.signal, timeoutMs: seconds * 1000, timing: waitTiming,
          ...(longMode && progressToken !== undefined ? { progress: async ({ elapsedSeconds, last }: { elapsedSeconds: number; last: Record<string, unknown> | undefined }) => {
            await extra.sendNotification({ method: 'notifications/progress', params: { progressToken, progress: Math.max(elapsedSeconds, 1), message: invitationProgress(last, waitTiming.now()) } });
          } } : {}),
        });
        const invitationId = rest.invitationId;
        if (outcome.kind === 'cancelled') return toolResult({ invitationId, timedOut: false }, 'Waiting was cancelled. The invitation stays as it is; read it again with get_expert_invitation.');
        const view = outcome.kind === 'done' ? outcome.value : outcome.last;
        const waited = invitationWaitResult(invitationId, view, waitTiming.now(), outcome.kind === 'timeout');
        return toolResult(waited.structured, modelReadableResult(waited.text, waited.structured));
      }
      const result = await api.interaction(operation.name,rest);
      return toolResult(result,modelReadableResult(operation.description,result));
    } catch(error) {return publicToolError(error);}
  });

  server.registerTool('get_consultation_context', {
    title: 'Plan human consultations', description: financialTools ? 'Discover exact specialties, availability, fixed round price, response windows and persistent general budget before proposing spending. SOL costs are separate.' : FREE_CONTEXT_DESCRIPTION,
    inputSchema: financialTools ? expertFilterSchema.omit({ limit: true, cursor: true }).shape : { ...expertFilterSchema.shape, subject: z.string().trim().min(1).max(200).optional().describe(FREE_SUBJECT_DESCRIPTION) }, outputSchema: consultationContextSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async (input: ExpertFilters) => { try { const filters=Object.fromEntries(Object.entries(input).filter(([,v])=>v!==undefined)) as ExpertFilters;const result = await api.getConsultationContext(filters); return toolResult(result, modelReadableResult('Current consultation context.', result)); } catch (error) { return publicToolError(error); } });
  if (financialTools) {
    server.registerTool('start_session', {
      title: 'Authorize a consultation session', description: 'Reserve the user-authorized token budget for this objective, within remaining general authorization. No deposit occurs. Use a stable requestId for retries; requires the paid stdio buyer.',
      inputSchema: startSessionSchema.omit({ buyerWallet: true }).shape, outputSchema: sessionDetailSchema.shape,
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    }, async input => { try { const result = await api.startSession(input); return toolResult(result, modelReadableResult('Session authorization reserved.', result)); } catch (error) { return publicToolError(error); } });
    for (const close of [false, true]) {
      server.registerTool(close ? 'end_session' : 'get_session', {
        title: close ? 'End consultation session' : 'Inspect consultation session',
        description: close ? 'End response collection early, stop reminders and prevent new spending. Already accepted answers still settle. Release unused authorization; deposits remain committed until verified refund or unused expiry.' : 'Read session spending, reservations, remaining authorization and calls without consuming expert answers.',
        inputSchema: { sessionId: z.string().uuid() }, outputSchema: sessionDetailSchema.shape,
        annotations: { readOnlyHint: !close, destructiveHint: close, openWorldHint: close },
      }, async ({ sessionId }) => { try { const result = await (close ? api.endSession(sessionId) : api.getSession(sessionId)); return toolResult(result, modelReadableResult(close ? 'Session ended; pending response collection stopped. Accepted answers and payment recovery continue.' : 'Current session state.', result)); } catch (error) { return publicToolError(error); } });
    }
  }

  server.registerTool('stop_responses', {
    title: 'Stop collecting expert responses',
    description: financialTools ? 'Interrupt the current call response period before its deadline, in free or paid mode. Stop new answers and reminders; already accepted answers remain available after payment finality. Deposits follow normal refund deadlines. This does not end the session budget.' : 'End this owned free consultation, stop new answers and reminders, and release the specialist. Already confirmed answers remain available. First record your feedback with record_answer_feedback (with specialistComment) for every released answer of the call: without it the call is refused with FEEDBACK_PENDING, which lists the pending answers; record them and call stop_responses again.',
    inputSchema: { callId: callIdSchema },
    outputSchema: { callId: z.string().uuid(), status: statusSchema, billing: z.enum(['free', 'paid']), expert: publicExpertSchema, payment: paymentSummarySchema.optional() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ callId }) => {
    try {
      const result = await api.stopResponses(callId);
      return toolResult(result, modelReadableResult(financialTools ? 'Response collection stopped. Accepted answers and payment recovery continue.' : 'Response collection stopped. Confirmed answers remain available.', result));
    } catch (error) { return publicToolError(error); }
  });

  server.registerTool(
    'ask_expert',
    {
      title: 'Ask or continue with a human expert',
      description:
        financialTools ? 'Open a focused human consultation, or provide callId to continue the same specialist conversation. A paid round deposits fund plus fee within the authorized session and persistent general budget. Save its call ID; human responses take time. Billing follows the expert settings at quote time; free rounds need no session and spend nothing. Select expertId when a topic has mixed billing modes or for another perspective.' : FREE_ASK_EXPERT_DESCRIPTION,
      inputSchema: {
        ...(financialTools ? { sessionId: z.string().uuid().optional().describe('Required for a paid round: user-authorized session') } : {}),
        requestId: z.string().uuid().optional().describe(financialTools ? 'Required for paid work: stable operation UUID; reuse only with identical terms' : 'Stable operation UUID; reuse on retries only with identical terms'),
        callId: callIdSchema.optional().describe('Continue the existing consultation with the same specialist'),
        expertId: z.string().uuid().optional().describe('Choose an exact discovered expert for a new consultation'),
        investigationId:z.string().uuid().optional(),
        question: questionSchema.describe(financialTools ? 'Prefer version 1 structure: objective, sanitized context, separate facts/hypotheses, questions array, constraints and expectedResponse. Every input passes privacy inspection before quotation.' : 'Prefer version 1: objective, user-selected context, facts/hypotheses, questions, constraints and expectedResponse. This release forwards content without contextual review.'),
        // The free flow has no topic (PRD-27 §5.4): the specialty comes from the invited specialist. A client with the old
        // schema in cache that still sends one is tolerated: the object schema strips the unknown key before the handler runs.
        ...(financialTools ? { topic: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe('Expert specialty used for exact, case-insensitive routing').optional() } : {}),
      },
      outputSchema: {
        expertSession:expertSessionSchema.optional(),
        deliveryStatus:z.enum(['pending','delivered','delivery_unknown']).optional(),
        callId: z.string().uuid(),
        status: statusSchema,
        billing: z.enum(['free', 'paid']),
        expert: publicExpertSchema.optional(),
        messageId: z.string().uuid().optional(),
        warning: z.string().optional(),
        payment: paymentSummarySchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async (input: { question: z.infer<typeof questionSchema>; callId?: string | undefined; topic?: string | undefined; [key: string]: unknown }) => {
      try {
        const { question, callId, topic: sentTopic, ...options } = input;
        // Only the paid flow routes by topic; the free flow ignores whatever an old client still sends.
        const topic = financialTools ? sentTopic : undefined;
        const cleanOptions = Object.fromEntries(Object.entries(options).filter(([,value])=>value!==undefined));
        if (callId) {
          if (topic || options.expertId) throw new InputError('FOLLOWUP_ROUTING_NOT_ALLOWED', financialTools ? 'Do not provide topic or expertId when continuing a call with callId' : 'Do not provide expertId when continuing a call with callId; the same specialist answers');
          const result = await api.sendFollowup(callId, question, cleanOptions);
          return toolResult({ ...result, callId }, modelReadableResult('Question accepted for the existing consultation.', { ...result, callId }));
        }
        if (financialTools && !topic) throw new InputError('TOPIC_REQUIRED', 'A topic is required for a new paid consultation');
        if (!financialTools && !options.expertId) throw expertRequiredError();
        const result = await api.askExpert(question, topic, cleanOptions);
        return toolResult(
          result,
          modelReadableResult(`Expert Call ${result.callId} is ${result.status}.`, result),
        );
      } catch (error) {
        return publicToolError(error);
      }
    },
  );

  server.registerTool(
    'get_answer',
    {
      title: 'Get expert answers',
      description:
        'Return new, not-yet-delivered expert messages and the exact prompt each one answers. A successful read consumes the returned messages. A long answer (up to 200,000 characters) arrives in parts of about 20,000 characters: while a message has hasMore true, call get_answer again for the next part, and do not treat the answer as complete before the last one. expertSession.activity shows whether the specialist is writing (drafting) without revealing the text.',
      inputSchema: { callId: callIdSchema },
      outputSchema: {
        expertSession:expertSessionSchema.optional(),
        callId: z.string().uuid(),
        status: statusSchema,
        billing: z.enum(['free', 'paid']),
        expert: publicExpertSchema,
        payment: paymentSummarySchema.optional(),
        messages: z.array(
          z.object({
            id: z.string().uuid(),
            version:z.number().int().positive().optional(),
            author: z.literal('expert'),
            billing: z.enum(['free', 'paid']),
            round: z.number().int().positive().optional(),
            content: z.string(),
            part: z.number().int().positive().optional().describe('Only on a long answer: the number of the part in this message'),
            partCount: z.number().int().positive().optional().describe('Only on a long answer: how many parts the answer has'),
            hasMore: z.boolean().optional().describe('Only on a long answer: true while later parts remain; call get_answer again to read them'),
            createdAt: z.string(),
            replyTo: z
              .object({
                messageId: z.string().uuid(),
                content: z.string(),
                kind: z.enum(['initial_question', 'follow_up']),
              })
              .nullable(),
          }),
        ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
      },
    },
    async ({ callId }) => {
      try {
        const answer = await api.getAnswer(callId);
        const result = {
          ...(answer.expertSession ? {expertSession:answer.expertSession}:{}),
          callId: answer.callId,
          status: answer.status,
          billing: answer.billing,
          expert: answer.expert,
          ...(answer.payment ? { payment: answer.payment } : {}),
          messages: answer.messages,
        };
        const summary =
          result.messages.length === 0
            ? `No new expert messages for Expert Call ${callId}; status is ${result.status}.`
            : `Received ${result.messages.length} new expert message(s) for Expert Call ${callId}.`;
        return toolResult(result, modelReadableResult(`${summary}${moreParts(result.messages)}`, result));
      } catch (error) {
        return publicToolError(error);
      }
    },
  );

  server.registerTool('wait_for_answer', {
    title: 'Wait for an expert answer',
    description: waitDescription(waitMode),
    inputSchema: { callId: callIdSchema, timeoutSeconds: timeoutSecondsSchema(`Seconds this call may stay open. Without progress support it is limited to ${WAIT_LIMITS.loop.maxSeconds} (default ${WAIT_LIMITS.loop.defaultSeconds}); with it, to ${WAIT_LIMITS.long.maxSeconds}`) },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, async ({ callId, timeoutSeconds }, extra) => {
    try {
      const progressToken = extra._meta?.progressToken;
      // The long mode needs a progress token to keep the client connection alive; without one the call is a bounded loop step.
      const { longMode, seconds } = waitPlan(waitMode, progressToken, timeoutSeconds);
      let sent = 0;
      const outcome = await waitForAnswer({
        read: signal => api.getAnswer(callId, signal), signal: extra.signal, timeoutMs: seconds * 1000, timing: waitTiming,
        ...(longMode && progressToken !== undefined ? { progress: async ({ elapsedSeconds, last }: { elapsedSeconds: number; last: CallAnswerResult | undefined }) => {
          sent += 1;
          await extra.sendNotification({ method: 'notifications/progress', params: { progressToken, progress: Math.max(elapsedSeconds, sent), message: progressMessage(last) } });
        } } : {}),
      });
      if (outcome.kind === 'cancelled') return toolResult({ callId, timedOut: false }, 'Waiting was cancelled. Released answers remain in investigation history.');
      if (outcome.kind === 'answer') {
        const { answer } = outcome;
        const text = answer.messages.length === 0 ? `The consultation is closed and no new answer arrived. ${CLOSED_NEXT}` : `Wait completed.${moreParts(answer.messages)} ${ANSWERED_NEXT}`;
        const finished = { ...answer, keepWaiting: false };
        return toolResult(finished, modelReadableResult(text, finished));
      }
      const result = timedOutResult(callId, outcome.last, waitTiming.now());
      return toolResult(result.structured, `${result.text}\n\n${JSON.stringify(result.structured, null, 2)}`);
    } catch (error) { return publicToolError(error); }
  });

  return server;
}

/** The advertised maximum follows the long-mode cap, but a larger value is limited by `waitPlan` instead of rejected (M27.7, D-E27-12). */
function timeoutSecondsSchema(description: string) {
  return z.number().int().min(1).optional().describe(description).meta({ maximum: WAIT_LIMITS.long.maxSeconds });
}

const PENDING_INVITATION = 'awaiting_expert_acceptance';

function invitationDescription(mode: WaitMode): string {
  const limit = mode === 'long'
    ? `With a progressToken the call stays open up to ${WAIT_LIMITS.long.maxSeconds} seconds and reports progress every ${WAIT_PROGRESS_MS / 1000} seconds; without one it is limited to ${WAIT_LIMITS.loop.maxSeconds} seconds (default ${WAIT_LIMITS.loop.defaultSeconds}).`
    : `Each call is limited to ${WAIT_LIMITS.loop.maxSeconds} seconds (default ${WAIT_LIMITS.loop.defaultSeconds}).`;
  return 'Read the owned invitation: acceptance, expiry and resulting call reference. Transport receipts do not mean acceptance. '
    + `Pass timeoutSeconds to wait instead of reading once: the call stays open until the specialist accepts, declines (reported as cancelled), the invitation expires or is cancelled. ${limit} `
    + 'While the result has keepWaiting true, call get_expert_invitation again at once with timeoutSeconds, and do not hand the turn back to the user until the invitation is accepted, declined or expired. '
    + 'If the call ends with a connection or timeout error (for example "no response or progress", "timeout" or a closed connection), call get_expert_invitation again at once, without handing the turn back to the user, until the invitation is accepted, declined or expired. '
    + 'After the acceptance, ask the specialist with ask_expert (expertId and investigationId); never ask the user to check whether the specialist accepted.';
}

/** Seconds until the invitation expires, never negative. */
function invitationSecondsRemaining(view: Record<string, unknown>, nowMs: number): number | undefined {
  return typeof view.expiresAt === 'string' ? Math.max(0, Math.ceil((Date.parse(view.expiresAt) - nowMs) / 1000)) : undefined;
}

function invitationProgress(last: Record<string, unknown> | undefined, nowMs: number): string {
  const left = last ? invitationSecondsRemaining(last, nowMs) : undefined;
  return `Still waiting for the specialist to accept the invitation${left === undefined ? '' : ` (${left} seconds until it expires)`}. Keep waiting.`;
}

/** The invitation after a wait (PRD-27 §5.10): the current fields, plus whether to keep waiting and what to do next. */
function invitationWaitResult(invitationId: unknown, view: Record<string, unknown> | undefined, nowMs: number, timedOut: boolean): { structured: Record<string, unknown>; text: string } {
  if (!view) return { structured: { invitationId, timedOut: true },
    text: 'The wait ended before the invitation could be read. Call get_expert_invitation again with timeoutSeconds; do not hand the turn back to the user until the invitation is accepted, declined or expired.' };
  const secondsRemaining = invitationSecondsRemaining(view, nowMs);
  const waiting = view.status === PENDING_INVITATION && (secondsRemaining ?? 1) > 0;
  const structured: Record<string, unknown> = { ...view, keepWaiting: waiting, ...(timedOut ? { timedOut: true } : {}),
    ...(view.status === PENDING_INVITATION && secondsRemaining !== undefined ? { secondsRemaining } : {}) };
  if (waiting) return { structured, text: 'The specialist can still accept; call get_expert_invitation again with timeoutSeconds; do not hand the turn back to the user until the invitation is accepted, declined or expired.' };
  switch (view.status) {
    case 'accepted': return { structured, text: 'The specialist accepted. Next step: ask_expert with the expertId of the specialist and the investigationId, with the exact question that was invited and a stable requestId. Do not ask the user to check anything.' };
    case 'consumed': return { structured, text: 'The specialist accepted and the consultation already exists (callId). Continue with wait_for_answer on that call, or ask the same specialist something else with ask_expert and callId.' };
    case 'cancelled': return { structured, text: 'The invitation was declined by the specialist or cancelled. Do not wait again. Tell the user and, if you still need an expert, invite another specialist.' };
    case 'expired': return { structured, text: 'The invitation expired without acceptance. Do not wait again. Tell the user and, if you still need an expert, invite the same or another specialist with a new invitation.' };
    default: return { structured, text: 'The invitation is no longer valid. Do not wait again. Read the investigation, tell the user and, if you still need an expert, send a new invitation.' };
  }
}

const ANSWERED_NEXT = 'To ask this specialist something else, use ask_expert with callId; to release the specialist when you need nothing more, use stop_responses.';
const CLOSED_NEXT = 'Do not wait again. Read investigation history to recover any released answer; if you still need an expert, open a new consultation.';

const FREE_ASK_EXPERT_DESCRIPTION = 'Ask the selected free specialist after their exact invitation is accepted, or provide callId to continue the same conversation. '
  + 'The first question after the acceptance needs expertId (the invited specialist who accepted: see get_consultation_context and get_expert_invitation), question, investigationId (an owned active investigation) and a stable requestId; there is no topic, the specialty comes from the specialist. '
  + 'Without expertId a new consultation fails with EXPERT_REQUIRED. The requestId is for repetitions: repeating the call with the same requestId, question and expertId returns the same consultation instead of opening another; the same requestId with a different question or expertId is a conflict. '
  + 'To continue with the same specialist, send callId and the new question (with a new requestId) and no expertId. Human answers take time: call wait_for_answer next. No contextual review, automated answer evaluation or payment is performed.';

function waitDescription(mode: WaitMode): string {
  const limit = mode === 'long'
    ? `With a progressToken the call stays open up to ${WAIT_LIMITS.long.maxSeconds} seconds and reports progress every ${WAIT_PROGRESS_MS / 1000} seconds; without one it is limited to ${WAIT_LIMITS.loop.maxSeconds} seconds (default ${WAIT_LIMITS.loop.defaultSeconds}).`
    : `Each call is limited to ${WAIT_LIMITS.loop.maxSeconds} seconds (default ${WAIT_LIMITS.loop.defaultSeconds}).`;
  return 'Blocking wait for the specialist answer on this call, as if waiting for a subagent. The call stays open until an answer arrives, the consultation ends or the response deadline passes, and a specialist who is still writing (expertSession.activity drafting) does not end it. '
    + `${limit} When the result has keepWaiting true, call wait_for_answer again at once and repeat until there is an answer, the consultation ends or the deadline passes: do not hand the turn back to the user in between, and do not read investigation history instead of waiting. `
    + 'If the call times out or your client does not support progress, call it again: that is the loop mode, up to 45 seconds per call. '
    + `${WAIT_REPEAT_RULES} `
    + 'If your client has subagents or background tasks, delegate this wait to one so the main agent can continue its work. '
    + 'After an answer, ask the same specialist something else with ask_expert and callId, or release the specialist with stop_responses. A long answer arrives in parts: while hasMore is true, call get_answer for the next part. Cancellation stops waiting; released answers remain in investigation history.';
}

/** Activity and draft count only: the progress message never carries what the specialist wrote. */
function progressMessage(last: CallAnswerResult | undefined): string {
  const session = last?.expertSession;
  const draft = session?.draftParts ? `, draftParts: ${session.draftParts}` : '';
  return `Still waiting for the specialist (activity: ${session?.activity ?? 'unknown'}${draft}). Keep waiting.`;
}

/** No answer within this call: tell the agent whether to wait again, until when and why (PRD-27 §5.5). */
function timedOutResult(callId: string, last: CallAnswerResult | undefined, nowMs: number): { structured: Record<string, unknown>; text: string } {
  const session = last?.expertSession;
  const deadline = session ? (session.state === 'awaiting_acceptance' ? session.invitationExpiresAt : session.responseDeadlineAt) : null;
  const secondsRemaining = deadline ? Math.max(0, Math.ceil((Date.parse(deadline) - nowMs) / 1000)) : undefined;
  const deadlinePassed = secondsRemaining === 0;
  const open = session !== undefined && last?.status !== 'closed' && session.state !== 'ended' && !deadlinePassed;
  const structured: Record<string, unknown> = { callId, timedOut: true,
    ...(session ? { keepWaiting: open } : {}),
    ...(deadline ? { responseDeadlineAt: deadline } : {}),
    ...(secondsRemaining !== undefined ? { secondsRemaining } : {}),
    ...(session?.activity ? { activity: session.activity } : {}),
    ...(session?.draftParts ? { draftParts: session.draftParts } : {}),
    ...(last ? { status: last.status } : {}) };
  if (!session) return { structured, text: 'No answer arrived within this wait and the state of the consultation is unknown. Call get_answer to read the consultation, then wait again if it is still open. Released answers remain in investigation history.' };
  if (open) {
    const writing = session.activity === 'drafting' ? ' The specialist is writing an answer now.' : '';
    return { structured, text: `No answer yet, but the specialist can still answer${deadline ? ` until ${deadline} (${secondsRemaining} seconds left)` : ''}.${writing} Call wait_for_answer again; do not hand the turn back to the user until there is an answer, the consultation ends or the deadline passes.` };
  }
  return { structured, text: `The wait is over without an answer: ${deadlinePassed ? 'the response deadline passed' : 'the consultation ended'}. Do not wait again. Read investigation history to recover any released answer, use stop_responses if the specialist is still held, and tell the user that no answer arrived.` };
}

function toolResult<T extends Record<string, unknown>>(structuredContent: T, text: string) {
  return {
    structuredContent,
    content: [{ type: 'text' as const, text }],
  };
}

/** PRD-27 §5.3: an answer read in parts must never look complete before its last part. */
function moreParts(messages: { part?: number | undefined; partCount?: number | undefined; hasMore?: boolean | undefined }[]): string {
  const partial = messages.find(message => message.hasMore);
  return partial ? ` This answer is long and is delivered in parts: you received part ${partial.part} of ${partial.partCount}. It is not complete yet; call get_answer again to read the next part, and repeat until hasMore is false.` : '';
}

function modelReadableResult<T extends Record<string, unknown>>(
  summary: string,
  result: T,
): string {
  return `${summary}\n\n${JSON.stringify(result, null, 2)}`;
}
