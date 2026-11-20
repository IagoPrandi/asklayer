import { createServer } from 'node:http';
import { createPool } from '../db/pool.js';
import { loadFreeWorkerConfig, startFreeWorker } from './free-worker.js';
import { isOperatingHours, runDailyRuntime, type DailyRuntime } from './operating-hours.js';

const shutdown = new AbortController();
let runtime: DailyRuntime | undefined;
const emit = (code: string) => process.stdout.write(`${code}\n`);
// Supervisor stays alive overnight; no database pool, socket or queries while closed.
const server = createServer((request, response) => {
  if (request.method !== 'GET' || request.url !== '/ready') { response.writeHead(404).end(); return; }
  const ready = !shutdown.signal.aborted && isOperatingHours() && !!runtime?.healthy();
  response.writeHead(ready ? 200 : 503, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  response.end(JSON.stringify({ status: ready ? 'ready' : 'unavailable' }));
});
process.once('SIGTERM', () => shutdown.abort());
process.once('SIGINT', () => shutdown.abort());
try {
  const config = loadFreeWorkerConfig();
  if (!shutdown.signal.aborted) await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(3000, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  await runDailyRuntime({ signal: shutdown.signal, onChange: value => { runtime = value; }, start: async () => {
    const pool = createPool(config.databaseUrl, { max: 4 });
    pool.on('error', () => emit('FREE_WORKER_DATABASE_CONNECTION_LOST'));
    try {
      const channel = await startFreeWorker(pool, config, emit);
      emit('FREE_WORKER_OPERATING_WINDOW_OPEN');
      return { healthy: () => channel.healthy(), restartRequired: () => {
        const { error } = channel.session.status();
        return error === 'BAILEYS_DATABASE_LEASE_LOST' || error === 'BAILEYS_INBOX_PERSIST_FAILED';
      }, stop: async () => {
        try { await channel.stop(); }
        finally { await pool.end(); emit('FREE_WORKER_OPERATING_WINDOW_CLOSED'); }
      } };
    } catch (error) { await pool.end(); throw error; }
  } });
} catch (error) {
  const code = error instanceof Error && /^(?:FREE_WORKER|FREE_RUNTIME|BAILEYS|OUTSIDE_OPERATING)_[A-Z_]+$/.test(error.message)
    ? error.message : 'FREE_WORKER_START_FAILED';
  emit(code);
  process.exitCode = 1;
} finally {
  server.closeAllConnections();
  if (server.listening) await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    .catch(() => { emit('FREE_WORKER_SHUTDOWN_FAILED'); process.exitCode = 1; });
}
