import type { FastifyInstance } from 'fastify';
import type { CallService } from '../services/call-service.js';
import type { PaymentService } from '../payments/service.js';
import { ServiceUnavailableError } from '../domain/errors.js';
import {
  addMessageBodySchema,
  callIdParamsSchema,
  createCallBodySchema,
  paymentBodySchema,
} from './schemas.js';

interface CreateCallBody {
  buyerWallet?: string;
  expertId?: string;
  question: string;
  topic: string;
}

interface CallIdParams {
  id: string;
}

interface AddMessageBody {
  message: string;
  buyerWallet?: string;
}

export function registerRoutes(
  app: FastifyInstance,
  callService: CallService,
  payments?: PaymentService,
): void {
  app.get('/health', () => ({ status: 'ok' }));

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
      const call = await callService.createCall(request.body);
      return reply.code(201).send(call);
    },
  );

  app.get<{ Params: CallIdParams }>(
    '/calls/:id',
    { schema: { params: callIdParamsSchema } },
    async (request) => callService.getCall(request.params.id),
  );

  app.post<{ Params: CallIdParams; Body: AddMessageBody }>(
    '/calls/:id/messages',
    { schema: { params: callIdParamsSchema, body: addMessageBodySchema } },
    async (request, reply) => {
      const result = await callService.addUserMessage(
        request.params.id,
        request.body.message,
        request.body.buyerWallet,
      );
      return reply.code(201).send(result);
    },
  );
}
