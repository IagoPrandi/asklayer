import { loadPaymentConfig, type PaymentConfig } from './payments/config.js';
import { loadIdentityWindowConfig, type IdentityWindowConfig } from './identity-windows/config.js';
import { loadWhatsAppConfig, type WhatsAppRuntimeConfig } from './whatsapp/config.js';
const LOG_LEVELS = new Set(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']);

export interface AppConfig {
  databaseUrl: string;
  host: string;
  port: number;
  logLevel: string;
  telegram?: TelegramConfig;
  whatsapp?: WhatsAppRuntimeConfig;
  payments?: PaymentConfig;
  identityWindows?: IdentityWindowConfig;
}

export interface TelegramConfig {
  botToken: string;
  webhookSecret: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required');
  }

  const port = Number(env.PORT ?? '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error('PORT must be an integer between 1 and 65535');
  }

  const logLevel = env.LOG_LEVEL ?? 'info';
  if (!LOG_LEVELS.has(logLevel)) {
    throw new Error(`LOG_LEVEL must be one of: ${[...LOG_LEVELS].join(', ')}`);
  }

  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const webhookSecret = env.TELEGRAM_WEBHOOK_SECRET?.trim();
  if ((botToken && !webhookSecret) || (!botToken && webhookSecret)) {
    throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET must be set together');
  }
  if (botToken && !/^\d+:[A-Za-z0-9_-]+$/.test(botToken)) {
    throw new Error('TELEGRAM_BOT_TOKEN has an invalid format');
  }
  if (webhookSecret && !/^[A-Za-z0-9_-]{16,256}$/.test(webhookSecret)) {
    throw new Error(
      'TELEGRAM_WEBHOOK_SECRET must contain 16-256 letters, digits, underscores, or hyphens',
    );
  }

  const config: AppConfig = {
    databaseUrl,
    host: env.HOST?.trim() || '127.0.0.1',
    port,
    logLevel,
  };
  const payments = loadPaymentConfig(env);
  if (payments) config.payments = payments;
  const identityWindows = loadIdentityWindowConfig(env);
  if (identityWindows) config.identityWindows = identityWindows;
  if (botToken && webhookSecret) config.telegram = { botToken, webhookSecret };
  const whatsapp = loadWhatsAppConfig(env);
  if (whatsapp) config.whatsapp = whatsapp;
  return config;
}
