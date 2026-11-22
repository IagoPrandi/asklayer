import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
const require = createRequire(`${process.cwd()}/package.json`);
const { Client } = require('pg');
let client;
let stage = 'argumentos';
try {
  const { values } = parseArgs({ options: { database: { type: 'string' }, status: { type: 'string' },
    container: { type: 'string', default: 'askhuman-worker' } } });
  if (!values.database || !values.status || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(values.container) ||
      !process.env.RELEASE_INSPECTION_DATABASE_URL || !process.env.WHATSAPP_ACCOUNT_NAMESPACE) {
    throw new Error('Informe --database, --status, RELEASE_INSPECTION_DATABASE_URL e WHATSAPP_ACCOUNT_NAMESPACE.');
  }
  const operations = JSON.parse((await readFile(values.status, 'utf8')).replace(/^\uFEFF/, ''));
  for (const field of ['open_calls', 'active_invitations', 'pending_input', 'pending_output', 'uncertain_output', 'financial_rounds', 'blocked_notices']) {
    if (!Number.isInteger(operations[field]) || operations[field] < 0) throw new Error('Relatório de filas inválido.');
  }
  if (typeof operations.safeToStop !== 'boolean') throw new Error('Relatório de filas inválido.');
  stage = 'inspeção Docker';
  const { stdout } = await run('docker', ['inspect', '--format', '{{.Image}} {{.State.Status}}', values.container], { timeout: 15000 });
  const match = /^(sha256:[a-f0-9]{64}) (running|exited|created|paused|restarting|dead)\s*$/.exec(stdout);
  if (!match) throw new Error('Resposta Docker inválida.');
  let readiness;
  try {
    await run('docker', ['exec', values.container, 'node', '-e', "fetch('http://127.0.0.1:3000/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"], { timeout: 15000 });
    readiness = 'ready';
  } catch { readiness = 'unavailable'; }
  stage = 'conexão ao banco';
  client = new Client({ connectionString: process.env.RELEASE_INSPECTION_DATABASE_URL, connectionTimeoutMillis: 5000 });
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const db = await client.query('SELECT current_database() AS name');
  if (db.rows[0].name !== values.database) throw new Error('Banco selecionado difere do confirmado.');
  stage = 'consulta da lease';
  const lease = await client.query(`SELECT count(*)::int AS count FROM pg_locks
    WHERE locktype='advisory' AND granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
    AND classid = ((hashtextextended($1,0) >> 32) & 4294967295)::oid
    AND objid = (hashtextextended($1,0) & 4294967295)::oid AND objsubid=1`, [process.env.WHATSAPP_ACCOUNT_NAMESPACE]);
  await client.query('COMMIT');
  const queues = Object.fromEntries(['open_calls', 'active_invitations', 'pending_input', 'pending_output', 'uncertain_output', 'financial_rounds', 'blocked_notices', 'safeToStop'].map(field => [field, operations[field]]));
  console.log(JSON.stringify({ inspectedAt: new Date().toISOString(), database: values.database,
    image: match[1], containerState: match[2], readiness, leases: lease.rows[0].count, queues,
    queueStatusSource: 'provided status snapshot; check its capture time separately' }, null, 2));
} catch (error) {
  console.error(error.message?.startsWith('Informe') || error.message?.startsWith('Banco selecionado') || error.message?.startsWith('Relatório') ? error.message : `Preflight falhou na etapa ${stage}${error.code ? ` (${error.code})` : ''}.`);
  process.exitCode = 1;
} finally {
  if (client) await client.end().catch(() => {});
}
