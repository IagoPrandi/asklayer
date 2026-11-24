import { invitationInputSchema } from '../whatsapp/invitations.js';
import { paymentSummarySchema } from '../payments/schema.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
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

export function createAskHumanMcpServer(api: AskHumanApi, instructions = CONSULTATION_INSTRUCTIONS, financialTools = true): McpServer {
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
    {name:'invite_expert',description:'Send a WhatsApp invitation with the required non-identifying summary for an exact investigation question and billing mode. Write the question in the selected specialist’s interactionLanguage. No consultation, deposit or question dispatch occurs until exact authenticated ACCEPT and ask_expert. Requires explicit expertId and owner access.',schema:invitationInputSchema.extend(idInput)},
    {name:'get_expert_invitation',description:'Read owned invitation acceptance, expiry and resulting call reference. Transport receipts do not mean acceptance.',schema:z.object({...idInput,invitationId:z.string().uuid()})},
    {name:'cancel_expert_invitation',description:'Cancel an unconsumed owned invitation. A consumed invitation keeps its consultation; use stop_responses for that call.',schema:z.object({...idInput,invitationId:z.string().uuid()})},
    { name:'create_investigation', description:'Create a private, persistent dossier. This grants no spending permission. Requires the configured owner access token.', schema:investigationInputSchema },
    { name:'get_investigation', description:'Recover objective, versioned synthesis, time limits, costs, pending calls and feedback coverage. Does not consume answers.', schema:z.object(idInput) },
    { name:'update_investigation', description:'Update sanitized facts, hypotheses, gaps, decisions and an attributed report v1. Claims distinguish expert_finding from inference/hypothesis; disagreements cite distinct answers. Include all references in sourceAnswerIds. Completion requires a structured report. Use expectedVersion. Pausing blocks new questions but does not stop pending collection or financial recovery.'
      + (financialTools ? '' : ' Before completion, stop collection and record agent feedback for every released answer, including answers omitted from the report.'), schema:investigationUpdateSchema.extend(idInput) },
    { name:'get_investigation_history', description:'Read authorized paginated questions and released answers after restart, including consumed replies. Each released answer provides its ID, version and feedback status. Keep attribution; held answers remain hidden.', schema:z.object({...idInput,cursor:z.string().uuid().optional(),limit:z.number().int().min(1).max(100).optional()}) },
    { name:'get_answer_feedback', description:'Review private answer feedback, distinct agent/user versions and actual sharing states. Authenticated, paginated and free.', schema:z.object({...idInput,cursor:z.string().uuid().optional(),limit:z.number().int().min(1).max(100).optional()}) },
    { name:'record_answer_feedback', description:'Record private feedback for the exact released answer ID and version. Use origin agent for your assessment and not_assessed for criteria with insufficient evidence. Use specialistComment for feedback prepared for the specialist, separate from the private comment and safety signals. This tool does not send feedback.', schema:feedbackInputSchema.extend(idInput) },
    { name:'share_answer_feedback', description:'Only after explicit user choice and preview: send selected dimensions and the sanitized comment to the answer author. No work or payment is requested. delivery_unknown requires reconciliation, never blind retry.', schema:shareFeedbackSchema.extend({...idInput,feedbackId:z.string().uuid()}) },
  ];
  for (const operation of operations) server.registerTool(operation.name,{
    description:operation.description,inputSchema:operation.schema,
    annotations:{readOnlyHint:operation.name.startsWith('get_'),destructiveHint:false,openWorldHint:['share_answer_feedback','invite_expert'].includes(operation.name)},
  },async (input:Record<string,unknown>)=>{
    try {
      if (!api.interaction) throw new Error('This client does not support investigation operations');
      const result = await api.interaction(operation.name,input);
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
    description: financialTools ? 'Interrupt the current call response period before its deadline, in free or paid mode. Stop new answers and reminders; already accepted answers remain available after payment finality. Deposits follow normal refund deadlines. This does not end the session budget.' : 'End this owned free consultation, stop new answers and reminders, and release the specialist. Already confirmed answers remain available.',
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
        financialTools ? 'Open a focused human consultation, or provide callId to continue the same specialist conversation. A paid round deposits fund plus fee within the authorized session and persistent general budget. Save its call ID; human responses take time. Billing follows the expert settings at quote time; free rounds need no session and spend nothing. Select expertId when a topic has mixed billing modes or for another perspective.' : 'Ask the selected free specialist after their exact invitation is accepted, or provide callId to continue the same conversation. Use an owned active investigation and stable requestId. Human answers take time; no contextual review, automated answer evaluation or payment is performed.',
      inputSchema: {
        ...(financialTools ? { sessionId: z.string().uuid().optional().describe('Required for a paid round: user-authorized session') } : {}),
        requestId: z.string().uuid().optional().describe(financialTools ? 'Required for paid work: stable operation UUID; reuse only with identical terms' : 'Stable operation UUID; reuse on retries only with identical terms'),
        callId: callIdSchema.optional().describe('Continue the existing consultation with the same specialist'),
        expertId: z.string().uuid().optional().describe('Choose an exact discovered expert for a new consultation'),
        investigationId:z.string().uuid().optional(),
        question: questionSchema.describe(financialTools ? 'Prefer version 1 structure: objective, sanitized context, separate facts/hypotheses, questions array, constraints and expectedResponse. Every input passes privacy inspection before quotation.' : 'Prefer version 1: objective, user-selected context, facts/hypotheses, questions, constraints and expectedResponse. This release forwards content without contextual review.'),
        topic: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe('Expert specialty used for exact, case-insensitive routing').optional(),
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
    async ({ question, topic, callId, ...options }) => {
      try {
        const cleanOptions = Object.fromEntries(Object.entries(options).filter(([,value])=>value!==undefined));
        if (callId) {
          if (topic || options.expertId) throw new Error('Do not provide topic or expertId when continuing a call');
          const result = await api.sendFollowup(callId, question, cleanOptions);
          return toolResult({ ...result, callId }, modelReadableResult('Question accepted for the existing consultation.', { ...result, callId }));
        }
        if (!topic) throw new Error('A topic is required for a new consultation');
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
        'Return new, not-yet-delivered expert messages and the exact prompt each one answers. A successful read consumes the returned messages. A long answer arrives in parts of about 20,000 characters: while a message has hasMore true, call get_answer again for the next part, and do not treat the answer as complete before the last one. expertSession.activity shows whether the specialist is writing (drafting) without revealing the text.',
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
    description: 'Wait up to the requested limit for new messages on this call. Cancellation stops waiting; released answers remain in investigation history.',
    inputSchema: { callId: callIdSchema, timeoutSeconds: z.number().int().min(1).max(25).default(20) },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  }, async ({ callId, timeoutSeconds }, extra) => {
    try {
      const deadline = Date.now() + timeoutSeconds * 1000;
      const waitSignal = AbortSignal.any([extra.signal, AbortSignal.timeout(timeoutSeconds * 1000)]);
      while (!waitSignal.aborted) {
        let onAbort: (() => void) | undefined;
        const aborted = new Promise<null>(resolve => {
          onAbort = () => resolve(null);
          if (waitSignal.aborted) onAbort();
          else waitSignal.addEventListener('abort', onAbort, { once: true });
        });
        let answer;
        try { answer = await Promise.race([aborted, api.getAnswer(callId, waitSignal)]); }
        catch (error) { if (waitSignal.aborted) break; throw error; }
        finally { if (onAbort) waitSignal.removeEventListener('abort', onAbort); }
        if (!answer) break;
        if (answer.messages.length || answer.status === 'closed' || Date.now() >= deadline)
          return toolResult(answer, modelReadableResult(`Wait completed.${moreParts(answer.messages)}`, answer));
        await new Promise<void>(resolve => {
          const timer = setTimeout(done, Math.min(2000, Math.max(0, deadline - Date.now())));
          function done() { clearTimeout(timer); waitSignal.removeEventListener('abort', done); resolve(); }
          waitSignal.addEventListener('abort', done, { once: true });
          if (waitSignal.aborted) done();
        });
      }
      const text = extra.signal.aborted ? 'Waiting was cancelled.' : 'The waiting limit elapsed.';
      return toolResult({ callId, timedOut: !extra.signal.aborted }, `${text} Read investigation history to recover any released answers.`);
    } catch (error) { return publicToolError(error); }
  });

  return server;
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
