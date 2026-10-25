import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { CallService } from '../services/call-service.js';
import { telegramUpdateBodySchema } from '../http/schemas.js';
import type { IdentityWindowService } from '../identity-windows/service.js';
import type { PreferenceService } from '../preferences/service.js';
import { parsePreferenceCommand } from './preference-commands.js';
import type { TelegramRegistrationService } from './registration.js';
import type { ProfessionalProfileService } from '../interactions/professional-profile.js';
import type { FeedbackReceiptService } from '../interactions/feedback-receipts.js';
import type { TelegramChannelLinkService } from './channel-link.js';

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    from?: { id: number };
    chat?: { id: number; type: string };
    text?: string;
    reply_to_message?: { message_id: number };
  };
}

export function registerTelegramWebhook(
  app: FastifyInstance,
  callService: CallService,
  webhookSecret?: string,
  identityWindows?: IdentityWindowService,
  preferences?: PreferenceService,
  registration?: TelegramRegistrationService,
  professional?: ProfessionalProfileService,
  feedbackReceipts?: FeedbackReceiptService,
  channelLinks?: TelegramChannelLinkService,
): void {
  app.post<{ Body: TelegramUpdate }>(
    '/telegram/webhook',
    { schema: { body: telegramUpdateBodySchema } },
    async (request, reply) => {
      const receivedAt = new Date();
      if (!webhookSecret) {
        return reply.code(503).send({ error: { code: 'TELEGRAM_NOT_CONFIGURED' } });
      }
      const receivedSecret = request.headers['x-telegram-bot-api-secret-token'];
      if (typeof receivedSecret !== 'string' || !secretsMatch(receivedSecret, webhookSecret)) {
        request.log.warn({ updateId: request.body.update_id }, 'Rejected Telegram webhook');
        return reply.code(401).send({ error: { code: 'INVALID_WEBHOOK_SECRET' } });
      }

      const message = request.body.message;
      const telegramUserId = message?.from?.id;
      const replyToMessageId = message?.reply_to_message?.message_id;
      const content = message?.text?.trim();
      const privateChat = message?.chat?.type === 'private' && message.chat.id === telegramUserId;
      let outcome: string = 'ignored_unsupported_update';
      const sessionText=content?.toUpperCase();
      const profileInput=content && telegramUserId !== undefined && privateChat && !content.startsWith('/') && replyToMessageId === undefined
        && await registration?.hasDraft(String(telegramUserId)) && !['ACCEPT','DECLINE'].includes(sessionText ?? '')
        && !(['YES','NO'].includes(sessionText ?? '') && await callService.hasTelegramAnswerDraft(String(telegramUserId)));
      if (content && telegramUserId !== undefined && privateChat && !content.startsWith('/') && !profileInput && await callService.handleTelegramSession({
        updateId:request.body.update_id,telegramUserId:String(telegramUserId),content,receivedAt,
        ...(replyToMessageId !== undefined ? {replyToMessageId}:{}),
      })) return reply.code(200).send({ok:true});
      if (content && telegramUserId !== undefined && channelLinks && await channelLinks.handle({
        updateId: request.body.update_id, telegramUserId: String(telegramUserId), privateChat,
        reply: replyToMessageId !== undefined, text: content,
      })) return reply.code(200).send({ ok: true });
      if (content && /^\/feedback_received(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(content)) {
        const match = /^\/feedback_received(?:@[A-Za-z0-9_]+)?\s+([a-f0-9-]{36})$/i.exec(content);
        if (privateChat && telegramUserId !== undefined && match && feedbackReceipts)
          await feedbackReceipts.acknowledge({ telegramUserId: String(telegramUserId),
            updateId: request.body.update_id, deliveryId: match[1]! });
        // Identical response for an unknown reference, wrong author or duplicate receipt.
        return reply.code(200).send({ ok: true });
      }
      if (message && telegramUserId !== undefined && content && professional && await professional.handle({
        updateId:request.body.update_id,telegramUserId:String(telegramUserId),privateChat,text:content,reply:replyToMessageId !== undefined,
      })) return reply.code(200).send({ok:true});

      if (message && telegramUserId !== undefined && registration) {
        const registrationOutcome = await registration.handle({
          updateId: request.body.update_id, messageId: message.message_id,
          telegramUserId: String(telegramUserId), privateChat,
          ...(message.text !== undefined ? { text: message.text } : {}),
          ...(replyToMessageId !== undefined ? { replyToMessageId } : {}),
        });
        if (registrationOutcome !== null) {
          request.log.info({ updateId: request.body.update_id, reason: registrationOutcome },
            'Processed Telegram registration update');
          return reply.code(200).send({ ok: true });
        }
      }

      if (message && telegramUserId !== undefined && content && /^\/unlock(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(content)) {
        if (privateChat && identityWindows) {
          outcome = await identityWindows.unlock({ updateId: request.body.update_id,
            telegramUserId: String(telegramUserId), reply: replyToMessageId !== undefined,
            valid: /^\/unlock(?:@[A-Za-z0-9_]+)?$/.test(content) });
        } else if (preferences) outcome = await preferences.handleTelegramCommand({ updateId: request.body.update_id,
          telegramUserId: String(telegramUserId), privateChat }, { kind: 'invalid', guidance: 'Identity window purchases are unavailable.' });
      } else if (message && telegramUserId !== undefined && content && /^\/wallet(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(content)) {
        if (privateChat) {
          outcome = await callService.handleTelegramWallet({
            updateId: request.body.update_id,
            telegramUserId: String(telegramUserId),
            content,
          });
        }
      } else if (message && telegramUserId !== undefined && content?.startsWith('/') && preferences) {
        outcome = await preferences.handleTelegramCommand({ updateId: request.body.update_id,
          telegramUserId: String(telegramUserId), privateChat,
          ...(replyToMessageId !== undefined ? { replyToMessageId } : {}) }, parsePreferenceCommand(message.text!));
      } else if (privateChat && message && telegramUserId !== undefined && replyToMessageId !== undefined && content) {
        outcome = await callService.recordTelegramReply({
          updateId: request.body.update_id,
          telegramUserId: String(telegramUserId),
          replyToMessageId,
          content,
          receivedAt,
        });
      } else if (message && telegramUserId !== undefined && content) {
        outcome = await callService.handleStandaloneTelegramText({
          updateId: request.body.update_id,
          telegramUserId: String(telegramUserId),
        });
      }

      if (outcome.startsWith('ignored_')) {
        request.log.info(
          { updateId: request.body.update_id, reason: outcome },
          'Ignored Telegram update',
        );
      } else if (outcome === 'guidance_sent') {
        request.log.info(
          { updateId: request.body.update_id, reason: outcome },
          'Sent Telegram reply guidance',
        );
      } else if (outcome === 'wallet_updated' || outcome === 'wallet_invalid' || outcome === 'identity_unlock_processed' || outcome.startsWith('preference_')) {
        request.log.info(
          { updateId: request.body.update_id, reason: outcome },
          'Processed Telegram specialist command',
        );
      }
      return reply.code(200).send({ ok: true });
    },
  );
}

export function secretsMatch(received: string, expected: string): boolean {
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return (
    receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}
