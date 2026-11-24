import { randomUUID } from 'node:crypto';
import { paymentSummarySchema } from '../payments/schema.js';
import { z } from 'zod';
import { consultationContextSchema, expertSessionSchema, publicExpertSchema, sessionDetailSchema, type ConsultationOptions, type StartSessionInput, type SessionDetail, type ConsultationContext } from '../consultations/schema.js';
import { paymentErrorMessage } from '../solana/errors.js';
import { BuyerPaymentError, type BuyerPaymentSigner } from '../solana/buyer.js';
import type { QuestionInput,ExpertFilters } from '../interactions/schema.js';

const callStatusSchema = z.enum(['open', 'answered', 'closed', 'awaiting_deposit']);
const callSummarySchema = z.object({
  warning: z.string().optional(),
  expertSession:expertSessionSchema.optional(),
  deliveryStatus:z.enum(['pending','delivered','delivery_unknown']).optional(),
  callId: z.string().uuid(),
  status: callStatusSchema,
  billing: z.enum(['free', 'paid']),
  expert: publicExpertSchema,
  payment: paymentSummarySchema.optional(),
});
const followupSchema = z.object({
  warning: z.string().optional(),
  deliveryStatus:z.enum(['pending','delivered','delivery_unknown']).optional(),
  messageId: z.string().uuid(),
  status: callStatusSchema,
  billing: z.enum(['free', 'paid']),
  payment: paymentSummarySchema.optional(),
});
const callAnswerSchema = callSummarySchema.extend({
  originalQuestion: z.string(),
  topic: z.string(),
  createdAt: z.string(),
  messages: z.array(
    z.object({
      id: z.string().uuid(),
      version:z.number().int().positive().optional(),
      author: z.literal('expert'),
      billing: z.enum(['free', 'paid']),
      round: z.number().int().positive().optional(),
      content: z.string(),
      part: z.number().int().positive().optional(),
      partCount: z.number().int().positive().optional(),
      hasMore: z.boolean().optional(),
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
  getServiceStatus?(): Promise<Record<string, unknown>>;
  getConsultationContext(filters?:ExpertFilters): Promise<ConsultationContext>;
  startSession(input: Omit<StartSessionInput, 'buyerWallet'>): Promise<SessionDetail>;
  getSession(sessionId: string): Promise<SessionDetail>;
  endSession(sessionId: string): Promise<SessionDetail>;
  stopResponses(callId: string): Promise<CallSummaryResult>;
  /** `topic` is absent in the free MCP flow: the specialty comes from the selected specialist. */
  askExpert(question: QuestionInput, topic: string | undefined, options?: ConsultationOptions): Promise<CallSummaryResult>;
  sendFollowup(callId: string, message: QuestionInput, options?: ConsultationOptions): Promise<FollowupResult>;
  getAnswer(callId: string, signal?: AbortSignal): Promise<CallAnswerResult>;
  /** The signal lets a client cancel a long read (the wait for an invitation); an implementation without cancellable reads ignores it. */
  interaction?(operation:string,input:Record<string,unknown>,signal?:AbortSignal):Promise<Record<string,unknown>>;
}

export class AskHumanApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly statusCode: number,
    readonly recovery?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AskHumanApiError';
  }
}

interface HttpAskHumanApiOptions {
  accessToken?: string;
  baseUrl: string;
  timeoutMs?: number;
  fetchImplementation?: typeof fetch;
  buyer?: BuyerPaymentSigner;
}

export class HttpAskHumanApi implements AskHumanApi {
  private readonly accessToken: string | undefined;
  private readonly baseUrl: URL;
  private readonly timeoutMs: number;
  private readonly fetchImplementation: typeof fetch;
  private readonly buyer: BuyerPaymentSigner | undefined;
  private paying = false;

  constructor({
    baseUrl,
    // Native privacy review can require multiple inspections in one mutation.
    timeoutMs = 300_000,
    fetchImplementation = fetch,
    buyer,
    accessToken,
  }: HttpAskHumanApiOptions) {
    this.baseUrl = normalizeBaseUrl(baseUrl);
    this.timeoutMs = timeoutMs;
    this.fetchImplementation = fetchImplementation;
    this.buyer = buyer;
    this.accessToken = accessToken;
  }

  async getConsultationContext(filters:ExpertFilters={}): Promise<ConsultationContext> {
    const query=new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
    if(this.buyer)query.set('buyerWallet',this.buyer.wallet);
    const context = consultationContextSchema.parse(await this.request(`/consultation-context${query.size ? `?${query}` : ''}`, { method: 'GET' }));
    if (this.buyer && context.budget?.totalAmount !== this.buyer.totalBudget.toString())
      throw new AskHumanApiError('BUDGET_CONFIG_MISMATCH', 'Buyer and backend must use the same general budget configuration', 409);
    return context;
  }
  async startSession(input: Omit<StartSessionInput, 'buyerWallet'>): Promise<SessionDetail> {
    if (!this.buyer) throw new AskHumanApiError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid sessions require the buyer signer through MCP stdio', 503);
    await this.getConsultationContext();
    return sessionDetailSchema.parse(await this.request('/sessions', { method: 'POST', body: { ...input, buyerWallet: this.buyer.wallet } }));
  }
  async getSession(sessionId: string): Promise<SessionDetail> {
    const session = sessionDetailSchema.parse(await this.request(`/sessions/${encodeURIComponent(sessionId)}`, { method: 'GET' }));
    if (this.buyer && session.buyerWallet !== this.buyer.wallet) throw new AskHumanApiError('SESSION_BUYER_MISMATCH', 'The session belongs to another buyer', 409);
    return session;
  }
  async endSession(sessionId: string): Promise<SessionDetail> {
    if (this.buyer) await this.getSession(sessionId);
    return sessionDetailSchema.parse(await this.request(`/sessions/${encodeURIComponent(sessionId)}/end`, { method: 'POST' }));
  }
  async stopResponses(callId: string): Promise<CallSummaryResult> {
    return callSummarySchema.parse(await this.request(`/calls/${encodeURIComponent(callId)}/stop-responses`, { method: 'POST' }));
  }
  private requireSession(options: ConsultationOptions) {
    if (this.buyer && (!options.sessionId || !options.requestId)) throw new AskHumanApiError('SESSION_REQUIRED', 'Paid calls require sessionId and a stable requestId; authorize a session first', 400);
  }
  async askExpert(question: QuestionInput, topic: string | undefined, options: ConsultationOptions = {}): Promise<CallSummaryResult> {
    if (this.buyer && this.paying)
      throw new AskHumanApiError(
        'BUYER_CALL_IN_PROGRESS',
        'A buyer call is already in progress',
        409,
      );
    if (this.buyer) this.paying = true;
    try {
      const call = callSummarySchema.parse(
        await this.request('/calls', {
          method: 'POST',
          body: { question, topic, ...options, ...(this.buyer ? { buyerWallet: this.buyer.wallet } : {}) },
        }),
      );
      this.validateBilling(call);
      if (call.billing === 'free') return call;
      this.requireSession(options);
      if (!this.buyer)
        throw new AskHumanApiError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid calls require the buyer signer through MCP stdio', 503);
      if (!call.payment) throw new AskHumanApiError('PAYMENT_QUOTE_REQUIRED', 'The backend did not return a paid quote', 502);
      if (call.payment.round !== 1)
        throw new AskHumanApiError('PAYMENT_QUOTE_INVALID', 'An initial call must quote round one', 502);
      if (call.payment.status === 'awaiting_deposit' && call.status !== 'awaiting_deposit') throw new AskHumanApiError('PAYMENT_QUOTE_REQUIRED', 'The backend did not return a paid quote awaiting deposit', 502);
      if (call.payment.status !== 'awaiting_deposit') return call;
      if (call.payment.sessionId !== options.sessionId) throw new AskHumanApiError('SESSION_BUYER_MISMATCH', 'The quote does not belong to the requested session', 502);
      return { ...call, ...await this.fundRound(call.callId, call.payment) };
    } finally {
      this.paying = false;
    }
  }

  private async fundRound(
    callId: string,
    payment: z.infer<typeof paymentSummarySchema>,
  ) {
    const buyer = this.buyer;
    if (!buyer)
      throw new AskHumanApiError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid calls require the buyer signer through MCP stdio', 503);
    if (payment.depositSignature) throw new AskHumanApiError('DEPOSIT_INTENT_EXISTS', 'Reconcile the recorded deposit before attempting another submission', 409,
      { callId, escrow: payment.escrow, depositSignature: payment.depositSignature });
    const depositSignature = await buyer.deposit(callId, payment, async (signature, lastValidBlockHeight) => {
      try {
        const saved = paymentSummarySchema.parse(await this.request(`/calls/${encodeURIComponent(callId)}/payment-intent`, {
          method: 'POST', body: { round: payment.round, signature, lastValidBlockHeight },
        }));
        if (!samePaymentTerms(payment, saved) || saved.depositSignature !== signature || saved.sessionBudget?.general.totalAmount !== buyer.totalBudget.toString())
          throw new AskHumanApiError('PAYMENT_INTENT_MISMATCH', 'The backend did not persist the expected deposit intent', 502);
      } catch (error) {
        throw new BuyerPaymentError(error instanceof AskHumanApiError ? error.code : 'PAYMENT_INTENT_RECORD_FAILED');
      }
    });
    try {
      const confirmation = z
        .object({ callId: z.string().uuid(), payment: paymentSummarySchema })
        .parse(
          await this.request(`/calls/${encodeURIComponent(callId)}/payment`, {
            method: 'POST',
            body: { signature: depositSignature },
          }),
        );
      if (
        confirmation.callId !== callId ||
        !samePaymentTerms(payment, confirmation.payment) ||
        !['funded', 'settling', 'settled'].includes(confirmation.payment.status)
      )
        throw new AskHumanApiError(
          'PAYMENT_NOT_ACCEPTED',
          'The backend has not accepted the deposit',
          502,
        );
      return {
        status: confirmation.payment.status === 'settled' ? 'answered' as const : 'open' as const,
        payment: {
          ...confirmation.payment,
          depositSignature,
          explorerUrl: buyer.explorerUrl(
            confirmation.payment.settleSignature ?? depositSignature,
          ),
        },
      };
    } catch (error) {
      throw new AskHumanApiError(
        error instanceof AskHumanApiError ? error.code : 'PAYMENT_CONFIRMATION_FAILED',
        'Deposit was sent. Reconcile this call before opening another paid call.',
        503,
        { callId, escrow: payment.escrow, depositSignature },
      );
    }
  }

  async sendFollowup(callId: string, message: QuestionInput, options: ConsultationOptions = {}): Promise<FollowupResult> {
    if (this.buyer && this.paying)
      throw new AskHumanApiError('BUYER_CALL_IN_PROGRESS', 'A buyer call is already in progress', 409);
    if (this.buyer) this.paying = true;
    try {
      const followup = followupSchema.parse(
        await this.request(`/calls/${encodeURIComponent(callId)}/messages`, {
          method: 'POST',
          body: { message, ...options, ...(this.buyer ? { buyerWallet: this.buyer.wallet } : {}) },
        }),
      );
      this.validateBilling(followup);
      if (followup.billing === 'free') return followup;
      this.requireSession(options);
      if (!followup.payment) throw new AskHumanApiError('PAYMENT_QUOTE_REQUIRED', 'The backend did not return a paid quote', 502);
      // A free initial question may be followed by the first paid round.
      if (followup.payment.round < 1)
        throw new AskHumanApiError('PAYMENT_QUOTE_INVALID', 'A paid follow-up must quote a positive payment round', 502);
      if (followup.payment.status === 'awaiting_deposit' && followup.status !== 'awaiting_deposit') throw new AskHumanApiError('PAYMENT_QUOTE_INVALID', 'The follow-up is not awaiting its own deposit', 502);
      if (followup.payment.status !== 'awaiting_deposit') return followup;
      if (this.buyer && followup.payment.sessionId !== options.sessionId) throw new AskHumanApiError('SESSION_BUYER_MISMATCH', 'The quote does not belong to the requested session', 502);
      return { ...followup, ...await this.fundRound(callId, followup.payment) };
    } finally {
      this.paying = false;
    }
  }

  async getAnswer(callId: string, signal?: AbortSignal): Promise<CallAnswerResult> {
    const result = callAnswerSchema.parse(
      await this.request(`/calls/${encodeURIComponent(callId)}`, { method: 'GET', ...(signal ? { signal } : {}) }),
    );
    this.validateBilling(result);
    if (result.payment && this.buyer) {
      const tx = result.payment.settleSignature ?? result.payment.depositSignature;
      result.payment.explorerUrl = tx ? this.buyer.explorerUrl(tx) : null;
    }
    return result;
  }

  private validateBilling(result: { billing: 'free' | 'paid'; status: string; payment?: z.infer<typeof paymentSummarySchema> | undefined }) {
    if (result.billing === 'paid' && !result.payment)
      throw new AskHumanApiError('PAYMENT_QUOTE_REQUIRED', 'The backend did not return a paid quote', 502);
    if (result.billing === 'free' && (result.payment || result.status === 'awaiting_deposit'))
      throw new AskHumanApiError('PAYMENT_QUOTE_INVALID', 'A free round must not carry a payment or await a deposit', 502);
  }

  private async request(
    path: string,
    options: { method: 'GET' | 'POST' | 'DELETE'; body?: Record<string, unknown>; signal?: AbortSignal },
  ): Promise<unknown> {
    const url = new URL(path.replace(/^\//, ''), this.baseUrl);
    let response: Response;

    try {
      const requestInit: RequestInit = {
        method: options.method,
        signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs),
        headers: { ...(this.accessToken ? {authorization:`Bearer ${this.accessToken}`} : {}),...(options.body ? {'content-type':'application/json'} : {}) },
      };
      if (options.body) {
        requestInit.body = JSON.stringify(options.body);
      }
      response = await this.fetchImplementation(url, requestInit);
    } catch {
      throw new AskHumanApiError('BACKEND_UNAVAILABLE', 'Backend request failed', 503);
    }

    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const parsedError = z
        .object({ error: z.object({ code: z.string(), message: z.string() }) })
        .safeParse(payload);
      throw new AskHumanApiError(
        parsedError.success ? parsedError.data.error.code : 'BACKEND_ERROR',
        parsedError.success
          ? parsedError.data.error.message
          : `Backend returned HTTP ${response.status}`,
        response.status,
      );
    }

    return payload;
  }
  async interaction(operation:string,input:Record<string,unknown>,signal?:AbortSignal):Promise<Record<string,unknown>> {
    const {investigationId,feedbackId,invitationId,cursor,limit,...body}=input;
    const root = `/investigations/${encodeURIComponent(typeof investigationId==='string' ? investigationId : '')}`;
    const query = new URLSearchParams();
    if(typeof cursor==='string') query.set('cursor',cursor);
    if(typeof limit==='number') query.set('limit',String(limit));
    const paths:Record<string,{path:string;method:'GET'|'POST'|'DELETE';body?:Record<string,unknown>}>={
      invite_expert:{path:`${root}/invitations`,method:'POST',body},
      get_expert_invitation:{path:`${root}/invitations/${encodeURIComponent(typeof invitationId==='string' ? invitationId : '')}`,method:'GET'},
      cancel_expert_invitation:{path:`${root}/invitations/${encodeURIComponent(typeof invitationId==='string' ? invitationId : '')}`,method:'DELETE'},
      create_investigation:{path:'/investigations',method:'POST',body:input},
      get_investigation:{path:root,method:'GET'},
      update_investigation:{path:root,method:'POST',body},
      get_investigation_history:{path:`${root}/history?${query}`,method:'GET'},
      get_answer_feedback:{path:`${root}/feedback?${query}`,method:'GET'},
      record_answer_feedback:{path:`${root}/feedback`,method:'POST',body},
      share_answer_feedback:{path:`${root}/feedback/${encodeURIComponent(typeof feedbackId==='string' ? feedbackId : '')}/share`,method:'POST',body},
    };
    const request = paths[operation];
    if (!request) throw new AskHumanApiError('INTERACTION_UNSUPPORTED','Unsupported interaction operation',400);
    if (!this.accessToken) throw new AskHumanApiError('INTERACTION_AUTH_REQUIRED','Configure a persistent ASKHUMAN_INTERACTION_TOKEN before using investigations',401);
    return z.record(z.string(),z.unknown()).parse(await this.request(request.path,{...request,...(signal ? {signal}:{})}));
  }
}

function samePaymentTerms(
  left: z.infer<typeof paymentSummarySchema>,
  right: z.infer<typeof paymentSummarySchema>,
): boolean {
  return (
    left.privacyInspectionId === right.privacyInspectionId &&
    left.round === right.round &&
    left.sessionId === right.sessionId &&
    left.buyerWallet === right.buyerWallet &&
    left.expertWallet === right.expertWallet &&
    left.escrow === right.escrow &&
    left.fundAmount === right.fundAmount &&
    left.feeAmount === right.feeAmount &&
    left.deadlineAt === right.deadlineAt &&
    left.depositExpiresAt === right.depositExpiresAt &&
    left.maxDispatchAttempts === right.maxDispatchAttempts
  );
}

/** MCP errors expose stable codes and public recovery IDs, never nested exceptions. */
export function publicToolError(error: unknown) {
  const known = error instanceof AskHumanApiError || error instanceof BuyerPaymentError;
  const domain = error instanceof Error && 'code' in error && typeof error.code === 'string';
  const code = known ? error.code : domain ? String(error.code) : 'MCP_OPERATION_FAILED';
  const recovery = known ? error.recovery : undefined;
  // An unknown failure gets a random identifier, logged next to the error type only: no personal data, no content, no message.
  const errorId = known || domain ? undefined : randomUUID();
  if (errorId) process.stderr.write(`${JSON.stringify({ level: 'error', code, errorId, errorType: error instanceof Error ? error.name : typeof error })}
`);
  return {
    isError: true,
    content: [
      {
        type: 'text' as const,
        text: JSON.stringify({
          error: {
            code,
            message: paymentErrorMessage(code) ?? (known || domain ? error.message : `The MCP operation failed. Quote errorId ${errorId} when reporting it.`),
            ...(errorId ? { errorId } : {}),
            ...(recovery ? { recovery } : {}),
          },
        }),
      },
    ],
  };
}

function normalizeBaseUrl(value: string): URL {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('ASKHUMAN_API_URL must use http or https');
  }
  if (!url.pathname.endsWith('/')) url.pathname += '/';
  return url;
}
