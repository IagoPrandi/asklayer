import { paymentSummarySchema } from '../payments/schema.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { AskHumanApi } from './api-client.js';
import { publicToolError } from './api-client.js';

const SERVER_NAME = 'askhuman';
const SERVER_VERSION = '0.2.0';

const callIdSchema = z
  .string()
  .uuid()
  .describe('The Expert Call identifier returned by ask_expert');
const statusSchema = z.enum(['open', 'answered', 'closed', 'awaiting_deposit']);
const expertOutputSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  specialty: z.string(),
});

export function createAskHumanMcpServer(api: AskHumanApi): McpServer {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        'Use ask_expert when current human expertise is needed. Save its callId. Poll get_answer for new expert replies, and use send_followup only within that same call.',
    },
  );

  server.registerTool(
    'ask_expert',
    {
      title: 'Ask a human expert',
      description:
        'Open an Expert Call for a question that needs current human knowledge. With payments enabled, deposit the quoted fund plus fee from the configured devnet buyer wallet, within its local per-call limit. Returns the call ID and payment receipt.',
      inputSchema: {
        question: z
          .string()
          .trim()
          .min(1)
          .max(4000)
          .describe('The focused question for the expert'),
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
        expert: expertOutputSchema,
        payment: paymentSummarySchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ question, topic }) => {
      try {
        const result = await api.askExpert(question, topic);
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
      description: 'Send a follow-up question in an existing Expert Call. In a paid call, open a new escrow round and deposit fund plus fee within the configured per-call limit before dispatch.',
      inputSchema: {
        callId: callIdSchema,
        message: z.string().trim().min(1).max(4000).describe('The follow-up question'),
      },
      outputSchema: {
        messageId: z.string().uuid(),
        status: statusSchema,
        payment: paymentSummarySchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: true,
      },
    },
    async ({ callId, message }) => {
      try {
        const result = await api.sendFollowup(callId, message);
        const summary = `Follow-up accepted; Expert Call ${callId} is ${result.status}.`;
        return toolResult(result, result.payment ? modelReadableResult(summary, result) : summary);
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
        expert: expertOutputSchema,
        payment: paymentSummarySchema.optional(),
        messages: z.array(
          z.object({
            id: z.string().uuid(),
            author: z.literal('expert'),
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
