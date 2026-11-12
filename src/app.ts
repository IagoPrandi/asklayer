import type { PaymentService } from './payments/service.js';
import { ServiceUnavailableError } from './domain/errors.js';
import { paymentErrorMessage } from './solana/errors.js';
import Fastify, { LogController, type FastifyError, type FastifyInstance } from 'fastify';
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
import { TelegramRegistrationService } from './telegram/registration.js';
import { configuredPrivacyService, type PrivacyService } from './interactions/privacy.js';
import { InteractionService } from './interactions/service.js';
import { registerInteractionRoutes } from './interactions/routes.js';
import { ProfessionalProfileService } from './interactions/professional-profile.js';
import { bearer } from './interactions/access.js';
import { FeedbackReceiptService } from './interactions/feedback-receipts.js';
import type { WhatsAppRuntimeConfig } from './whatsapp/config.js';
import { WhatsAppInbox } from './whatsapp/inbox.js';
import { WhatsAppWorker } from './whatsapp/worker.js';
import { registerWhatsAppWebhook } from './whatsapp/webhook.js';
import { TelegramChannelLinkService } from './telegram/channel-link.js';
import { WhatsAppInvitationService } from './whatsapp/invitations.js';
import { registerInvitationRoutes } from './whatsapp/invitation-routes.js';
import type { startBaileysRuntime } from './whatsapp/baileys/runtime.js';

interface BuildAppOptions {
  privacy?: PrivacyService;
  pool: DatabasePool;
  payments?: PaymentService;
  identityWindows?: IdentityWindowService;
  logger?: boolean | { level: string; redact: string[]; stream?: { write(line: string): void } };
  telegram?: { messenger: ExpertMessenger; webhookSecret: string };
  whatsapp?: WhatsAppRuntimeConfig;
  /** Deterministic fixture processing; production always starts the inbox worker. */
  processWhatsAppInbox?: boolean;
  /** Test clock for identity reads; production uses the database clock. */
  clock?: IdentityClock;
  /** Hosted runtime diagnostics omit request URLs, headers and private payloads. */
  runtimeReadiness?: boolean;
}

