import { paymentSummarySchema } from '../payments/schema.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AskHumanApi } from './api-client.js';
import { publicToolError } from './api-client.js';
import { CONSULTATION_INSTRUCTIONS } from './instructions.js';
import { consultationContextSchema, publicExpertSchema, sessionDetailSchema, startSessionSchema } from '../consultations/schema.js';

const SERVER_NAME = 'askhuman';
const SERVER_VERSION = '0.3.0';

const callIdSchema = z
  .string()
  .uuid()
  .describe('The Expert Call identifier returned by ask_expert');
const statusSchema = z.enum(['open', 'answered', 'closed', 'awaiting_deposit']);

export function createAskHumanMcpServer(api: AskHumanApi): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions: CONSULTATION_INSTRUCTIONS,
    },
  );

  server.registerTool('get_consultation_context', {
    title: 'Plan human consultations', description: 'Discover exact specialties, availability, fixed round price, response windows and persistent general budget before proposing spending. SOL costs are separate.',
    inputSchema: {}, outputSchema: consultationContextSchema.shape,
    annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  }, async () => { try { const result = await api.getConsultationContext(); return toolResult(result, modelReadableResult('Current consultation context.', result)); } catch (error) { return publicToolError(error); } });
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

  server.registerTool('stop_responses', {
    title: 'Stop collecting expert responses',
    description: 'Interrupt the current call response period before its deadline, in free or paid mode. Stop new answers and reminders; already accepted answers remain available after payment finality. Deposits follow normal refund deadlines. This does not end the session budget.',
    inputSchema: { callId: callIdSchema },
    outputSchema: { callId: z.string().uuid(), status: statusSchema, billing: z.enum(['free', 'paid']), expert: publicExpertSchema, payment: paymentSummarySchema.optional() },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
  }, async ({ callId }) => {
    try {
      const result = await api.stopResponses(callId);
      return toolResult(result, modelReadableResult('Response collection stopped. Accepted answers and payment recovery continue.', result));
    } catch (error) { return publicToolError(error); }
  });

  server.registerTool(
    'ask_expert',
    {
      title: 'Ask a human expert',
      description:
        'Open a focused human consultation. A paid round deposits fund plus fee within the authorized session and persistent general budget. Save its call ID; human responses take time. Billing follows the expert settings at quote time; free rounds need no session and spend nothing. Select expertId when a topic has mixed billing modes or for another perspective.',
      inputSchema: {
        sessionId: z.string().uuid().optional().describe('Required for a paid round: user-authorized session'),
        requestId: z.string().uuid().optional().describe('Required for paid work: stable operation UUID; reuse only with identical terms'),
        expertId: z.string().uuid().optional().describe('Choose an exact discovered expert, including a different expert for an independent perspective'),
        question: z
          .string()
          .trim()
          .min(1)
          .max(4000)
          .describe('A precise, clear and actionable question reformulated from the user intent with relevant known context'),
        topic: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .describe('Expert specialty used for exact, case-insensitive routing'),
      },
      outputSchema: {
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
        const result = await api.askExpert(question, topic, {
          ...(options.sessionId ? { sessionId: options.sessionId } : {}),
          ...(options.requestId ? { requestId: options.requestId } : {}),
          ...(options.expertId ? { expertId: options.expertId } : {}),
        });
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
      description: 'Clarify or deepen an existing expert answer. Billing is resolved again for each follow-up and can change between free and paid. Each paid follow-up creates a new escrow and consumes session/general authorization. Free follow-ups need no session or deposit. Wait for the pending answer before submitting.',
      inputSchema: {
        callId: callIdSchema,
        sessionId: z.string().uuid().optional().describe('Required for this separately paid follow-up round'),
        requestId: z.string().uuid().optional().describe('Stable paid operation UUID; reuse on retries with identical terms'),
        message: z.string().trim().min(1).max(4000).describe('The follow-up question'),
      },
      outputSchema: {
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
        const result = await api.sendFollowup(callId, message, {
          ...(options.sessionId ? { sessionId: options.sessionId } : {}),
          ...(options.requestId ? { requestId: options.requestId } : {}),
        });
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
        callId: z.string().uuid(),
        status: statusSchema,
        billing: z.enum(['free', 'paid']),
        expert: publicExpertSchema,
        payment: paymentSummarySchema.optional(),
        messages: z.array(
          z.object({
            id: z.string().uuid(),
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
