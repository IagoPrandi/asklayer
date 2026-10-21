import { randomBytes } from 'node:crypto';
import { mkdir, open, realpath, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import makeWASocket, { Browsers, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { BaileysTestSession } from '../src/whatsapp/baileys/session.js';
import { protectBaileysConsole } from '../src/whatsapp/baileys/diagnostics.js';
import { pinBaileysAccount } from '../src/whatsapp/baileys/identity.js';

export function baileysTestConfig(env: NodeJS.ProcessEnv, workspace = process.cwd()) {
  const authDir = env.WHATSAPP_BAILEYS_AUTH_DIR?.trim() || resolve(homedir(), '.askhuman', 'whatsapp-baileys-dev');
  if (!isAbsolute(authDir)) throw new Error('WHATSAPP_BAILEYS_AUTH_DIR must be absolute');
  const within = relative(resolve(workspace), resolve(authDir));
  if (!within || (!within.startsWith(`..${sep}`) && within !== '..' && !isAbsolute(within)))
    throw new Error('WHATSAPP_BAILEYS_AUTH_DIR must stay outside the project');
  const portText = env.WHATSAPP_BAILEYS_PORT ?? '3113';
  if (!/^\d{4,5}$/.test(portText) || Number(portText) < 1024 || Number(portText) > 65535)
    throw new Error('WHATSAPP_BAILEYS_PORT must be an integer from 1024 to 65535');
  return { authDir: resolve(authDir), port: Number(portText) };
}

/** Resolve existing ancestors before creating secrets, including Windows junctions. */
export async function checkAuthDirectory(authDir: string, workspace: string) {
  let ancestor = authDir;
  const missing: string[] = [];
  while (true) {
    try { ancestor = await realpath(ancestor); break; }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      const parent = dirname(ancestor);
      if (parent === ancestor) throw new Error('BAILEYS_AUTH_DIRECTORY_UNRESOLVED', { cause: error });
      missing.unshift(relative(parent, ancestor)); ancestor = parent;
    }
  }
  const resolved = resolve(ancestor, ...missing);
  baileysTestConfig({ WHATSAPP_BAILEYS_AUTH_DIR: resolved }, await realpath(workspace));
  return resolved;
}

function page(nonce: string) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AskHuman WhatsApp connection test</title>
<style nonce="${nonce}">body{font:16px/1.5 system-ui;max-width:620px;margin:40px auto;padding:0 20px}button{font:inherit;padding:10px 16px}img{display:block;max-width:280px;width:100%;margin:24px 0}#error{color:#a52222}small{display:block;margin-top:24px}</style>
<h1>WhatsApp connection test</h1><p>Use your WhatsApp account's Linked devices screen to scan the QR code.</p>
<p id="connection" role="status">Starting…</p><img id="qr" alt="WhatsApp device linking QR code" hidden>
<p id="result" role="status"></p><p id="error" role="alert"></p>
<button id="send" type="button" disabled>Send one test to the linked account</button>
<small>Local development only. No consultation dispatch or automatic replies. Test text: AskHuman WhatsApp connection test.</small>
<script nonce="${nonce}">
const button=document.getElementById('send'), qr=document.getElementById('qr');
let qrVisible=false;
async function refresh(){
 try{
  const response=await fetch('/status',{cache:'no-store'});if(!response.ok)throw new Error('Status unavailable');
  const state=await response.json();
  document.getElementById('connection').textContent='Connection: '+state.connection;
  document.getElementById('result').textContent='Test: '+state.test+' · Incoming live messages: '+state.incomingCount+' · Library diagnostics: '+state.libraryDiagnostics;
  document.getElementById('error').textContent=state.error||'';
  button.disabled=!state.canSendTest;
  if(state.qrAvailable){qr.src='/qr?t='+Date.now();qr.hidden=false;qrVisible=true;}
  else if(qrVisible){qr.removeAttribute('src');qr.hidden=true;qrVisible=false;}
 }catch{button.disabled=true;qr.hidden=true;document.getElementById('error').textContent='Local connection test unavailable';}
}
button.addEventListener('click',async()=>{button.disabled=true;try{
 const response=await fetch('/test',{method:'POST',headers:{'x-askhuman-local-token':'${nonce}'}});
 if(!response.ok){const data=await response.json();document.getElementById('error').textContent=data.error;}
}catch{document.getElementById('error').textContent='Test outcome unknown. Do not retry automatically';}await refresh();});
void refresh();setInterval(()=>{void refresh();},2000);
</script></html>`;
}

export function buildBaileysTestPanel(session: BaileysTestSession, port: number) {
  const app = Fastify({ logger: false, bodyLimit: 1024 });
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const token = randomBytes(24).toString('base64url');
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
      .header('Content-Security-Policy', `default-src 'none'; script-src 'nonce-${token}'; style-src 'nonce-${token}'; img-src 'self'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`);
    const navigation = request.method === 'GET' && request.url === '/' &&
      request.headers['sec-fetch-mode'] === 'navigate' && request.headers['sec-fetch-dest'] === 'document';
    if (request.headers.host !== host || (!navigation && ['cross-site', 'same-site'].includes(String(request.headers['sec-fetch-site']))) ||
        (request.headers.origin && request.headers.origin !== origin))
      return reply.code(403).send({ error: 'LOCAL_ORIGIN_REQUIRED' });
    if (request.method === 'POST' && (request.headers.origin !== origin || request.headers['x-askhuman-local-token'] !== token))
      return reply.code(403).send({ error: 'LOCAL_ACTION_TOKEN_REQUIRED' });
  });
  app.setErrorHandler((_error, _request, reply) => reply.code(500).send({ error: 'BAILEYS_LOCAL_REQUEST_FAILED' }));
  app.get('/', async (_request, reply) => reply.type('text/html').send(page(token)));
  app.get('/status', () => Promise.resolve(session.status()));
  app.get('/qr', async (_request, reply) => {
    const qr = session.pairingQr();
    if (!qr) return reply.code(404).send({ error: 'BAILEYS_QR_UNAVAILABLE' });
    const png = await QRCode.toBuffer(qr, { type: 'png', margin: 2, width: 280 });
    if (qr !== session.pairingQr()) return reply.code(409).send({ error: 'BAILEYS_QR_CHANGED' });
    return reply.type('image/png').send(png);
  });
  app.post('/test', async (_request, reply) => {
    try { await session.sendSelfTest(); return { test: session.status().test }; }
    catch (error) {
      const code = error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message) ? error.message : 'BAILEYS_TEST_FAILED';
      return reply.code(code === 'BAILEYS_DELIVERY_UNKNOWN' ? 502 : 409).send({ error: code });
    }
  });
  return app;
}

export async function runBaileysTest(args = process.argv.slice(2), env = process.env) {
  if (args.length > 1 || args.some(arg => arg !== '--check')) throw new Error('BAILEYS_USAGE: npm run whatsapp:baileys [-- --check]');
  const config = baileysTestConfig(env);
  config.authDir = await checkAuthDirectory(config.authDir, process.cwd());
  if (args.includes('--check')) {
    console.log(JSON.stringify({ ready: true, host: '127.0.0.1', port: config.port, authOutsideProject: true,
      provider: 'baileys', socketStarted: false, databaseRequired: false, metaCredentialsRequired: false }));
    return;
  }
  await mkdir(config.authDir, { recursive: true, mode: 0o700 });
  const lockPath = resolve(config.authDir, 'askhuman-session.lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('BAILEYS_SESSION_LOCKED: verify the owner before removing a stale lock', { cause: error });
    throw error;
  }
  let session: BaileysTestSession | undefined;
  let app: ReturnType<typeof buildBaileysTestPanel> | undefined;
  const libraryDiagnostic = (level: string) => {
    session?.noteLibraryDiagnostic();
    process.stderr.write(JSON.stringify({ code: 'BAILEYS_DEPENDENCY_DIAGNOSTIC', level }) + '\n');
  };
  const restoreConsole = protectBaileysConsole(console, libraryDiagnostic);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    // Leave the owner lock in place if shutdown fails; another process must not reuse live keys.
    await session?.stop();
    await app?.close();
    await lock.close();
    await unlink(lockPath);
    restoreConsole();
  };
  try {
    await lock.writeFile(String(process.pid));
    const { state, saveCreds } = await useMultiFileAuthState(config.authDir);
    session = new BaileysTestSession(() => Promise.resolve({ saveCreds, socket: makeWASocket({ auth: state,
      logger: pino({ level: 'warn', hooks: { logMethod(_args, _method, level) { libraryDiagnostic(String(level)); } } }),
      browser: Browsers.ubuntu('AskHuman development'),
      syncFullHistory: false, shouldSyncHistoryMessage: () => false, fireInitQueries: false,
      markOnlineOnConnect: false, emitOwnEvents: false,
      shouldIgnoreJid: jid => !/^\d+(?::\d+)?@(s\.whatsapp\.net|lid)$/.test(jid),
    }) }), selfJid => pinBaileysAccount(config.authDir, selfJid));
    app = buildBaileysTestPanel(session, config.port);
    await app.listen({ host: '127.0.0.1', port: config.port });
    await session.start();
    const stop = () => { void close().catch(() => { process.stderr.write('BAILEYS_SHUTDOWN_FAILED\n'); process.exitCode = 1; }); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    process.stdout.write(JSON.stringify({ panel: `http://127.0.0.1:${config.port}`, provider: 'baileys', mode: 'local_connection_test' }) + '\n');
  } catch (error) { await close(); throw error; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { await runBaileysTest(); }
  catch (error) {
    process.stderr.write((error instanceof Error && /^(BAILEYS_|WHATSAPP_BAILEYS_)/.test(error.message) ? error.message : 'BAILEYS_START_FAILED') + '\n');
    process.exitCode = 1;
  }
}
