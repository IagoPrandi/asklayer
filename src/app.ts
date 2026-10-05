import type { PaymentService } from './payments/service.js';
import { ServiceUnavailableError } from './domain/errors.js';
import { paymentErrorMessage } from './solana/errors.js';
import Fastify, { type FastifyError, type FastifyInstance } from 'fastify';
import type { DatabasePool } from './db/pool.js';
import { AppError } from './domain/errors.js';
import { registerRoutes } from './http/routes.js';
import type { IdentityClock } from './preferences/public-expert.js';
import { registerMcpHttpRoute } from './mcp/http.js';
import { CallService } from './services/call-service.js';
import {
  DisabledTelegramMessenger,
  type ExpertMessenger,
} from './telegram/client.js';
import { registerTelegramWebhook, secretsMatch } from './telegram/webhook.js';
import { IdentityWindowService } from './identity-windows/service.js';
import { registerIdentityWindowRoutes } from './identity-windows/routes.js';
import { PreferenceService } from './preferences/service.js';
import { TelegramNoticeService } from './telegram/notices.js';

interface BuildAppOptions {
  pool: DatabasePool;
  payments?: PaymentService;
  identityWindows?: IdentityWindowService;
  logger?: boolean | { level: string; redact: string[]; stream?: { write(line: string): void } };
  telegram?: { messenger: ExpertMessenger; webhookSecret: string };
  /** Test clock for identity reads; production uses the database clock. */
  clock?: IdentityClock;
}

export function buildApp({
  pool,
  logger = false,
  telegram,
  payments,
  identityWindows,
  clock,
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger,
    bodyLimit: 16 * 1024,
  });

  const callService = new CallService(
    pool,
    telegram?.messenger ?? new DisabledTelegramMessenger(),
    payments,
    clock,
  );
  registerRoutes(app, callService, payments);
  registerIdentityWindowRoutes(app, identityWindows);
  const botWindows = identityWindows ?? (telegram ? new IdentityWindowService(pool, telegram.messenger) : undefined);
  const preferences = identityWindows?.preferences ?? (telegram ? new PreferenceService(pool, {
    paymentsEnabled: !!payments, notices: new TelegramNoticeService(pool, telegram.messenger),
    ...(clock ? { now: clock } : {}),
  }) : undefined);
  registerTelegramWebhook(app, callService, telegram?.webhookSecret, botWindows, preferences);
  app.put<{ Body: { origin: string } }>('/internal/identity-window-ingress', {
    schema: { body: { type: 'object', required: ['origin'], additionalProperties: false,
      properties: { origin: { type: 'string', maxLength: 2048 } } } },
  }, (request, reply) => {
    const secret = request.headers['x-telegram-bot-api-secret-token'];
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.ip) || !telegram ||
        typeof secret !== 'string' || !secretsMatch(secret, telegram.webhookSecret))
      return reply.code(403).send({ error: { code: 'IDENTITY_INGRESS_FORBIDDEN' } });
    if (!identityWindows) return reply.code(503).send({ error: { code: 'IDENTITY_PAYMENTS_UNAVAILABLE' } });
    identityWindows.setPublicUrl(request.body.origin);
    return { ok: true };
  });
  registerMcpHttpRoute(app, {
    getConsultationContext: () => callService.getConsultationContext(),
    startSession: () => Promise.reject(new ServiceUnavailableError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid sessions require the buyer signer through MCP stdio')),
    getSession: sessionId => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
      return payments.consultations.get(sessionId);
    },
    endSession: sessionId => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
      return payments.endSession(sessionId);
    },
    askExpert: (question, topic, options) => {
      if (payments)
        throw new ServiceUnavailableError(
          'PAYMENT_SIGNER_UNAVAILABLE',
          'Paid calls require the buyer signer through MCP stdio',
        );
      return callService.createCall({ question, topic, ...options });
    },
    sendFollowup: (callId, message, options) => {
      if (payments)
        throw new ServiceUnavailableError(
          'PAYMENT_SIGNER_UNAVAILABLE',
          'Paid follow-ups require the buyer signer through MCP stdio',
        );
      return callService.addUserMessage(callId, message, undefined, options);
    },
    getAnswer: (callId) => callService.getCall(callId),
    stopResponses: (callId) => callService.stopResponses(callId),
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

    if (payments || identityWindows)
      request.log.error(
        { code: 'PAYMENT_REQUEST_FAILED' },
        'Unhandled payment request error',
      );
    else request.log.error({ code: 'REQUEST_FAILED' }, 'Unhandled request error');
    return reply.code(500).send({
      error: {
        code: 'INTERNAL_ERROR',
        message: 'An unexpected error occurred',
      },
    });
  });

  return app;
}
