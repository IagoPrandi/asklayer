import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, open, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import Fastify from 'fastify';
import { baileysTestConfig, checkAuthDirectory, hasBaileysPairedCredentials } from '../src/whatsapp/baileys/auth.js';
import makeWASocket, { Browsers, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import { BaileysTestSession } from '../src/whatsapp/baileys/session.js';
import { baileysLogDiagnostic, observeBaileysPairing, protectBaileysConsole } from '../src/whatsapp/baileys/diagnostics.js';
import { pinBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { baileysSocketOptions } from '../src/whatsapp/baileys/socket-options.js';

export { baileysTestConfig, checkAuthDirectory } from '../src/whatsapp/baileys/auth.js';

/** Closes the real transport once; never injects connection events or sends a message. */
export async function verifyBaileysReconnect(session: BaileysTestSession, disconnect: () => Promise<void>, timeoutMs = 20000) {
  const wait = async (ready: () => boolean) => {
    const deadline = Date.now() + timeoutMs;
    while (!ready()) {
      const status = session.status();
      if (status.error || status.qrAvailable || ['pairing', 'logged_out', 'stopped', 'disconnected'].includes(status.connection))
        throw new Error('BAILEYS_RECONNECT_CHECK_NOT_READY');
      if (Date.now() >= deadline) throw new Error('BAILEYS_RECONNECT_CHECK_TIMEOUT');
      await delay(100);
    }
  };
  await wait(() => session.status().connection === 'connected');
  const before = session.status();
  await disconnect();
  await wait(() => session.status().connection === 'connected' && session.status().reconnects > before.reconnects);
  if (session.status().test !== before.test) throw new Error('BAILEYS_RECONNECT_CHECK_TEST_CHANGED');
}

function page(nonce: string, panelInstance: string) {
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
let qrVisible=false, actionError='', actionPending=false;
async function refresh(){
 try{
  const response=await fetch('/status',{cache:'no-store'});if(!response.ok)throw new Error('Status unavailable');
  const state=await response.json();
  if(state.panelInstance!=='${panelInstance}'){
   button.disabled=true;qr.removeAttribute('src');qr.hidden=true;
   document.getElementById('error').textContent='Panel restarted. Reload this page before linking or sending a test.';
   return false;
  }
  document.getElementById('connection').textContent='Connection: '+state.connection;
  document.getElementById('result').textContent='Test: '+state.test+' · Incoming live messages: '+state.incomingCount+' · Library diagnostics: '+state.libraryDiagnostics;
  document.getElementById('error').textContent=actionError||state.error||'';
  button.disabled=actionPending||!state.canSendTest;
  if(state.qrAvailable){qr.src='/qr?t='+Date.now();qr.hidden=false;qrVisible=true;}
  else if(qrVisible){qr.removeAttribute('src');qr.hidden=true;qrVisible=false;}
  return state.canSendTest;
 }catch{button.disabled=true;qr.hidden=true;document.getElementById('error').textContent=actionError||'Local connection test unavailable';return false;}
}
button.addEventListener('click',async()=>{if(actionPending)return;if(!await refresh()||actionPending)return;actionPending=true;button.disabled=true;try{
 const response=await fetch('/test',{method:'POST',headers:{'x-askhuman-local-token':'${nonce}'}});
 if(!response.ok){const data=await response.json();actionError=data.error;}
}catch{actionError='Test outcome unknown. Do not retry automatically';}finally{actionPending=false;}await refresh();});
void refresh();setInterval(()=>{void refresh();},2000);
</script></html>`;
}

export function buildBaileysTestPanel(session: BaileysTestSession, port: number) {
  const app = Fastify({ logger: false, bodyLimit: 1024 });
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const token = randomBytes(24).toString('base64url');
  const panelInstance = randomBytes(16).toString('hex');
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
  app.get('/', async (_request, reply) => reply.type('text/html').send(page(token, panelInstance)));
  app.get('/status', () => Promise.resolve({ ...session.status(), panelInstance }));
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

/**
 * Opens one unauthenticated socket in a throwaway directory and reports whether WhatsApp accepts the announced
 * client version (it then offers a pairing QR). No account, configured session directory or message is involved.
 */
export async function checkBaileysHandshake(timeoutMs = 20000): Promise<{ code: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'askhuman-handshake-'));
  try {
    const { state } = await useMultiFileAuthState(dir);
    const socket = makeWASocket({ auth: state, logger: pino({ level: 'silent' }),
      browser: Browsers.ubuntu('AskHuman handshake check'), ...baileysSocketOptions });
    return await new Promise<{ code: string }>(settle => {
      const timer = setTimeout(() => finish('BAILEYS_HANDSHAKE_TIMEOUT'), timeoutMs);
      const finish = (code: string) => { clearTimeout(timer); void socket.end(undefined); settle({ code }); };
      socket.ev.on('connection.update', update => {
        if (update.qr) finish('BAILEYS_HANDSHAKE_ACCEPTED');
        else if (update.connection === 'close') {
          const status = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
          finish(status === 405 ? 'BAILEYS_CLIENT_VERSION_REJECTED' : 'BAILEYS_HANDSHAKE_CLOSED');
        }
      });
    });
  } finally { await rm(dir, { recursive: true, force: true }); }
}

export async function runBaileysTest(args = process.argv.slice(2), env = process.env) {
  if (args.length > 1 || args.some(arg => !['--check', '--check-handshake', '--verify-reconnect'].includes(arg)))
    throw new Error('BAILEYS_USAGE: npm run whatsapp:baileys [-- --check | --check-handshake | --verify-reconnect]');
  if (args.includes('--check-handshake')) {
    const result = await checkBaileysHandshake();
    console.log(JSON.stringify({ ...result, socketStarted: true, accountInvolved: false }));
    if (result.code !== 'BAILEYS_HANDSHAKE_ACCEPTED') process.exitCode = 1;
    return;
  }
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
  let activeSocket: ReturnType<typeof makeWASocket> | undefined;
  let app: ReturnType<typeof buildBaileysTestPanel> | undefined;
  const libraryDiagnostic = (level: string, code = 'BAILEYS_DEPENDENCY_DIAGNOSTIC') => {
    session?.noteLibraryDiagnostic();
    process.stderr.write(JSON.stringify({ code, level }) + '\n');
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
    if (args.includes('--verify-reconnect') && !hasBaileysPairedCredentials(state.creds))
      throw new Error('BAILEYS_RECONNECT_CHECK_REQUIRES_PAIRED_SESSION');
    session = new BaileysTestSession(() => {
      const socket = makeWASocket({ auth: state,
        logger: pino({ level: 'info', hooks: { logMethod(args, _method, level) {
          const code = baileysLogDiagnostic(args);
          if (level >= 40 || code !== 'BAILEYS_DEPENDENCY_DIAGNOSTIC') libraryDiagnostic(String(level), code);
        } } }),
        browser: Browsers.ubuntu('AskHuman development'),
        ...baileysSocketOptions,
      });
      observeBaileysPairing(socket, code => libraryDiagnostic('info', code));
      activeSocket = socket;
      return Promise.resolve({ saveCreds, socket });
    }, selfJid => pinBaileysAccount(config.authDir, selfJid));
    app = buildBaileysTestPanel(session, config.port);
    await app.listen({ host: '127.0.0.1', port: config.port });
    await session.start();
    const stop = () => { void close().catch(() => { process.stderr.write('BAILEYS_SHUTDOWN_FAILED\n'); process.exitCode = 1; }); };
    process.once('SIGINT', stop); process.once('SIGTERM', stop);
    process.stdout.write(JSON.stringify({ panel: `http://127.0.0.1:${config.port}`, provider: 'baileys', mode: 'local_connection_test' }) + '\n');
    if (args.includes('--verify-reconnect')) {
      const accountBefore = await readFile(resolve(config.authDir, 'askhuman-account.json'));
      await verifyBaileysReconnect(session, async () => {
        if (!activeSocket?.ws.isOpen) throw new Error('BAILEYS_RECONNECT_CHECK_NOT_READY');
        await activeSocket.ws.close();
      });
      if (!accountBefore.equals(await readFile(resolve(config.authDir, 'askhuman-account.json'))))
        throw new Error('BAILEYS_RECONNECT_CHECK_ACCOUNT_CHANGED');
      const status = session.status();
      await close();
      process.stdout.write(JSON.stringify({ code: 'BAILEYS_RECONNECT_VERIFIED', connection: status.connection,
        reconnects: status.reconnects, qrRequired: false, accountPinUnchanged: true, messageSent: false }) + '\n');
    }
  } catch (error) { await close(); throw error; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try { await runBaileysTest(); }
  catch (error) {
    process.stderr.write((error instanceof Error && /^(BAILEYS_|WHATSAPP_BAILEYS_)/.test(error.message) ? error.message : 'BAILEYS_START_FAILED') + '\n');
    process.exitCode = 1;
  }
}
