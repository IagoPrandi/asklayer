import { DisconnectReason, generateMessageIDV2, jidNormalizedUser, proto, type BaileysEventMap, type WASocket } from '@whiskeysockets/baileys';
import { individualJid } from './identity.js';

type Socket = Pick<WASocket, 'ev' | 'user' | 'sendMessage' | 'end'>;
export interface BaileysIngress {
  messages(selfJid: string, event: BaileysEventMap['messages.upsert'], authenticatedSelfLid?: string): Promise<void>;
  statuses(selfJid: string, event: BaileysEventMap['messages.update']): Promise<void>;
}
export const BAILEYS_TEST_TEXT = 'AskHuman WhatsApp connection test.';
/** Handshake status WhatsApp returns when it no longer accepts the announced client version (not in DisconnectReason). */
const CLIENT_VERSION_REJECTED = 405;
/** The account was opened on another device or process: a retry here would only take the connection back and forth. */
const CONNECTION_REPLACED: number = DisconnectReason.connectionReplaced;
/** Waits before each reconnection after a recoverable close: three quick ones, then 1, 5 and 15 minutes, then every 15 minutes. */
const RECONNECT_DELAYS_MS = [1_000, 3_000, 10_000, 60_000, 300_000, 900_000];
const QUICK_RECONNECT_MAX_MS = 10_000;
/** A connection counts as recovered, and the quick attempts return, only after it stays open this long. */
const STABLE_CONNECTION_MS = 60_000;
export type BaileysTestState = 'not_sent' | 'sending' | 'accepted' | 'delivered' | 'read' | 'failed' | 'delivery_unknown';

/** Shared session lifecycle. Domain ingress is injected only by the durable M2 runtime. */
export class BaileysSession {
  private socket: Socket | undefined;
  private stopped = false;
  private reconnects = 0;
  /** Failed attempts since the last stable connection; it picks the next wait. `reconnects` keeps the total for the status. */
  private reconnectStreak = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stableTimer: ReturnType<typeof setTimeout> | undefined;
  private credentialWrites = Promise.resolve();
  private qr: string | undefined;
  private testId: string | undefined;
  private testDestination: string | undefined;
  private sending = false;
  private testAttempted = false;
  private state = 'idle';
  private error: string | undefined;
  private testState: BaileysTestState = 'not_sent';
  private incomingCount = 0;
  private libraryDiagnostics = 0;
  private accountJid: string | undefined;
  private accountChecks = Promise.resolve();
  private eventWrites = Promise.resolve();
  private activeSends = new Set<Promise<unknown>>();
  private verifiedSockets = new WeakSet<Socket>();
  private verifiedSelfLids = new WeakMap<Socket, string>();
  private pendingEvents = 0;

  constructor(private readonly createSocket: () => Promise<{ socket: Socket; saveCreds: () => Promise<void> }>,
    private readonly verifyAccount?: (selfJid: string) => Promise<unknown>, private readonly ingress?: BaileysIngress,
    private readonly recoverLinks = false, private readonly onActivity?: () => void) {}

  status() {
    return { connection: this.state, error: this.error ?? null, qrAvailable: Boolean(this.qr),
      test: this.testState, incomingCount: this.incomingCount, reconnects: this.reconnects,
      canSendTest: this.state === 'connected' && !this.testAttempted, libraryDiagnostics: this.libraryDiagnostics };
  }
  noteLibraryDiagnostic() { this.libraryDiagnostics++; }
  pairingQr() { return this.qr; }

