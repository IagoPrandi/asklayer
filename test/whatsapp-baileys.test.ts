import { EventEmitter } from 'node:events';
import { mkdtemp, mkdir, readdir, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DisconnectReason, proto, type WASocket } from '@whiskeysockets/baileys';
import { BAILEYS_TEST_TEXT, BaileysTestSession } from '../src/whatsapp/baileys/session.js';
import { baileysLogDiagnostic, observeBaileysPairing, protectBaileysConsole } from '../src/whatsapp/baileys/diagnostics.js';
import { WHATSAPP_WEB_VERSION, baileysSocketOptions } from '../src/whatsapp/baileys/socket-options.js';
import { baileysTestConfig, buildBaileysTestPanel, checkAuthDirectory, runBaileysTest, verifyBaileysReconnect } from '../scripts/whatsapp-baileys-test.js';

function fixture(saveCreds = vi.fn().mockResolvedValue(undefined)) {
  const ev = new EventEmitter();
  const socket = { ev, user: { id: '55000000001:8@s.whatsapp.net' }, end: vi.fn().mockResolvedValue(undefined),
    sendMessage: vi.fn((_jid: string, _content: unknown, options: { messageId: string }) => Promise.resolve({ key: { id: options.messageId } })) };
  const create = vi.fn().mockResolvedValue({ socket: socket as unknown as WASocket, saveCreds });
  const session = new BaileysTestSession(create);
  return { socket, ev, create, session, saveCreds };
}
afterEach(() => { vi.useRealTimers(); });

