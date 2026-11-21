import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { bearer } from './access.js';
import { InputError } from '../domain/errors.js';
import type { InteractionService } from './service.js';
import {
  feedbackInputSchema,
  investigationInputSchema,
  investigationUpdateSchema,
  shareFeedbackSchema,
} from './schema.js';

const json = (s: z.ZodType) => z.toJSONSchema(s, { target: 'draft-7' });
const params = json(z.object({ id: z.string().uuid() }).strict());
export function registerInteractionRoutes(
  app: FastifyInstance,
  service: InteractionService,
) {
  app.post(
    '/investigations',
    { schema: { body: json(investigationInputSchema) }, preValidation: (request, _reply, done) => {
      if (request.body && typeof request.body === 'object' && 'maxRounds' in request.body)
        return done(new InputError('VALIDATION_ERROR', 'maxRounds is no longer supported; use maxWaitSeconds'));
      done();
    } },
    (request) =>
      service.create(request.body, bearer(request.headers.authorization)),
  );
  app.get<{ Params: { id: string } }>(
    '/investigations/:id',
    { schema: { params } },
    (request) =>
      service.get(request.params.id, bearer(request.headers.authorization)),
  );
  app.post<{ Params: { id: string } }>(
    '/investigations/:id',
    { schema: { params, body: json(investigationUpdateSchema) } },
    (request) =>
      service.update(
        request.params.id,
        request.body,
        bearer(request.headers.authorization),
      ),
  );
  app.get<{
    Params: { id: string };
    Querystring: { cursor?: string; limit?: number };
  }>(
    '/investigations/:id/history',
    {
      schema: {
        params,
        querystring: json(
          z
            .object({
              cursor: z.string().uuid().optional(),
              limit: z.coerce.number().int().min(1).max(100).optional(),
            })
            .strict(),
        ),
      },
    },
    (request) =>
      service.history(
        request.params.id,
        bearer(request.headers.authorization),
        request.query.cursor,
        request.query.limit,
      ),
  );
  app.post<{ Params: { id: string } }>(
    '/investigations/:id/feedback',
    { schema: { params, body: json(feedbackInputSchema) } },
    (request) =>
      service.feedback(
        request.params.id,
        request.body,
        bearer(request.headers.authorization),
      ),
  );
  app.get<{
    Params: { id: string };
    Querystring: { cursor?: string; limit?: number };
  }>(
    '/investigations/:id/feedback',
    {
      schema: {
        params,
        querystring: json(
          z
            .object({
              cursor: z.string().uuid().optional(),
              limit: z.coerce.number().int().min(1).max(100).optional(),
            })
            .strict(),
        ),
      },
    },
    (request) =>
      service.listFeedback(
        request.params.id,
        bearer(request.headers.authorization),
        request.query.cursor,
        request.query.limit,
      ),
  );
  app.post<{ Params: { id: string; feedbackId: string } }>(
    '/investigations/:id/feedback/:feedbackId/share',
    {
      schema: {
        params: json(
          z
            .object({ id: z.string().uuid(), feedbackId: z.string().uuid() })
            .strict(),
        ),
        body: json(shareFeedbackSchema),
      },
    },
    (request) =>
      service.share(
        request.params.id,
        request.params.feedbackId,
        request.body,
        bearer(request.headers.authorization),
      ),
  );
}
