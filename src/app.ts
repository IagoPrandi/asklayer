import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { DatabasePool } from './db/pool.js';
import { AppError } from './domain/errors.js';
import { registerRoutes } from './http/routes.js';
import { registerMcpHttpRoute } from './mcp/http.js';
import { CallService } from './services/call-service.js';

interface BuildAppOptions {
  pool: DatabasePool;
  logger?: boolean | { level: string; redact: string[] };
}

export function buildApp({ pool, logger = false }: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger,
    bodyLimit: 16 * 1024,
  });

  const callService = new CallService(pool);
  registerRoutes(app, callService);
  registerMcpHttpRoute(app, {
    askExpert: (question, topic) => callService.createCall({ question, topic }),
    sendFollowup: (callId, message) => callService.addUserMessage(callId, message),
    getAnswer: (callId) => callService.getCall(callId),
  });

  app.setErrorHandler((error: FastifyError, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'The request payload is invalid',
          details: error.validation.map(({ instancePath, message }) => ({
            field: instancePath || 'request',
            message,
          })),
        },
      });
    }

    if (error instanceof AppError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message },
      });
    }

    request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({
      error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred' },
    });
  });

  return app;
}