describe('Baileys M0 session', () => {
  it('refuses the real reconnect mode without pairing and releases the private owner lock', async () => {
    const authDir = await mkdtemp(join(tmpdir(), 'askhuman-reconnect-'));
    try {
      await expect(runBaileysTest(['--verify-reconnect'], { WHATSAPP_BAILEYS_AUTH_DIR: authDir }))
        .rejects.toThrow('BAILEYS_RECONNECT_CHECK_REQUIRES_PAIRED_SESSION');
      expect(await readdir(authDir)).toEqual([]);
    } finally { await rm(authDir, { recursive: true, force: true }); }
  });

  it('verifies a controlled transport close and reconnection without sending', async () => {
    vi.useFakeTimers();
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { connection: 'open' });
    const disconnect = vi.fn(() => {
      f.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.connectionClosed } } } });
      setTimeout(() => f.ev.emit('connection.update', { connection: 'open' }), 1500);
      return Promise.resolve();
    });
    const check = verifyBaileysReconnect(f.session, disconnect);
    await vi.advanceTimersByTimeAsync(2000); await check;
    expect(disconnect).toHaveBeenCalledTimes(1); expect(f.create).toHaveBeenCalledTimes(2);
    expect(f.socket.sendMessage).not.toHaveBeenCalled(); await f.session.stop();
  });

  it('fails the reconnection check on revocation or a session requiring pairing', async () => {
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { qr: 'private-qr' });
    const disconnect = vi.fn().mockResolvedValue(undefined);
    await expect(verifyBaileysReconnect(f.session, disconnect)).rejects.toThrow('BAILEYS_RECONNECT_CHECK_NOT_READY');
    expect(disconnect).not.toHaveBeenCalled();
    f.ev.emit('connection.update', { connection: 'open' });
    await expect(verifyBaileysReconnect(f.session, () => {
      f.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut } } } });
      return Promise.resolve();
    })).rejects.toThrow('BAILEYS_RECONNECT_CHECK_NOT_READY');
    await f.session.stop();
  });

  it('times out rather than mistaking an unchanged connected socket for a reconnection', async () => {
    vi.useFakeTimers();
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { connection: 'open' });
    const check = expect(verifyBaileysReconnect(f.session, () => Promise.resolve(), 300))
      .rejects.toThrow('BAILEYS_RECONNECT_CHECK_TIMEOUT');
    await vi.advanceTimersByTimeAsync(400); await check;
    expect(f.socket.sendMessage).not.toHaveBeenCalled(); await f.session.stop();
  });

  it('identifies pairing stages and ACK failures without exposing dependency payloads', () => {
    const secret = { qr: 'private-qr', credentials: 'private-key' };
    expect(baileysLogDiagnostic([secret, 'failed to ack notification'])).toBe('BAILEYS_NOTIFICATION_ACK_FAILED');
    expect(baileysLogDiagnostic([secret, 'error in pairing'])).toBe('BAILEYS_PAIRING_FAILED');
    expect(baileysLogDiagnostic([secret, 'error in validating connection'])).toBe('BAILEYS_HANDSHAKE_FAILED');
    expect(baileysLogDiagnostic([secret, 'stream errored out'])).toBe('BAILEYS_STREAM_ERROR');
    expect(baileysLogDiagnostic([secret, 'private-key'])).toBe('BAILEYS_DEPENDENCY_DIAGNOSTIC');
    const ws = new EventEmitter(); const emit = vi.fn();
    observeBaileysPairing({ ws } as unknown as Pick<WASocket, 'ws'>, emit);
    ws.emit('CB:notification,type:companion_reg_refresh', secret);
    ws.emit('CB:iq,,pair-success', secret);
    expect(emit.mock.calls).toEqual([['BAILEYS_COMPANION_REG_REFRESH'], ['BAILEYS_PAIR_SUCCESS']]);
  });
  it('redacts dependency console arguments, retains diagnostic levels and restores the original console', () => {
    const target = { log: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn(), dir: vi.fn(),
      dirxml: vi.fn(), table: vi.fn(), trace: vi.fn() };
    const original = target.error;
    const emit = vi.fn(); const restore = protectBaileysConsole(target as unknown as Console, emit);
    try {
      target.error('Synthetic private key', { secret: 'Synthetic private session' });
      target.dir({ credentials: 'Synthetic credentials' });
      expect(emit.mock.calls).toEqual([['error'], ['dir']]);
      expect(original).not.toHaveBeenCalled();
    } finally { restore(); }
    expect(target.error).toBe(original);
  });
  it('pairs without exposing QR/account credentials in public status and never auto-replies', async () => {
    const f = fixture(); await f.session.start();
    f.ev.emit('connection.update', { qr: 'synthetic-private-qr' });
    expect(f.session.pairingQr()).toBe('synthetic-private-qr');
    expect(JSON.stringify(f.session.status())).not.toMatch(/synthetic-private-qr|55000000001/);
    f.ev.emit('messages.upsert', { type: 'append', messages: [{ key: { remoteJid: '55000000002@s.whatsapp.net' } }] });
    f.ev.emit('messages.upsert', { type: 'notify', messages: [
      { key: { remoteJid: '55000000002@s.whatsapp.net' }, message: { conversation: 'Private inbound text' } },
      { key: { remoteJid: '999@lid' } }, { key: { remoteJid: '99@g.us' } },
      { key: { remoteJid: 'status@broadcast' } }, { key: { remoteJid: '55000000001@s.whatsapp.net', fromMe: true } },
    ] });
    expect(f.session.status().incomingCount).toBe(2);
    expect(f.socket.sendMessage).not.toHaveBeenCalled();
    expect(JSON.stringify(f.session.status())).not.toContain('Private inbound text');
    await f.session.stop(); expect(f.session.pairingQr()).toBeUndefined();
  });

  it('sends a single fixed self-test and keeps exact receipts monotonic, including an early receipt', async () => {
    const f = fixture(); await f.session.start();
    await expect(f.session.sendSelfTest()).rejects.toThrow('BAILEYS_NOT_CONNECTED');
    f.ev.emit('connection.update', { connection: 'open' });
    f.socket.sendMessage.mockImplementationOnce((jid, _content, options) => {
      f.ev.emit('messages.update', [{ key: { id: options.messageId, remoteJid: jid, fromMe: true }, update: { status: proto.WebMessageInfo.Status.READ } }]);
      return Promise.resolve({ key: { id: options.messageId } });
    });
    await f.session.sendSelfTest();
    expect(f.socket.sendMessage).toHaveBeenCalledWith('55000000001@s.whatsapp.net', { text: BAILEYS_TEST_TEXT }, expect.anything());
    expect(f.session.status().test).toBe('read');
    const id = f.socket.sendMessage.mock.calls[0]![2].messageId;
    f.ev.emit('messages.update', [{ key: { id, remoteJid: '55000000001@s.whatsapp.net', fromMe: true }, update: { status: proto.WebMessageInfo.Status.DELIVERY_ACK } }]);
    expect(f.session.status().test).toBe('read');
    await expect(f.session.sendSelfTest()).rejects.toThrow('BAILEYS_TEST_ALREADY_ATTEMPTED');
    await f.session.stop();
  });

  it('does not treat acceptance as delivery or accept receipts for another chat', async () => {
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { connection: 'open' });
    await f.session.sendSelfTest(); expect(f.session.status().test).toBe('accepted');
    const id = f.socket.sendMessage.mock.calls[0]![2].messageId;
    f.ev.emit('messages.update', [{ key: { id, remoteJid: '55000000002@s.whatsapp.net', fromMe: true }, update: { status: proto.WebMessageInfo.Status.READ } }]);
    expect(f.session.status().test).toBe('accepted');
    await f.session.stop();
  });

  it('preserves uncertain sends and refuses another attempt after transport failure', async () => {
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { connection: 'open' });
    f.socket.sendMessage.mockRejectedValueOnce(new Error('Synthetic lost acknowledgement'));
    await expect(f.session.sendSelfTest()).rejects.toThrow('BAILEYS_DELIVERY_UNKNOWN');
    expect(f.session.status().test).toBe('delivery_unknown');
    await expect(f.session.sendSelfTest()).rejects.toThrow('BAILEYS_TEST_ALREADY_ATTEMPTED');
    expect(f.socket.sendMessage).toHaveBeenCalledTimes(1); await f.session.stop();
  });

  it('bounds reconnection, stops on revocation and never reconnects after shutdown', async () => {
    vi.useFakeTimers();
    const f = fixture(); await f.session.start();
    const closed = (code: number) => f.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: code } } } });
    for (const delay of [1000, 3000, 10000]) { closed(DisconnectReason.connectionClosed); await vi.advanceTimersByTimeAsync(delay); }
    closed(DisconnectReason.connectionClosed); await vi.advanceTimersByTimeAsync(20000);
    expect(f.create).toHaveBeenCalledTimes(4); expect(f.session.status().connection).toBe('disconnected');
    await f.session.stop();
    const revoked = fixture(); await revoked.session.start();
    revoked.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.loggedOut } } } });
    await vi.advanceTimersByTimeAsync(20000);
    expect(revoked.session.status().connection).toBe('logged_out'); expect(revoked.create).toHaveBeenCalledTimes(1);
    await revoked.session.stop();
    const stopped = fixture(); await stopped.session.start();
    stopped.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.restartRequired } } } });
    await stopped.session.stop(); await vi.advanceTimersByTimeAsync(20000); expect(stopped.create).toHaveBeenCalledTimes(1);
  });

  it('names a client-version rejection (status 405) instead of the generic closed code, without retrying', async () => {
    vi.useFakeTimers();
    const f = fixture(); await f.session.start();
    f.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 405 } } } });
    await vi.advanceTimersByTimeAsync(20000);
    expect(f.session.status()).toMatchObject({ connection: 'disconnected', error: 'BAILEYS_CLIENT_VERSION_REJECTED', reconnects: 0 });
    expect(f.create).toHaveBeenCalledTimes(1);
    const other = fixture(); await other.session.start();
    other.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.badSession } } } });
    expect(other.session.status().error).toBe('BAILEYS_CONNECTION_CLOSED');
    await f.session.stop(); await other.session.stop();
  });

  it('announces one explicit WhatsApp Web version on every socket the product and the panel open', () => {
    expect(WHATSAPP_WEB_VERSION).toHaveLength(3);
    expect(WHATSAPP_WEB_VERSION.every(part => Number.isInteger(part) && part > 0)).toBe(true);
    expect(baileysSocketOptions.version).toBe(WHATSAPP_WEB_VERSION);
  });

  it('refuses the handshake check combined with another mode', async () => {
    await expect(runBaileysTest(['--check-handshake', '--check'], {})).rejects.toThrow('BAILEYS_USAGE');
  });

  describe('reconnection after the quick attempts', () => {
    const closeWith = (f: ReturnType<typeof fixture>, code?: number) =>
      f.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: code === undefined ? {} : { output: { statusCode: code } } } });
    /** The session must wait the whole delay, and reconnect exactly when it ends. */
    async function expectRetryAfter(f: ReturnType<typeof fixture>, delay: number) {
      const before = f.create.mock.calls.length;
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(f.create).toHaveBeenCalledTimes(before);
      await vi.advanceTimersByTimeAsync(1);
      expect(f.create).toHaveBeenCalledTimes(before + 1);
    }

    it('keeps trying after the quick attempts, waiting 1, 5 and 15 minutes and then every 15 minutes, and reports each close', async () => {
      vi.useFakeTimers();
      const f = fixture(); await f.session.start();
      for (const delay of [1000, 3000, 10000]) { closeWith(f, DisconnectReason.connectionClosed); await expectRetryAfter(f, delay); }
      expect(f.session.status()).toMatchObject({ connection: 'connecting', reconnects: 3 });
      for (const delay of [60_000, 300_000, 900_000, 900_000, 900_000]) {
        closeWith(f, DisconnectReason.connectionClosed);
        expect(f.session.status()).toMatchObject({ connection: 'disconnected', error: 'BAILEYS_CONNECTION_CLOSED' });
        await expectRetryAfter(f, delay);
        expect(f.session.status().error).toBeNull();
      }
      expect(f.session.status().reconnects).toBe(8);
      await f.session.stop();
    });

    it('goes back to the quick attempts only after the connection stays open, not after one that closes again at once', async () => {
      vi.useFakeTimers();
      const f = fixture(); await f.session.start();
      for (const delay of [1000, 3000, 10000]) { closeWith(f, DisconnectReason.connectionClosed); await expectRetryAfter(f, delay); }
      // Opens for five seconds and closes: the next wait continues the sequence (60 s), it does not restart at 1 s.
      f.ev.emit('connection.update', { connection: 'open' }); await vi.advanceTimersByTimeAsync(5_000);
      closeWith(f, DisconnectReason.connectionClosed); await expectRetryAfter(f, 60_000);
      // Opens and stays open for a minute: a later close starts the quick attempts again.
      f.ev.emit('connection.update', { connection: 'open' }); await vi.advanceTimersByTimeAsync(60_000);
      expect(f.session.status().connection).toBe('connected');
      closeWith(f, DisconnectReason.connectionClosed); await expectRetryAfter(f, 1000);
      await f.session.stop();
    });

    it('retries every recoverable status with the same waits, and leaves a close with no status stopped', async () => {
      vi.useFakeTimers();
      const recoverable = [DisconnectReason.restartRequired, DisconnectReason.connectionClosed, DisconnectReason.connectionLost,
        DisconnectReason.timedOut, DisconnectReason.unavailableService];
      for (const code of recoverable) {
        const f = fixture(); await f.session.start();
        closeWith(f, code); await expectRetryAfter(f, 1000);
        await f.session.stop();
      }
      const unknown = fixture(); await unknown.session.start(); closeWith(unknown);
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      expect(unknown.session.status()).toMatchObject({ connection: 'disconnected', error: 'BAILEYS_CONNECTION_CLOSED', reconnects: 0 });
      expect(unknown.create).toHaveBeenCalledTimes(1); await unknown.session.stop();
    });

    it('does not retry when the account was opened elsewhere, the session was revoked or the version is refused', async () => {
      vi.useFakeTimers();
      const expectations: [number, string][] = [[DisconnectReason.connectionReplaced, 'BAILEYS_CONNECTION_REPLACED'],
        [405, 'BAILEYS_CLIENT_VERSION_REJECTED'], [DisconnectReason.forbidden, 'BAILEYS_CONNECTION_CLOSED'],
        [DisconnectReason.badSession, 'BAILEYS_CONNECTION_CLOSED'], [DisconnectReason.multideviceMismatch, 'BAILEYS_CONNECTION_CLOSED']];
      for (const [code, error] of expectations) {
        const f = fixture(); await f.session.start(); closeWith(f, code);
        await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
        expect(f.session.status()).toMatchObject({ connection: 'disconnected', error, reconnects: 0 });
        expect(f.create).toHaveBeenCalledTimes(1); await f.session.stop();
      }
      const revoked = fixture(); await revoked.session.start(); closeWith(revoked, DisconnectReason.loggedOut);
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      expect(revoked.session.status()).toMatchObject({ connection: 'logged_out', error: 'BAILEYS_SESSION_REVOKED' });
      expect(revoked.create).toHaveBeenCalledTimes(1); await revoked.session.stop();
    });

    it('cancels the waiting retry when the session is stopped, as the daily window closing does', async () => {
      vi.useFakeTimers();
      const f = fixture(); await f.session.start();
      for (const delay of [1000, 3000, 10000]) { closeWith(f, DisconnectReason.connectionClosed); await expectRetryAfter(f, delay); }
      closeWith(f, DisconnectReason.connectionClosed);
      await f.session.stop();
      await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000);
      expect(f.create).toHaveBeenCalledTimes(4); expect(f.session.status().connection).toBe('stopped');
    });
  });

  it('serializes credential persistence and stops explicitly on a failed write', async () => {
    const save = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Synthetic disk failure'));
    const f = fixture(save); await f.session.start();
    f.ev.emit('creds.update', {}); f.ev.emit('creds.update', {});
    await vi.waitFor(() => expect(f.session.status().error).toBe('BAILEYS_AUTH_SAVE_FAILED'));
    expect(f.socket.end).toHaveBeenCalled(); expect(f.session.status().canSendTest).toBe(false);
    await f.session.stop();
  });
});

