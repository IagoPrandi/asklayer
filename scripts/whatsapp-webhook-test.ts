import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { AppError } from '../src/domain/errors.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { loadWhatsAppWebhookConfig, type WhatsAppWebhookConfig } from '../src/whatsapp/config.js';
import { WhatsAppInbox } from '../src/whatsapp/inbox.js';
import { registerWhatsAppWebhook } from '../src/whatsapp/webhook.js';

export function readWhatsAppTestEnvironment(env: NodeJS.ProcessEnv) {
  const connectionString = env.WHATSAPP_TEST_DATABASE_URL?.trim();
  if (!connectionString) throw new Error('WHATSAPP_TEST_DATABASE_URL is required; the application database is never selected implicitly');
  let database: URL;
  try { database = new URL(connectionString); }
  catch { throw new Error('WHATSAPP_TEST_DATABASE_URL must be a valid PostgreSQL URL'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(database.hostname) ||
      !/^\/[a-z0-9_]+_test$/.test(database.pathname) || database.search || database.hash) {
    throw new Error('WHATSAPP_TEST_DATABASE_URL must select a loopback database ending in _test, without query parameters');
  }
  const portText = env.WHATSAPP_TEST_PORT?.trim() ?? '3112';
  const port = Number(portText);
  if (!/^\d{4,5}$/.test(portText) || port < 1024 || port > 65535)
    throw new Error('WHATSAPP_TEST_PORT must be an integer from 1024 to 65535');
  // This receiver is independent of the main application's channel enablement.
  const whatsapp = loadWhatsAppWebhookConfig(env);
  return { connectionString, databaseName: database.pathname.slice(1), port, whatsapp };
}

/** Test-only durable receiver. No API, MCP, checkout, dispatcher or specialist workflow. */
export function buildWhatsAppTestReceiver(pool: DatabasePool, config: WhatsAppWebhookConfig) {
  const app = Fastify({ logger: false, bodyLimit: 256 * 1024 });
  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof AppError)
      return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
    return reply.code(500).send({ error: { code: 'WHATSAPP_TEST_REQUEST_FAILED' } });
  });
  registerWhatsAppWebhook(app, config, new WhatsAppInbox(pool, config.phoneNumberId));
  return app;
}

export async function runWhatsAppWebhookTest(args = process.argv.slice(2), env = process.env) {
  if (args.length > 1 || args.some(arg => arg !== '--check'))
    throw new Error('Usage: npm run whatsapp:receive-test [-- --check]');
  const config = readWhatsAppTestEnvironment(env);
  const pool = createPool(config.connectionString);
  const app = buildWhatsAppTestReceiver(pool, config.whatsapp);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    try { await app.close(); } finally { await pool.end(); }
  };
  try {
    const actual = await pool.query<{ name: string }>('SELECT current_database() AS name');
    if (actual.rows[0]?.name !== config.databaseName)
      throw new Error('The connected database does not match the selected test database');
    if (args.includes('--check')) {
      console.log(JSON.stringify({ ready: true, database: config.databaseName, host: '127.0.0.1', port: config.port,
        migrationsRun: false, providerConfigurationChanged: false }));
      await close();
      return;
    }
    // Only the explicitly selected isolated test database is migrated.
    await runMigrations(pool);
    await app.listen({ host: '127.0.0.1', port: config.port });
    const stop = () => { void close().catch(() => { console.error('WHATSAPP_TEST_SHUTDOWN_FAILED'); process.exitCode = 1; }); };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    console.log(JSON.stringify({ listening: `http://127.0.0.1:${config.port}/whatsapp/webhook`, database: config.databaseName,
      routes: ['GET /whatsapp/webhook', 'POST /whatsapp/webhook'], mode: 'durable_inbox_only' }));
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { await runWhatsAppWebhookTest(); }
  catch (error) {
    // Configuration errors contain setting names, never values or database URLs.
    console.error(error instanceof Error && /^(WHATSAPP_|WhatsApp |Usage:|The connected database)/.test(error.message)
      ? error.message : 'WHATSAPP_TEST_START_FAILED');
    process.exitCode = 1;
  }
}
