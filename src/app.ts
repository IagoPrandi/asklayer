import type { PaymentService } from './payments/service.js';
import { ServiceUnavailableError } from './domain/errors.js';
import { paymentErrorMessage } from './solana/errors.js';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { DatabasePool } from './db/pool.js';
import { AppError } from './domain/errors.js';
import { registerRoutes } from './http/routes.js';
import { registerMcpHttpRoute } from './mcp/http.js';
import { CallService } from './services/call-service.js';
import {
  DisabledTelegramMessenger,
  type ExpertMessenger,
} from './telegram/client.js';
import { registerTelegramWebhook } from './telegram/webhook.js';

interface BuildAppOptions {
  pool: DatabasePool;
  payments?: PaymentService;
  logger?: boolean | { level: string; redact: string[] };
  telegram?: { messenger: ExpertMessenger; webhookSecret: string };
}

export function buildApp({
  pool,
  logger = false,
  telegram,
  payments,
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger,
    bodyLimit: 16 * 1024,
  });

  const callService = new CallService(
    pool,
    telegram?.messenger ?? new DisabledTelegramMessenger(),
    payments,
  );
  registerRoutes(app, callService, payments);
  registerTelegramWebhook(app, callService, telegram?.webhookSecret);
  registerMcpHttpRoute(app, {
    askExpert: (question, topic) => {
      if (payments)
        throw new ServiceUnavailableError(
          'PAYMENT_SIGNER_UNAVAILABLE',
          'Paid calls require the buyer signer through MCP stdio',
        );
      return callService.createCall({ question, topic });
    },
    sendFollowup: (callId, message) => {
      if (payments)
        throw new ServiceUnavailableError(
          'PAYMENT_SIGNER_UNAVAILABLE',
          'Paid follow-ups require the buyer signer through MCP stdio',
        );
      return callService.addUserMessage(callId, message);
    },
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
      if (error.code === 'TELEGRAM_NOTICE_UNCERTAIN')
        request.log.warn({ code: error.code }, 'Telegram notice delivery requires review');
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: payments ? paymentErrorMessage(error.code) ?? error.message : error.message },
      });
    }

    if (payments)
      request.log.error(
        { code: 'PAYMENT_REQUEST_FAILED' },
        'Unhandled payment request error',
      );
    else request.log.error({ err: error }, 'Unhandled request error');
    return reply.code(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
      },
    });
  });

  return app;
}
