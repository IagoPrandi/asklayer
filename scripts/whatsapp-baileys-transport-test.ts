import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { createPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { startBaileysRuntime } from '../src/whatsapp/baileys/runtime.js';
import { validateAccount, type BaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { readBaileysVerificationEnvironment } from './whatsapp-baileys-verify.js';
import { BaileysTransportVerification, OperatorReviewedVerificationPrivacy, VERIFICATION_TERMS, VERIFICATION_TEXT } from './lib/baileys-transport-verification.js';

export function buildTransportVerificationPanel(service: BaileysTransportVerification,
  runtime: Pick<Awaited<ReturnType<typeof startBaileysRuntime>>, 'session' | 'outbox'>, port: number) {
  const app = Fastify({ logger: false, bodyLimit: 4096 });
  const token = randomBytes(24).toString('base64url');
  const host = `127.0.0.1:${port}`, origin = `http://${host}`;
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control','no-store').header('X-Frame-Options','DENY').header('Referrer-Policy','no-referrer')
      .header('X-Content-Type-Options','nosniff').header('Content-Security-Policy',
        `default-src 'none'; script-src 'nonce-${token}'; style-src 'nonce-${token}'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'`);
    const navigation = request.method === 'GET' && request.url === '/' && request.headers['sec-fetch-mode'] === 'navigate';
    if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== origin) ||
      (!navigation && ['same-site','cross-site'].includes(String(request.headers['sec-fetch-site']))))
      return reply.code(403).send({ error: 'LOCAL_ORIGIN_REQUIRED' });
    if (request.method === 'POST' && (request.headers.origin !== origin || request.headers['x-askhuman-local-token'] !== token))
      return reply.code(403).send({ error: 'LOCAL_ACTION_TOKEN_REQUIRED' });
  });
  app.setErrorHandler((error, _request, reply) => reply.code(409).send({ error:
    error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message) ? error.message : 'BAILEYS_VERIFICATION_ACTION_FAILED' }));
  app.get('/status', async () => ({ connection: runtime.session.status().connection,
    error: runtime.session.status().error, run: await service.status() }));
  app.post('/begin', () => service.begin());
  const body = { type: 'object', additionalProperties: false, required: ['runId'], properties: { runId: { type: 'string', format: 'uuid' } } };
  app.post<{ Body: { runId: string } }>('/confirm', { schema: { body } }, async request => {
    await service.confirm(request.body.runId); return { ok: true };
  });
  app.post<{ Body: { runId: string } }>('/review', { schema: { body } }, request => service.review(request.body.runId));
  app.post<{ Body: { runId: string; reviewDigest: string } }>('/send', { schema: { body: {
    ...body, required: ['runId','reviewDigest'], properties: { ...body.properties, reviewDigest: { type: 'string', pattern: '^[a-f0-9]{64}$' } },
  } } }, async request => {
    const input = await service.approve(request.body.runId, request.body.reviewDigest);
    const result = await runtime.outbox.enqueueText(input);
    return { queued: true, outboxId: result.outboxId };
  });
  app.get('/', (_request, reply) => reply.type('text/html').send(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AskHuman transport verification</title><style nonce="${token}">body{font:16px/1.5 system-ui;max-width:780px;margin:30px auto;padding:0 20px}button{font:inherit;margin:8px 8px 8px 0;padding:10px}pre{white-space:pre-wrap;overflow-wrap:anywhere;background:#eee;padding:12px}#error{color:#a00}</style>
<h1>WhatsApp transport verification</h1><p>${VERIFICATION_TERMS}</p>
<p>The AskHuman account is already paired. Generate a text LINK code below for the second account. No QR scan is needed for this test.</p>
<p>Keep this page private. The first step binds only a diagnostic fixture, not an existing specialist profile or a cross-channel account.</p>
<p id="connection" role="status"></p><p id="error" role="alert"></p>
<button id="begin">1. Generate participant code</button><pre id="code"></pre>
<p>Give the participant these terms and the exact LINK message. They send it from the second WhatsApp account to the already paired account. Keep the code out of shared logs and chat.</p>
<pre id="status"></pre><button id="confirm" disabled>2. Confirm participant and test consent</button>
<button id="review" disabled>3. Review exact test envelope</button><pre id="envelope"></pre>
<p>Fixed outgoing text: ${VERIFICATION_TEXT}</p>
<button id="send" disabled>4. Approve reviewed envelope and send once</button>
<p>On the second phone, open the message and use Reply with VERIFIED. Delivery, read and exact Reply are independent evidence. No automatic resend occurs.</p>
<script nonce="${token}">
let run=null, reviewDigest=null, busy=false;
const el=id=>document.getElementById(id);
async function post(path,body){const response=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json','x-askhuman-local-token':'${token}'},body:JSON.stringify(body)});const value=await response.json();if(!response.ok)throw new Error(value.error||'Action failed');return value;}
async function refresh(){try{const response=await fetch('/status',{cache:'no-store'});if(!response.ok)throw new Error('Status unavailable');const value=await response.json();run=value.run;el('connection').textContent='Connection: '+value.connection+(value.error?' · '+value.error:'');el('status').textContent=JSON.stringify(run,null,2);el('begin').disabled=busy||value.connection!=='connected'||(run&&['confirmed','approved'].includes(run.state));el('confirm').disabled=busy||!run||run.state!=='claimed'||run.expired;el('review').disabled=busy||!run||!['confirmed','approved'].includes(run.state)||run.expired;el('send').disabled=busy||!run||!reviewDigest||run.state!=='confirmed'||run.expired;}catch(error){el('error').textContent=error.message;}}
async function action(fn){if(busy)return;busy=true;await refresh();try{await fn();el('error').textContent='';}catch(error){el('error').textContent=error.message;}finally{busy=false;await refresh();}}
el('begin').onclick=()=>action(async()=>{const value=await post('/begin',{});el('code').textContent=value.message+'\\nExpires: '+value.expiresAt;reviewDigest=null;el('envelope').textContent='';});
el('confirm').onclick=()=>action(async()=>{await post('/confirm',{runId:run.runId});el('code').textContent='Participant claimed and confirmed. Code hidden.';});
el('review').onclick=()=>action(async()=>{const value=await post('/review',{runId:run.runId});reviewDigest=value.reviewDigest;el('envelope').textContent=value.envelope;});
el('send').onclick=()=>action(async()=>{await post('/send',{runId:run.runId,reviewDigest});reviewDigest=null;});
void refresh();setInterval(refresh,1500);
</script></html>`));
  return app;
}

export async function runBaileysTransportTest(env = process.env) {
  const config = readBaileysVerificationEnvironment(env);
  const port = Number(env.WHATSAPP_BAILEYS_PORT ?? '3114');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('BAILEYS_VERIFICATION_PORT_INVALID');
  const binding = JSON.parse(await readFile(resolve(config.authDir, 'askhuman-account.json'), 'utf8')) as BaileysAccount;
  validateAccount(binding);
  const pool = createPool(config.connectionString);
  let runtime: Awaited<ReturnType<typeof startBaileysRuntime>> | undefined;
  let app: ReturnType<typeof buildTransportVerificationPanel> | undefined;
  let closing = false;
  const close = async () => {
    if (closing) return; closing = true;
    try { await app?.close(); await runtime?.stop(); } finally { await pool.end(); }
  };
  try {
    await runMigrations(pool);
    const service = new BaileysTransportVerification(pool, binding); await service.initialize();
    runtime = await startBaileysRuntime(pool, { provider: 'baileys', authDir: config.authDir }, new OperatorReviewedVerificationPrivacy(service),
      code => process.stderr.write(JSON.stringify({ code })+'\n'), { authorize: service.authorize, inbox: service });
    app = buildTransportVerificationPanel(service, runtime, port);
    await app.listen({ host: '127.0.0.1', port });
    process.once('SIGINT', () => { void close(); }); process.once('SIGTERM', () => { void close(); });
    process.stdout.write(JSON.stringify({ panel: `http://127.0.0.1:${port}`, mode: 'isolated_transport_verification', automaticSend: false })+'\n');
  } catch (error) { await close(); throw error; }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { await runBaileysTransportTest(); }
  catch (error) { process.stderr.write((error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message)
    ? error.message : 'BAILEYS_TRANSPORT_VERIFICATION_FAILED')+'\n'); process.exitCode=1; }
}
