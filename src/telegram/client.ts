import { ServiceUnavailableError, InputError } from '../domain/errors.js';
import type { ChannelTransport, ChannelSend, ChannelAcceptance } from '../channels/transport.js';

const TELEGRAM_API_BASE_URL = 'https://api.telegram.org';
const TELEGRAM_REQUEST_TIMEOUT_MS = 10_000;

interface TelegramApiResponse {
  ok?: unknown;
  result?: unknown;
}

interface TelegramMessage {
  message_id?: unknown;
}

export interface ExpertMessenger {
  sendMessage(telegramUserId: string, content: string): Promise<number>;
  sendNotice(telegramUserId: string, content: string): Promise<void>;
}

export class TelegramClient implements ExpertMessenger, ChannelTransport {
  constructor(private readonly botToken: string) {}

  async sendMessage(telegramUserId: string, content: string): Promise<number> {
    const result = await this.send({
      destination: { channel: 'telegram', businessAccountId: 'legacy', externalUserId: telegramUserId },
      content, purpose: 'question',
    });
    return Number(result.externalMessageId);
  }

  async send(input: ChannelSend): Promise<ChannelAcceptance> {
    if (input.destination.channel !== 'telegram' || input.destination.businessAccountId !== 'legacy')
      throw new InputError('TELEGRAM_DESTINATION_INVALID', 'The Telegram destination is not supported by this installation');
    const result = await this.call('sendMessage', {
      chat_id: input.destination.externalUserId,
      text: input.content,
      ...(input.purpose === 'question' ? { reply_markup: {
        force_reply: true,
        input_field_placeholder: 'Reply to this Expert Call',
      } } : {}),
    });
    const message = result as TelegramMessage;
    if (!Number.isSafeInteger(message.message_id)) {
      throw new ServiceUnavailableError(
        'TELEGRAM_INVALID_RESPONSE',
        'Telegram returned an invalid response',
        502,
      );
    }
    return { state: 'accepted', externalMessageId: String(message.message_id) };
  }

  async sendNotice(telegramUserId: string, content: string): Promise<void> {
    await this.call('sendMessage', {
      chat_id: telegramUserId,
      text: content,
    });
  }

  async setWebhook(webhookUrl: string, webhookSecret: string): Promise<void> {
    await this.call('setWebhook', {
      url: webhookUrl,
      secret_token: webhookSecret,
      allowed_updates: ['message'],
    });
  }

  private async call(method: string, body: Record<string, unknown>): Promise<unknown> {
    let response: Response;
    try {
      response = await fetch(`${TELEGRAM_API_BASE_URL}/bot${this.botToken}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TELEGRAM_REQUEST_TIMEOUT_MS),
      });
    } catch {
      throw new ServiceUnavailableError(
        'TELEGRAM_UNAVAILABLE',
        'Telegram is currently unavailable',
        502,
      );
    }

    let payload: TelegramApiResponse;
    try {
      payload = (await response.json()) as TelegramApiResponse;
    } catch {
      throw new ServiceUnavailableError(
        'TELEGRAM_INVALID_RESPONSE',
        'Telegram returned an invalid response',
        502,
      );
    }

    if (!response.ok || payload.ok !== true) {
      const code = response.status === 403 ? 'EXPERT_TELEGRAM_UNAVAILABLE' : 'TELEGRAM_DELIVERY_FAILED';
      const message =
        response.status === 403
          ? 'The expert has not started the Telegram bot or has blocked it'
          : 'Telegram could not deliver the message';
      throw new ServiceUnavailableError(code, message, 502);
    }
    return payload.result;
  }
}

export class DisabledTelegramMessenger implements ExpertMessenger {
  sendMessage(): Promise<never> {
    return Promise.reject(
      new ServiceUnavailableError(
        'TELEGRAM_NOT_CONFIGURED',
        'Telegram integration is not configured',
      ),
    );
  }


  sendNotice(): Promise<never> {
    return Promise.reject(
      new ServiceUnavailableError(
        'TELEGRAM_NOT_CONFIGURED',
        'Telegram integration is not configured',
      ),
    );
  }
}
