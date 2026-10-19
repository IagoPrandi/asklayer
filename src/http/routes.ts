import type { FastifyInstance } from 'fastify';
import type { CallService } from '../services/call-service.js';
import type { PaymentService } from '../payments/service.js';
import type { QuestionInput } from '../interactions/schema.js';
import { bearer } from '../interactions/access.js';
import { expertFilterSchema,type ExpertFilters } from '../interactions/schema.js';
import { z } from 'zod';
import { depositIntentSchema, startSessionSchema, type StartSessionInput } from '../consultations/schema.js';
import { ServiceUnavailableError } from '../domain/errors.js';
import {
  addMessageBodySchema,
  callIdParamsSchema,
  createCallBodySchema,
  paymentBodySchema,
} from './schemas.js';

interface CreateCallBody {
  investigationId?: string;
  sessionId?: string;
  requestId?: string;
  buyerWallet?: string;
  expertId?: string;
  question: QuestionInput;
  topic: string;
}

interface CallIdParams {
  id: string;
}

interface AddMessageBody {
  investigationId?: string;
  sessionId?: string;
  requestId?: string;
  message: QuestionInput;
  buyerWallet?: string;
}

export function registerRoutes(
  app: FastifyInstance,
  callService: CallService,
  payments?: PaymentService,
): void {
  app.get('/health', () => ({ status: 'ok' }));
  const sessions = () => {
    if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
    return payments.consultations;
  };
  app.get<{ Querystring: ExpertFilters & { buyerWallet?: string } }>('/consultation-context', { schema: { querystring:z.toJSONSchema(expertFilterSchema.extend({buyerWallet:z.string().min(32).max(44).optional()}),{target:'draft-7'}) } },
    request => { const {buyerWallet,...filters}=request.query;return callService.getConsultationContext(buyerWallet,filters); });
  app.post<{ Body: StartSessionInput }>('/sessions', { schema: { body: z.toJSONSchema(startSessionSchema, { unrepresentable: 'any', target: 'draft-7' }) } }, request => sessions().start(request.body));
  app.get<{ Params: CallIdParams }>('/sessions/:id', { schema: { params: callIdParamsSchema } }, request => sessions().get(request.params.id));
  app.post<{ Params: CallIdParams }>('/sessions/:id/end', { schema: { params: callIdParamsSchema } }, request => {
    if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
    return payments.endSession(request.params.id);
  });
  app.post<{ Params: CallIdParams }>('/calls/:id/stop-responses', { schema: { params: callIdParamsSchema } }, request => callService.stopResponses(request.params.id,bearer(request.headers.authorization)));
  app.post<{ Params: CallIdParams; Body: z.infer<typeof depositIntentSchema> }>('/calls/:id/payment-intent',
    { schema: { params: callIdParamsSchema, body: z.toJSONSchema(depositIntentSchema, { target: 'draft-7' }) } }, request => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Payments are disabled');
      return payments.registerDepositIntent(request.params.id, request.body);
    });

  app.post<{ Params: CallIdParams; Body: { signature: string } }>(
    '/calls/:id/payment',
    { schema: { params: callIdParamsSchema, body: paymentBodySchema } },
    async (request) => {
      if (!payments)
        throw new ServiceUnavailableError(
          'PAYMENTS_DISABLED',
          'Payments are disabled',
        );
      await payments.confirmDeposit(request.params.id, request.body.signature);
      return {
        callId: request.params.id,
        payment: await payments.getSummary(request.params.id),
      };
    },
  );

  app.post<{ Body: CreateCallBody }>(
    '/calls',
    { schema: { body: createCallBodySchema } },
    async (request, reply) => {
      const token = bearer(request.headers.authorization);
      const call = await callService.createCall({...request.body,...(token ? {accessToken:token} : {})});
      return reply.code(201).send(call);
    },
  );

  app.get<{ Params: CallIdParams }>(
    '/calls/:id',
    { schema: { params: callIdParamsSchema } },
    async (request) => callService.getCall(request.params.id,bearer(request.headers.authorization)),
  );

  app.post<{ Params: CallIdParams; Body: AddMessageBody }>(
    '/calls/:id/messages',
    { schema: { params: callIdParamsSchema, body: addMessageBodySchema } },
    async (request, reply) => {
      const result = await callService.addUserMessage(
        request.params.id,
        request.body.message,
        request.body.buyerWallet,
        {...request.body,...(bearer(request.headers.authorization) ? {accessToken:bearer(request.headers.authorization)!} : {})},
      );
      return reply.code(201).send(result);
    },
  );
}