  async start(): Promise<void> {
    if (this.stopped || this.socket) throw new Error('BAILEYS_SESSION_ALREADY_STARTED');
    await this.connect();
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    this.state = 'connecting';
    // The previous close was already reported; a retry must report its own outcome rather than repeat that code.
    this.error = undefined;
    try {
      const { socket, saveCreds } = await this.createSocket();
      if (this.stopped) { await socket.end(undefined); return; }
      this.socket = socket;
      socket.ev.on('creds.update', () => {
        if (this.stopped || this.socket !== socket) return;
        this.credentialWrites = this.credentialWrites.then(saveCreds).catch(async () => {
          await this.failPersistence('BAILEYS_AUTH_SAVE_FAILED');
        });
      });
      socket.ev.on('connection.update', update => {
        if (this.stopped || this.socket !== socket) return;
        if (update.qr) { this.qr = update.qr; this.state = 'pairing'; }
        if (update.connection === 'open') {
          this.qr = undefined;
          this.onActivity?.();
          // A connection that closes again within seconds must not restart the quick attempts and hammer WhatsApp.
          clearTimeout(this.stableTimer);
          this.stableTimer = setTimeout(() => { this.reconnectStreak = 0; }, STABLE_CONNECTION_MS);
          if (this.verifyAccount) {
            this.state = 'verifying_account';
            this.accountChecks = this.accountChecks.then(async () => {
              if (this.stopped || this.socket !== socket) return;
              const self = individualJid(socket.user?.id ?? '');
              const selfLid = socket.user?.lid ? individualJid(socket.user.lid) : undefined;
              if (selfLid && !selfLid.endsWith('@lid')) throw new Error('BAILEYS_ACCOUNT_LID_INVALID');
              await this.verifyAccount!(self);
              if (this.stopped || this.socket !== socket) return;
              this.accountJid = self; this.verifiedSockets.add(socket);
              if (selfLid) this.verifiedSelfLids.set(socket, selfLid);
              this.state = 'connected'; this.error = undefined;
              this.onActivity?.();
            }).catch(async () => {
              await this.failPersistence('BAILEYS_ACCOUNT_VERIFICATION_FAILED');
            });
          } else { this.state = 'connected'; this.error = undefined; }
        }
        if (update.connection === 'close') {
          this.qr = undefined;
          this.socket = undefined;
          const failure = update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined;
          const code = failure?.output?.statusCode;
          if (code === DisconnectReason.loggedOut) {
            this.state = 'logged_out'; this.error = 'BAILEYS_SESSION_REVOKED'; return;
          }
          clearTimeout(this.stableTimer);
          // Only a close that names a status that can end by itself is retried. Anything else, including a close with no status,
          // stays stopped and says why: 440 means the account was opened elsewhere (retrying would fight that device) and
          // 405 needs a newer client version (a retry cannot fix it).
          const retryable = [DisconnectReason.restartRequired, DisconnectReason.connectionClosed,
            DisconnectReason.connectionLost, DisconnectReason.timedOut, DisconnectReason.unavailableService];
          if (code !== undefined && retryable.includes(code)) {
            const delay = RECONNECT_DELAYS_MS[Math.min(this.reconnectStreak++, RECONNECT_DELAYS_MS.length - 1)]!;
            this.reconnects++;
            // The quick attempts keep the state `reconnecting`; once they are spent the session reports the close and waits.
            if (delay <= QUICK_RECONNECT_MAX_MS) this.state = 'reconnecting';
            else { this.state = 'disconnected'; this.error = 'BAILEYS_CONNECTION_CLOSED'; }
            this.timer = setTimeout(() => {
              void this.credentialWrites.then(() => this.connect()).catch(() => {
                this.state = 'error'; this.error = 'BAILEYS_RECONNECT_FAILED';
              });
            }, delay);
          } else {
            this.state = 'disconnected';
            this.error = code === CLIENT_VERSION_REJECTED ? 'BAILEYS_CLIENT_VERSION_REJECTED'
              : code === CONNECTION_REPLACED ? 'BAILEYS_CONNECTION_REPLACED' : 'BAILEYS_CONNECTION_CLOSED';
          }
        }
      });
      socket.ev.on('messages.upsert', event => {
        if (this.stopped || this.socket !== socket || event.requestId ||
            (event.type !== 'notify' && !(this.recoverLinks && event.type === 'append'))) return;
        this.onActivity?.();
        if (this.ingress) this.queueEvent(socket, self => this.ingress!.messages(self, event, this.verifiedSelfLids.get(socket)));
        // Count only; do not import chats, contacts or message bodies into the product.
        this.incomingCount += event.messages.filter(message => !message.key.fromMe &&
          /^\d+@(s\.whatsapp\.net|lid)$/.test(message.key.remoteJid ?? '')).length;
      });
      socket.ev.on('messages.update', updates => {
        if (this.stopped || this.socket !== socket) return;
        this.onActivity?.();
        if (this.ingress) this.queueEvent(socket, self => this.ingress!.statuses(self, updates));
        this.observeTestStatus(updates);
      });
    } catch {
      this.state = 'error'; this.error = 'BAILEYS_CONNECTION_FAILED';
      throw new Error(this.error);
    }
  }

  private queueEvent(socket: Socket, persist: (self: string) => Promise<void>) {
    // Capture provenance before any asynchronous work; a replaced socket cannot supply a new author.
    const self = socket.user?.id;
    if (!self || !['connected', 'verifying_account'].includes(this.state)) return;
    if (this.pendingEvents >= 64) {
      void this.failPersistence('BAILEYS_INBOX_BACKPRESSURE');
      return;
    }
    this.pendingEvents++;
    const verification = this.accountChecks;
    this.eventWrites = this.eventWrites.then(async () => {
      await verification;
      if (!this.verifiedSockets.has(socket)) throw new Error('BAILEYS_INGRESS_NOT_READY');
      if (!this.accountJid || individualJid(self) !== this.accountJid) throw new Error('BAILEYS_ACCOUNT_CHANGED');
      await persist(self);
    }).catch(async (error: unknown) => {
      const code = error instanceof Error && ['BAILEYS_LINK_STAGE_FAILED', 'BAILEYS_ACCOUNT_CHANGED', 'BAILEYS_INGRESS_NOT_READY'].includes(error.message)
        ? error.message : 'BAILEYS_INBOX_PERSIST_FAILED';
      await this.failPersistence(code);
    }).finally(() => { this.pendingEvents--; this.onActivity?.(); });
  }

