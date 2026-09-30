import { TelegramClient } from './client.js';

const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim();
const webhookUrl = process.env.TELEGRAM_WEBHOOK_URL?.trim();

if (!botToken || !webhookSecret || !webhookUrl) {
  throw new Error(
    'TELEGRAM_BOT_TOKEN, TELEGRAM_WEBHOOK_SECRET, and TELEGRAM_WEBHOOK_URL are required',
  );
}

const parsedWebhookUrl = new URL(webhookUrl);
if (parsedWebhookUrl.protocol !== 'https:' || parsedWebhookUrl.pathname !== '/telegram/webhook') {
  throw new Error('TELEGRAM_WEBHOOK_URL must be an HTTPS URL ending in /telegram/webhook');
}

await new TelegramClient(botToken).setWebhook(parsedWebhookUrl.toString(), webhookSecret);
process.stdout.write('Telegram webhook configured successfully.\n');
