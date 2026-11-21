import { buildApp } from '../app.js';
import { createPool, type DatabasePool } from '../db/pool.js';
import { assertFreeSchema, loadFreeConfig } from './free-config.js';

let pool: DatabasePool | undefined;
let app: ReturnType<typeof buildApp> | undefined;
let closing: Promise<void> | undefined;
let stopRequested = false;
let listening = false;
function close(): Promise<void> {
  return closing ??= (async () => {
    try { await app?.close(); }
    finally { await pool?.end(); }
  })();
}
const stop = () => { stopRequested = true; if (listening) void close().catch(() => {
  process.stderr.write('FREE_RUNTIME_SHUTDOWN_FAILED\n');
  process.exitCode = 1;
}); };
process.once('SIGTERM', stop);
process.once('SIGINT', stop);
try {
  const config = loadFreeConfig();
  pool = createPool(config.databaseUrl);
  // pg idle-client errors must be observed without printing connection strings.
  pool.on('error', () => process.stderr.write('FREE_RUNTIME_DATABASE_CONNECTION_LOST\n'));
  await assertFreeSchema(pool);
  if (!stopRequested) {
    app = buildApp({pool, whatsapp: config.whatsapp!, runtimeReadiness: true, requireCompletionFeedback: true,
      logger: {level: config.logLevel, redact: ['req', 'res', 'err']}});
    await app.listen({host: config.host, port: config.port});
    listening = true;
  }
  if (stopRequested) await close();
} catch (error) {
  const code = error instanceof Error && /^(?:FREE_RUNTIME|BAILEYS)_[A-Z_]+$/.test(error.message)
    ? error.message : 'FREE_RUNTIME_START_FAILED';
  process.stderr.write(`${code}\n`);
  await close().catch(() => process.stderr.write('FREE_RUNTIME_SHUTDOWN_FAILED\n'));
  process.exitCode = 1;
}