export function buildApp({
  pool,
  logger = false,
  telegram,
  whatsapp,
  processWhatsAppInbox = true,
  payments,
  identityWindows,
  clock,
  runtimeReadiness = false,
  privacy = configuredPrivacyService(),
}: BuildAppOptions): FastifyInstance {
  const app = Fastify({
    logger,
    bodyLimit: 16 * 1024,
    ...(runtimeReadiness ? { logController: new LogController({ disableRequestLogging: true }) } : {}),
  });
  let baileys: Awaited<ReturnType<typeof startBaileysRuntime>> | undefined;
  const invitations = new WhatsAppInvitationService(pool, privacy, () => baileys,!!payments && !!whatsapp && 'provider' in whatsapp && !!whatsapp.paidEnabled);
  registerInvitationRoutes(app,invitations);
  if (whatsapp && 'provider' in whatsapp) {
    const transportCounts = new Map<string, number>();
    app.addHook('onReady', async () => {
      const { startBaileysRuntime } = await import('./whatsapp/baileys/runtime.js');
      baileys = await startBaileysRuntime(pool, whatsapp, privacy, code => {
        const count = (transportCounts.get(code) ?? 0) + 1;
        transportCounts.set(code, count);
        if (/FAILED|LOST|REVOKED|ERROR/.test(code)) app.log.error({ code, count }, 'WhatsApp transport failure');
        else app.log.info({ code, count }, 'WhatsApp transport event');
      }, undefined, true,payments);
    });
    app.addHook('onClose', async () => { await baileys?.stop(); });
  } else if (whatsapp) {
    const inbox = new WhatsAppInbox(pool, whatsapp.phoneNumberId);
    registerWhatsAppWebhook(app, whatsapp, inbox);
    const worker = new WhatsAppWorker(inbox, () =>
      app.log.error({ code: 'WHATSAPP_WORKER_FAILED' }, 'WhatsApp inbox processing failed'));
    app.addHook('onReady', async () => {
      await pool.query('SELECT link_code_hash FROM channel_inbox_events LIMIT 0');
      await pool.query('SELECT source_key,claim_token FROM channel_outbox LIMIT 0');
      if (processWhatsAppInbox) worker.start();
    });
    app.addHook('onClose', () => worker.stop());
  }

  const callService = new CallService(
    pool,
    telegram?.messenger ?? new DisabledTelegramMessenger(),
    payments,
    clock,
    privacy,
    () => baileys?.consultations,
  );
  let sessionTimer: ReturnType<typeof setInterval> | undefined;
  let sessionTick: Promise<void> | undefined;
  let sessionLastSuccess = 0;
  let sessionFailed = false;
  let closing = false;
  app.addHook('onReady',async()=>{
    await pool.query('SELECT question_id FROM consultation_response_windows LIMIT 0');
    sessionTimer=setInterval(()=>{
      if (sessionTick) return;
      sessionTick=callService.processSessionTimers().then(()=>{sessionLastSuccess=Date.now();sessionFailed=false;})
        .catch(()=>{sessionFailed=true;app.log.error({code:'SESSION_TIMER_FAILED'},'Session timers could not be processed');})
        .finally(()=>{sessionTick=undefined;});
    },1000);
    sessionTimer.unref();
  });
  app.addHook('preClose',async()=>{closing=true;if(sessionTimer)clearInterval(sessionTimer);await sessionTick;});
  if (runtimeReadiness) app.get('/ready', async (_request, reply) => {
    let database = false;
    try { await pool.query('SELECT 1'); database = true; } catch { /* fixed diagnostic below */ }
    const checks = {
      database,
      sessions: !closing && !sessionFailed && sessionLastSuccess > 0 && Date.now()-sessionLastSuccess < 300_000,
      channel: !!baileys?.healthy(),
    };
    const ready = Object.values(checks).every(Boolean);
    return reply.code(ready ? 200 : 503).send({status: ready ? 'ready' : 'unavailable', checks});
  });
  payments?.setPrivacyService(privacy);
  payments?.setWhatsApp(()=>baileys?.consultations);
  registerRoutes(app, callService, payments);
  const interactions = new InteractionService(pool,privacy,telegram?.messenger ?? new DisabledTelegramMessenger(),()=>baileys?.consultations);
  registerInteractionRoutes(app,interactions);
  registerIdentityWindowRoutes(app, identityWindows);
  const botWindows = identityWindows ?? (telegram ? new IdentityWindowService(pool, telegram.messenger) : undefined);
  const preferences = identityWindows?.preferences ?? (telegram ? new PreferenceService(pool, {
    paymentsEnabled: !!payments, notices: new TelegramNoticeService(pool, telegram.messenger),
    ...(clock ? { now: clock } : {}),
  }) : undefined);
  const registration = telegram ? new TelegramRegistrationService(pool,
    new TelegramNoticeService(pool, telegram.messenger)) : undefined;
  const professional = telegram ? new ProfessionalProfileService(pool,new TelegramNoticeService(pool,telegram.messenger)) : undefined;
  registerTelegramWebhook(app, callService, telegram?.webhookSecret, botWindows, preferences, registration,professional,new FeedbackReceiptService(pool),
    telegram ? new TelegramChannelLinkService(pool, telegram.messenger) : undefined);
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
  registerMcpHttpRoute(app, request => ({
    getConsultationContext: filters => callService.getConsultationContext(undefined,filters),
    startSession: () => Promise.reject(new ServiceUnavailableError('PAYMENT_SIGNER_UNAVAILABLE', 'Paid sessions require the buyer signer through MCP stdio')),
    getSession: sessionId => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
      return payments.consultations.get(sessionId);
    },
    endSession: sessionId => {
      if (!payments) throw new ServiceUnavailableError('PAYMENTS_DISABLED', 'Financial sessions require payments to be enabled');
      return payments.endSession(sessionId);
    },
    askExpert: (question, topic, options) => callService.createCall({ question, topic, ...options, ...authOptions(request.headers.authorization) }, false),
    sendFollowup: (callId, message, options) => callService.addUserMessage(callId, message, undefined, {...options,...authOptions(request.headers.authorization)}, false),
    getAnswer: (callId) => callService.getCall(callId,bearer(request.headers.authorization)),
    stopResponses: (callId) => callService.stopResponses(callId,bearer(request.headers.authorization)),
    interaction: (operation,input) => {
      const token = bearer(request.headers.authorization);
      const id = typeof input.investigationId === 'string' ? input.investigationId : '';
      const body = {...input}; delete body.investigationId;
      switch(operation) {
        case 'invite_expert': return invitations.create(id,body,token);
        case 'get_expert_invitation': return invitations.get(id,typeof input.invitationId === 'string' ? input.invitationId : '',token);
        case 'cancel_expert_invitation': return invitations.cancel(id,typeof input.invitationId === 'string' ? input.invitationId : '',token);
        case 'create_investigation': return interactions.create(input,token);
        case 'get_investigation': return interactions.get(id,token);
        case 'update_investigation': return interactions.update(id,body,token);
        case 'get_investigation_history': return interactions.history(id,token,input.cursor as string | undefined,input.limit as number | undefined);
        case 'get_answer_feedback': return interactions.listFeedback(id,token,input.cursor as string | undefined,input.limit as number | undefined);
        case 'record_answer_feedback': return interactions.feedback(id,body,token);
        case 'share_answer_feedback': { const feedbackId=body.feedbackId;delete body.feedbackId;return interactions.share(id,typeof feedbackId==='string' ? feedbackId : '',body,token); }
        default: throw new ServiceUnavailableError('INTERACTION_UNSUPPORTED','Unsupported interaction operation');
      }
    },
  }));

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
function authOptions(header?: string) { const token = bearer(header); return token ? { accessToken:token } : {}; }