describe('Baileys local panel boundaries', () => {
  it('blocks a stale page after process replacement without attempting a send', async () => {
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { connection: 'open' });
    const first = buildBaileysTestPanel(f.session, 3113), second = buildBaileysTestPanel(f.session, 3113);
    let serving = first;
    try {
      const browser = await panelBrowser(first, () => serving);
      await vi.waitFor(() => expect(browser.elements.send.disabled).toBe(false));
      serving = second;
      await browser.click();
      expect(browser.elements.error.textContent).toContain('Panel restarted. Reload this page');
      expect(browser.elements.send.disabled).toBe(true);
      expect(browser.elements.qr.hidden).toBe(true);
      expect(f.socket.sendMessage).not.toHaveBeenCalled();
      expect(browser.requests).not.toContain('/test');
    } finally { await first.close(); await second.close(); await f.session.stop(); }
  });

  it('preserves an uncertain-send error across status refreshes and prevents repeated clicks', async () => {
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { connection: 'open' });
    f.socket.sendMessage.mockRejectedValueOnce(new Error('Synthetic acknowledgement loss'));
    const app = buildBaileysTestPanel(f.session, 3113);
    try {
      const browser = await panelBrowser(app, () => app);
      await vi.waitFor(() => expect(browser.elements.send.disabled).toBe(false));
      await Promise.all([browser.click(), browser.click()]);
      await browser.refresh();
      expect(browser.elements.error.textContent).toBe('BAILEYS_DELIVERY_UNKNOWN');
      expect(browser.elements.send.disabled).toBe(true);
      await browser.click();
      expect(f.socket.sendMessage).toHaveBeenCalledTimes(1);
      expect(browser.requests.filter(url => url === '/test')).toHaveLength(1);
    } finally { await app.close(); await f.session.stop(); }
  });

  it('requires local host/origin and an action token, never exposes application routes', async () => {
    const f = fixture(); await f.session.start(); f.ev.emit('connection.update', { qr: 'synthetic-qr' });
    const app = buildBaileysTestPanel(f.session, 3113); const host = '127.0.0.1:3113';
    try {
      expect((await app.inject({ url: '/', headers: { host: 'attacker.example:3113' } })).statusCode).toBe(403);
      expect((await app.inject({ url: '/qr', headers: { host, 'sec-fetch-site': 'cross-site' } })).statusCode).toBe(403);
      expect((await app.inject({ url: '/', headers: { host, 'sec-fetch-site': 'cross-site',
        'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' } })).statusCode).toBe(200);
      const page = await app.inject({ url: '/', headers: { host } }); expect(page.statusCode).toBe(200);
      expect(page.headers['cache-control']).toBe('no-store'); expect(page.body).not.toContain('synthetic-qr');
      expect((await app.inject({ url: '/qr', headers: { host } })).headers['content-type']).toBe('image/png');
      expect((await app.inject({ method: 'POST', url: '/test', headers: { host, origin: 'http://127.0.0.1:3113' } })).statusCode).toBe(403);
      for (const url of ['/calls', '/mcp', '/whatsapp/webhook']) expect((await app.inject({ url, headers: { host } })).statusCode).toBe(404);
      const token = /'x-askhuman-local-token':'([^']+)'/.exec(page.body)![1]!;
      f.ev.emit('connection.update', { connection: 'open' });
      expect((await app.inject({ method: 'POST', url: '/test', headers: { host, origin: 'http://127.0.0.1:3113', 'x-askhuman-local-token': token } })).statusCode).toBe(200);
      expect((await app.inject({ method: 'POST', url: '/test', headers: { host, origin: 'http://127.0.0.1:3113', 'x-askhuman-local-token': token } })).statusCode).toBe(409);
    } finally { await app.close(); await f.session.stop(); }
  });

  it('keeps auth outside the project, including through junctions, without requiring Meta configuration', async () => {
    const root = await mkdtemp(join(tmpdir(), 'askhuman-baileys-'));
    try {
      const project = join(root, 'project'); await mkdir(project);
      expect(baileysTestConfig({}, project).port).toBe(3113);
      expect(() => baileysTestConfig({ WHATSAPP_BAILEYS_AUTH_DIR: join(project, 'auth') }, project)).toThrow('outside');
      expect(() => baileysTestConfig({ WHATSAPP_BAILEYS_AUTH_DIR: 'relative' }, project)).toThrow('absolute');
      expect(() => baileysTestConfig({ WHATSAPP_BAILEYS_PORT: '80' }, project)).toThrow('WHATSAPP_BAILEYS_PORT');
      const link = join(root, 'external-link'); await symlink(project, link, 'junction');
      await expect(checkAuthDirectory(join(link, 'auth'), project)).rejects.toThrow('outside');
      await expect(checkAuthDirectory(join(root, 'private', 'auth'), project)).resolves.toBe(join(root, 'private', 'auth'));
    } finally { await rm(root, { recursive: true, force: true }); }
  });
});

