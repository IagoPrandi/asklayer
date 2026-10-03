import type { FastifyInstance } from 'fastify';
import type { CallService } from '../services/call-service.js';
import {
  addMessageBodySchema,
  callIdParamsSchema,
  createCallBodySchema,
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
}

export function registerRoutes(app: FastifyInstance, callService: CallService): void {
  app.get('/health', () => ({ status: 'ok' }));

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
      const result = await callService.addUserMessage(request.params.id, request.body.message);
      return reply.code(201).send(result);
    },
  );
}
