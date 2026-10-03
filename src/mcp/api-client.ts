import { paymentSummarySchema } from '../payments/schema.js';
import { z } from 'zod';

const callStatusSchema = z.enum(['open', 'answered', 'closed', 'awaiting_deposit']);
const expertSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
  specialty: z.string(),
});
const callSummarySchema = z.object({
  callId: z.string().uuid(),
  status: callStatusSchema,
  expert: expertSchema,
  payment: paymentSummarySchema.optional(),
});
const followupSchema = z.object({
  messageId: z.string().uuid(),
  status: callStatusSchema,
});
const callAnswerSchema = callSummarySchema.extend({
  originalQuestion: z.string(),
  topic: z.string(),
  createdAt: z.string(),
  messages: z.array(
    z.object({
      id: z.string().uuid(),
      author: z.literal('expert'),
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
});

export type CallSummaryResult = z.infer<typeof callSummarySchema>;
export type FollowupResult = z.infer<typeof followupSchema>;
export type CallAnswerResult = z.infer<typeof callAnswerSchema>;

export interface AskHumanApi {
  askExpert(question: string, topic: string): Promise<CallSummaryResult>;
  sendFollowup(callId: string, message: string): Promise<FollowupResult>;
  getAnswer(callId: string): Promise<CallAnswerResult>;
}

export class AskHumanApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
  ) {
    super(message);
    this.name = 'AskHumanApiError';
  }
}

interface HttpAskHumanApiOptions {
  baseUrl: string;
  timeoutMs?: number;
  fetchImplementation?: typeof fetch;
}

export class HttpAskHumanApi implements AskHumanApi {
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;
  private readonly fetchImplementation: typeof fetch;

  constructor({
    baseUrl,
    timeoutMs = 10_000,
    fetchImplementation = fetch,
  }: HttpAskHumanApiOptions) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.timeoutMs = timeoutMs;
    this.fetchImplementation = fetchImplementation;
  }

  async askExpert(question: string, topic: string): Promise<CallSummaryResult> {
    return callSummarySchema.parse(
      await this.request('/calls', { method: 'POST', body: { question, topic } }),
    );
  }

  async sendFollowup(callId: string, message: string): Promise<FollowupResult> {
    return followupSchema.parse(
      await this.request(`/calls/${encodeURIComponent(callId)}/messages`, {
        method: 'POST',
        body: { message },
      }),
    );
  }

  async getAnswer(callId: string): Promise<CallAnswerResult> {
    return callAnswerSchema.parse(
      await this.request(`/calls/${encodeURIComponent(callId)}`, { method: 'GET' }),
    );
  }

  private async request(
    path: string,
    options: { method: 'GET' | 'POST'; body?: Record<string, string> },
  ): Promise<unknown> {
    const url = new URL(path.replace(/^\//, ''), this.baseUrl);
    let response: Response;

    try {
      const requestInit: RequestInit = {
        method: options.method,
        signal: AbortSignal.timeout(this.timeoutMs),
      };
      if (options.body) {
        requestInit.headers = { 'content-type': 'application/json' };
        requestInit.body = JSON.stringify(options.body);
      }
      response = await this.fetchImplementation(url, requestInit);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unknown network error';
      throw new AskHumanApiError('BACKEND_UNAVAILABLE', `Backend request failed: ${message}`, 503);
    }

    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const parsedError = z
        .object({ error: z.object({ code: z.string(), message: z.string() }) })
        .safeParse(payload);
      throw new AskHumanApiError(
        parsedError.success ? parsedError.data.error.code : 'BACKEND_ERROR',
        parsedError.success ? parsedError.data.error.message : `Backend returned HTTP ${response.status}`,
        response.status,
      );
    }

    return payload;
  }
}

function normalizeBaseUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('ASKHUMAN_API_URL must use http or https');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}