/** Executes the actual served panel script against its HTTP routes with a minimal DOM. */
async function panelBrowser(pageApp: ReturnType<typeof buildBaileysTestPanel>, serving: () => ReturnType<typeof buildBaileysTestPanel>) {
  const html = (await pageApp.inject({ url: '/', headers: { host: '127.0.0.1:3113' } })).body;
  const script = /<script nonce="[^"]+">([\s\S]*?)<\/script>/.exec(html)![1]!;
  let click = async () => {}; let refresh = () => {};
  const element = () => ({
    disabled: true, hidden: true, textContent: '', src: '', removeAttribute: vi.fn(),
    addEventListener: (_event: string, callback: () => Promise<void>) => { click = callback; },
  });
  const elements = { send: element(), qr: element(), connection: element(), result: element(), error: element() };
  const requests: string[] = [];
  runInNewContext(script, {
    document: { getElementById: (id: keyof typeof elements) => elements[id] },
    setInterval: (callback: () => void) => { refresh = callback; },
    fetch: async (url: string, init?: { method?: 'POST'; headers?: Record<string, string> }) => {
      requests.push(url);
      const response = await serving().inject({ url, method: init?.method ?? 'GET',
        headers: { host: '127.0.0.1:3113', origin: 'http://127.0.0.1:3113', ...init?.headers } });
      return { ok: response.statusCode < 400, json: () => Promise.resolve(response.json()) };
    },
  });
  return { elements, requests, click: () => click(), refresh: async () => { refresh(); await new Promise(resolve => setImmediate(resolve)); } };
}
