import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { TelegramClient } from './telegram/client.js';

const config = loadConfig();
if (config.payments) throw new Error('PAYMENT_GATEWAY_UNAVAILABLE: the production Solana adapter is not implemented until Milestone 4');
const pool = createPool(config.databaseUrl);
const telegram = config.telegram
  ? { messenger: new TelegramClient(config.telegram.botToken), webhookSecret: config.telegram.webhookSecret }
  : undefined;
const app = buildApp({
  pool,
  logger: {
    level: config.logLevel,
    redact: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers.x-telegram-bot-api-secret-token',
    ],
  },
  ...(telegram ? { telegram } : {}),
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Shutting down');
  await app.close();
  await pool.end();
};

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  app.log.error(error);
  await pool.end();
  process.exitCode = 1;
}