  /** A failed durable boundary closes the socket; no domain work or blind replay is fabricated. */
  async failPersistence(code = 'BAILEYS_AUTH_SAVE_FAILED'): Promise<void> {
    if (this.stopped) return;
    this.error = code; this.state = 'error'; this.stopped = true; this.qr = undefined;
    clearTimeout(this.timer); clearTimeout(this.stableTimer);
    await this.socket?.end(undefined).catch(() => { this.error = 'BAILEYS_PERSIST_AND_CLOSE_FAILED'; });
  }

  async flushIngress(): Promise<void> { await this.eventWrites; }

  /** Transport boundary only; the durable outbox supplies its already persisted message ID. */
  async sendText(destination: string, content: string, messageId: string): Promise<string> {
    const socket = this.socket;
    if (this.stopped || this.state !== 'connected' || !socket?.user?.id) throw new Error('BAILEYS_NOT_CONNECTED');
    if (individualJid(socket.user.id) !== this.accountJid) throw new Error('BAILEYS_ACCOUNT_CHANGED');
    const send = socket.sendMessage(destination, { text: content, linkPreview: null }, { messageId });
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const bounded = Promise.race([send, new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => reject(new Error('BAILEYS_SEND_TIMEOUT')), 10000);
    })]).finally(() => clearTimeout(timeout));
    this.activeSends.add(bounded);
    try {
      const message = await bounded;
      if (message?.key.id !== messageId || !message.key.fromMe || individualJid(message.key.remoteJid ?? '') !== destination)
        throw new Error('BAILEYS_ACK_MISSING');
      return messageId;
    } finally { this.activeSends.delete(bounded); }
  }

  private observeTestStatus(updates: BaileysEventMap['messages.update']) {
    for (const { key, update } of updates) {
      if (!this.testId || key.id !== this.testId || !key.fromMe ||
          jidNormalizedUser(key.remoteJid ?? '') !== this.testDestination) continue;
      if (update.status === proto.WebMessageInfo.Status.READ || update.status === proto.WebMessageInfo.Status.PLAYED)
        this.testState = 'read';
      else if (update.status === proto.WebMessageInfo.Status.DELIVERY_ACK && this.testState !== 'read')
        this.testState = 'delivered';
      else if (update.status === proto.WebMessageInfo.Status.ERROR && !['read', 'delivered'].includes(this.testState))
        this.testState = 'failed';
    }
  }

  /** One manually requested fixed test to the linked account itself; never a consultation. */
  async sendSelfTest(): Promise<void> {
    if (this.state !== 'connected' || !this.socket?.user?.id) throw new Error('BAILEYS_NOT_CONNECTED');
    if (this.sending || this.testAttempted) throw new Error('BAILEYS_TEST_ALREADY_ATTEMPTED');
    const destination = jidNormalizedUser(this.socket.user.id);
    if (!/^\d+@(s\.whatsapp\.net|lid)$/.test(destination)) throw new Error('BAILEYS_ACCOUNT_ID_UNSUPPORTED');
    if (this.verifyAccount && destination !== this.accountJid) throw new Error('BAILEYS_ACCOUNT_CHANGED');
    this.sending = true; this.testAttempted = true; this.testState = 'sending';
    this.testId = generateMessageIDV2(this.socket.user.id);
    this.testDestination = destination;
    try {
      const message = await this.socket.sendMessage(destination, { text: BAILEYS_TEST_TEXT }, { messageId: this.testId });
      if (message?.key.id !== this.testId) throw new Error('BAILEYS_ACK_MISSING');
      if (this.testState === 'sending') this.testState = 'accepted';
    } catch {
      if (!['read', 'delivered', 'failed'].includes(this.testState)) this.testState = 'delivery_unknown';
      throw new Error('BAILEYS_DELIVERY_UNKNOWN');
    } finally { this.sending = false; }
  }

  async stop(): Promise<void> {
    this.stopped = true; this.qr = undefined;
    if (this.timer) clearTimeout(this.timer);
    clearTimeout(this.stableTimer);
    const socket = this.socket; this.socket = undefined;
    if (socket) await socket.end(undefined);
    await Promise.allSettled([...this.activeSends]);
    await this.eventWrites;
    await this.credentialWrites;
    await this.accountChecks;
    this.state = 'stopped';
  }
}

/** Compatibility name retained for the fixed M0 diagnostic panel. */
export { BaileysSession as BaileysTestSession };
