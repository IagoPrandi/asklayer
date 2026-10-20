import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { createPool } from './db/pool.js';
import { TelegramClient } from './telegram/client.js';
import { PaymentService } from './payments/service.js';
import { SolanaEscrowGateway } from './payments/solana-gateway.js';
import { PaymentWorker } from './payments/worker.js';
import type { PaymentEvent } from './payments/telemetry.js';
import { IdentityWindowService } from './identity-windows/service.js';
import { SolanaIdentityWindowGateway } from './identity-windows/solana-gateway.js';

const config = loadConfig();
const pool = createPool(config.databaseUrl);
const telegram = config.telegram
  ? {
      messenger: new TelegramClient(config.telegram.botToken),
      webhookSecret: config.telegram.webhookSecret,
    }
  : undefined;
const journalPool = config.payments
  ? createPool(config.databaseUrl)
  : undefined;
const counts = new Map<string, number>();
const telemetry = (event: PaymentEvent): void => {
  counts.set(event.stage, (counts.get(event.stage) ?? 0) + 1);
  app.log.info({ ...event, count: counts.get(event.stage) }, 'Payment stage');
};
let payments: PaymentService | undefined;
let worker: PaymentWorker | undefined;
let identityWindows: IdentityWindowService | undefined;
try {
  if (config.payments) {
    if (!telegram)
      throw new Error(
        'PAYMENTS_REQUIRE_TELEGRAM: configure Telegram before enabling payments',
      );
    await pool.query('SELECT escrow_address FROM payment_dispatches LIMIT 0');
    await pool.query('SELECT escrow_address FROM payment_submissions LIMIT 0');
    await pool.query('SELECT scope,buyer_wallet,total_amount FROM budget_accounts LIMIT 0');
    await pool.query('SELECT id FROM consultation_sessions LIMIT 0');
    await pool.query('SELECT escrow_id FROM budget_rounds LIMIT 0');
    await pool.query('SELECT tx_message,last_checked_at FROM expert_identity_payment_requests LIMIT 0');
    await pool.query('SELECT identity_window_id,identity_payment_request_id FROM telegram_notices LIMIT 0');
    const gateway = await SolanaEscrowGateway.create(
      journalPool!,
      process.env,
      telemetry,
    );
    payments = new PaymentService(
      pool,
      telegram.messenger,
      config.payments,
      gateway,
      undefined,
      telemetry,
      journalPool,
    );
    identityWindows = new IdentityWindowService(pool, telegram.messenger, config.identityWindows,
      new SolanaIdentityWindowGateway(gateway.rpc), telemetry);
    worker = new PaymentWorker(payments, telemetry, 1000, identityWindows);
  } else if (telegram) {
    // Paid windows continue to expire even when purchases/payments are disabled.
    identityWindows = new IdentityWindowService(pool, telegram.messenger, undefined, undefined, telemetry);
    worker = new PaymentWorker(identityWindows, telemetry, 5000);
  }
} catch (error) {
  await pool.end();
  await journalPool?.end();
  // Startup failures must not print RPC URLs, credentials or nested exceptions.
  // eslint-disable-next-line preserve-caught-error -- RPC causes can expose credentials in the startup stack.
  throw new Error(
    error instanceof Error && /^[A-Z_]+(?::[A-Za-z :]+)?$/.test(error.message)
      ? error.message
      : 'PAYMENT_STARTUP_FAILED',
  );
}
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
  ...(config.whatsapp ? { whatsapp: config.whatsapp } : {}),
  ...(payments ? { payments } : {}),
  ...(identityWindows ? { identityWindows } : {}),
});

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'Shutting down');
  await worker?.stop();
  await app.close();
  await pool.end();
  await journalPool?.end();
};

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

try {
  await app.listen({ host: config.host, port: config.port });
  worker?.start();
} catch (error) {
  app.log.error(error);
  await pool.end();
  await journalPool?.end();
  process.exitCode = 1;
}
