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
const SERVER_VERSION = '0.4.0';
// Public free ingress already caps bodies at 16 KiB. Even the widest structured reports fit well under this element count.
const FREE_TOOL_INPUT_MAX_ELEMENTS = 2_048;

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
    {name:'invite_expert',description:'Send a generic WhatsApp invitation for an exact investigation question and billing mode. Write the question in the selected specialist’s interactionLanguage. No consultation, deposit or question dispatch occurs until exact authenticated ACCEPT and ask_expert. Requires explicit expertId and owner access.',schema:invitationInputSchema.extend(idInput)},
    {name:'get_expert_invitation',description:'Read owned invitation acceptance, expiry and resulting call reference. Transport receipts do not mean acceptance.',schema:z.object({...idInput,invitationId:z.string().uuid()})},
    {name:'cancel_expert_invitation',description:'Cancel an unconsumed owned invitation. A consumed invitation keeps its consultation; use stop_responses for that call.',schema:z.object({...idInput,invitationId:z.string().uuid()})},
    { name:'create_investigation', description:'Create a private, persistent dossier. This grants no spending permission. Requires the configured owner access token.', schema:investigationInputSchema },
    { name:'get_investigation', description:'Recover objective, versioned synthesis, round/time limits, costs, pending calls and feedback coverage. Does not consume answers.', schema:z.object(idInput) },
    { name:'update_investigation', description:'Update sanitized facts, hypotheses, gaps, decisions and an attributed report v1. Claims distinguish expert_finding from inference/hypothesis; disagreements cite distinct answers. Include all references in sourceAnswerIds. Completion requires a structured report. Use expectedVersion. Pausing blocks new questions but does not stop pending collection or financial recovery.', schema:investigationUpdateSchema.extend(idInput) },
    { name:'get_investigation_history', description:'Read authorized paginated questions and released answers after restart, including consumed replies. Keep attribution; held answers remain hidden.', schema:z.object({...idInput,cursor:z.string().uuid().optional(),limit:z.number().int().min(1).max(100).optional()}) },
    { name:'get_answer_feedback', description:'Review private answer feedback, distinct agent/user versions and actual sharing states. Authenticated, paginated and free.', schema:z.object({...idInput,cursor:z.string().uuid().optional(),limit:z.number().int().min(1).max(100).optional()}) },
    { name:'record_answer_feedback', description:'Record free private feedback for the exact delivered answer version, with agent/user origins distinct. Missing feedback stays feedback_pending; never infer factual truth.', schema:feedbackInputSchema.extend(idInput) },
    { name:'share_answer_feedback', description:'Only after explicit user choice and preview: send selected dimensions and the sanitized comment to the answer author. No work or payment is requested. delivery_unknown requires reconciliation, never blind retry.', schema:shareFeedbackSchema.extend({...idInput,feedbackId:z.string().uuid()}) },
  ];
  for (const operation of operations) server.registerTool(operation.name,{
    description:operation.description,inputSchema:operation.schema.shape,
    annotations:{readOnlyHint:operation.name.startsWith('get_'),destructiveHint:false,openWorldHint:['share_answer_feedback','invite_expert'].includes(operation.name)},
  },async (input:Record<string,unknown>)=>{
    try {
      if (!api.interaction) throw new Error('This client does not support investigation operations');
      const result = await api.interaction(operation.name,input);
      return toolResult(result,modelReadableResult(operation.description,result));
    } catch(error) {return publicToolError(error);}
  });

  server.registerTool('get_consultation_context', {
    title: 'Plan human consultations', description: financialTools ? 'Discover exact specialties, availability, fixed round price, response windows and persistent general budget before proposing spending. SOL costs are separate.' : 'Discover registered free specialists, specialties, participation availability and the first-release content policy. No wallet or payment is required.',
    inputSchema: expertFilterSchema.shape, outputSchema: consultationContextSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async input => { try { const filters=Object.fromEntries(Object.entries(input).filter(([,v])=>v!==undefined)) as ExpertFilters;const result = await api.getConsultationContext(filters); return toolResult(result, modelReadableResult('Current consultation context.', result)); } catch (error) { return publicToolError(error); } });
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
      title: 'Ask a human expert',
      description:
        financialTools ? 'Open a focused human consultation. A paid round deposits fund plus fee within the authorized session and persistent general budget. Save its call ID; human responses take time. Billing follows the expert settings at quote time; free rounds need no session and spend nothing. Select expertId when a topic has mixed billing modes or for another perspective.' : 'Ask the selected free specialist after their exact invitation is accepted. Use an owned active investigation and stable requestId. Human answers take time; no contextual review, automated answer evaluation or payment is performed.',
      inputSchema: {
        ...(financialTools ? { sessionId: z.string().uuid().optional().describe('Required for a paid round: user-authorized session') } : {}),
        requestId: z.string().uuid().optional().describe(financialTools ? 'Required for paid work: stable operation UUID; reuse only with identical terms' : 'Stable operation UUID; reuse on retries only with identical terms'),
        expertId: z.string().uuid().optional().describe('Choose an exact discovered expert, including a different expert for an independent perspective'),
        investigationId:z.string().uuid().optional(),
        question: questionSchema.describe(financialTools ? 'Prefer version 1 structure: objective, sanitized context, separate facts/hypotheses, questions array, constraints and expectedResponse. Every input passes privacy inspection before quotation.' : 'Prefer version 1: objective, user-selected context, facts/hypotheses, questions, constraints and expectedResponse. This release forwards content without contextual review.'),
        topic: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe('Expert specialty used for exact, case-insensitive routing'),
      },
      outputSchema: {
        expertSession:expertSessionSchema.optional(),
        deliveryStatus:z.enum(['pending','delivered','delivery_unknown']).optional(),
        callId: z.string().uuid(),
        status: statusSchema,
        billing: z.enum(['free', 'paid']),
        expert: publicExpertSchema,
        payment: paymentSummarySchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ question, topic, ...options }) => {
      try {
        const result = await api.askExpert(question, topic, Object.fromEntries(Object.entries(options).filter(([,value])=>value!==undefined)));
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
    'send_followup',
    {
      title: 'Send an expert follow-up',
      description: financialTools ? 'Clarify or deepen an existing expert answer. Billing is resolved again for each follow-up and can change between free and paid. Each paid follow-up creates a new escrow and consumes session/general authorization. Free follow-ups need no session or deposit. Wait for the pending answer before submitting.' : 'Continue this owned free consultation with the same specialist. Wait for the pending answer before submitting; no review, evaluation or payment layer is required.',
      inputSchema: {
        callId: callIdSchema,
        ...(financialTools ? { sessionId: z.string().uuid().optional().describe('Required for this separately paid follow-up round') } : {}),
        requestId: z.string().uuid().optional().describe(financialTools ? 'Stable paid operation UUID; reuse on retries with identical terms' : 'Stable operation UUID; reuse on retries only with identical terms'),
        investigationId:z.string().uuid().optional(),
        message: questionSchema.describe('A focused, sanitized follow-up in the call’s specialist interactionLanguage, with numbered questions rendered on separate lines'),
      },
      outputSchema: {
        deliveryStatus:z.enum(['pending','delivered','delivery_unknown']).optional(),
        messageId: z.string().uuid(),
        status: statusSchema,
        billing: z.enum(['free', 'paid']),
        payment: paymentSummarySchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ callId, message, ...options }) => {
      try {
        const result = await api.sendFollowup(callId, message, Object.fromEntries(Object.entries(options).filter(([,value])=>value!==undefined)));
        const summary = `Follow-up accepted; Expert Call ${callId} is ${result.status}.`;
        return toolResult(result, modelReadableResult(summary, result));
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
        'Return new, not-yet-delivered expert messages and the exact prompt each one answers. A successful read consumes the returned messages.',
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
        return toolResult(result, modelReadableResult(summary, result));
      } catch (error) {
        return publicToolError(error);
      }
    },
  );

  return server;
}

function toolResult<T extends Record<string, unknown>>(structuredContent: T, text: string) {
  return {
    structuredContent,
    content: [{ type: 'text' as const, text }],
  };
}

function modelReadableResult<T extends Record<string, unknown>>(
  summary: string,
  result: T,
): string {
  return `${summary}\n\n${JSON.stringify(result, null, 2)}`;
}
