import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { CallService, TelegramReplyOutcome } from '../services/call-service.js';
import { telegramUpdateBodySchema } from '../http/schemas.js';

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
      let outcome: TelegramReplyOutcome = 'ignored_unsupported_update';

      if (message && telegramUserId !== undefined && content && /^\/wallet(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(content)) {
        if (message.chat?.type === 'private' && message.chat.id === telegramUserId) {
          outcome = await callService.handleTelegramWallet({
            updateId: request.body.update_id,
            telegramUserId: String(telegramUserId),
            content,
          });
        }
      } else if (message && telegramUserId !== undefined && replyToMessageId !== undefined && content) {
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
      } else if (outcome === 'wallet_updated' || outcome === 'wallet_invalid') {
        request.log.info(
          { updateId: request.body.update_id, reason: outcome },
          'Processed Telegram wallet command',
        );
      }
      return reply.code(200).send({ ok: true });
    },
  );
}

function secretsMatch(received: string, expected: string): boolean {
  const receivedBuffer = Buffer.from(received);
  const expectedBuffer = Buffer.from(expected);
  return (
    receivedBuffer.length === expectedBuffer.length &&
    timingSafeEqual(receivedBuffer, expectedBuffer)
  );
}
