import { DisconnectReason, generateMessageIDV2, jidNormalizedUser, proto, type BaileysEventMap, type WASocket } from '@whiskeysockets/baileys';
import { individualJid } from './identity.js';

type Socket = Pick<WASocket, 'ev' | 'user' | 'sendMessage' | 'end'>;
export const BAILEYS_TEST_TEXT = 'AskHuman WhatsApp connection test.';
export type BaileysTestState = 'not_sent' | 'sending' | 'accepted' | 'delivered' | 'read' | 'failed' | 'delivery_unknown';

/** Local M0 diagnostics only. No consultation dispatcher, history store or automatic replies. */
export class BaileysTestSession {
  private socket: Socket | undefined;
  private stopped = false;
  private reconnects = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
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

  constructor(private readonly createSocket: () => Promise<{ socket: Socket; saveCreds: () => Promise<void> }>,
    private readonly verifyAccount?: (selfJid: string) => Promise<unknown>) {}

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
    try {
      const { socket, saveCreds } = await this.createSocket();
      if (this.stopped) { await socket.end(undefined); return; }
      this.socket = socket;
      socket.ev.on('creds.update', () => {
        if (this.stopped || this.socket !== socket) return;
        this.credentialWrites = this.credentialWrites.then(saveCreds).catch(async () => {
          this.error = 'BAILEYS_AUTH_SAVE_FAILED';
          this.state = 'error'; this.qr = undefined;
          this.stopped = true;
          if (this.timer) clearTimeout(this.timer);
          await socket.end(undefined).catch(() => { this.error = 'BAILEYS_AUTH_SAVE_AND_CLOSE_FAILED'; });
        });
      });
      socket.ev.on('connection.update', update => {
        if (this.stopped || this.socket !== socket) return;
        if (update.qr) { this.qr = update.qr; this.state = 'pairing'; }
        if (update.connection === 'open') {
          this.qr = undefined;
          if (this.verifyAccount) {
            this.state = 'verifying_account';
            this.accountChecks = this.accountChecks.then(async () => {
              if (this.stopped || this.socket !== socket) return;
              const self = individualJid(socket.user?.id ?? '');
              await this.verifyAccount!(self);
              if (this.stopped || this.socket !== socket) return;
              this.accountJid = self; this.state = 'connected'; this.error = undefined;
            }).catch(async () => {
              this.error = 'BAILEYS_ACCOUNT_VERIFICATION_FAILED'; this.state = 'error'; this.stopped = true;
              if (this.timer) clearTimeout(this.timer);
              await socket.end(undefined).catch(() => { this.error = 'BAILEYS_ACCOUNT_VERIFY_AND_CLOSE_FAILED'; });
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
          const retryable = [DisconnectReason.restartRequired, DisconnectReason.connectionClosed,
            DisconnectReason.connectionLost, DisconnectReason.timedOut, DisconnectReason.unavailableService];
          if (code !== undefined && retryable.includes(code) && this.reconnects < 3) {
            const delay = [1000, 3000, 10000][this.reconnects++]!;
            this.state = 'reconnecting';
            this.timer = setTimeout(() => {
              void this.credentialWrites.then(() => this.connect()).catch(() => {
                this.state = 'error'; this.error = 'BAILEYS_RECONNECT_FAILED';
              });
            }, delay);
          } else { this.state = 'disconnected'; this.error = 'BAILEYS_CONNECTION_CLOSED'; }
        }
      });
      socket.ev.on('messages.upsert', event => {
        if (this.stopped || this.socket !== socket || event.type !== 'notify') return;
        // Count only; do not import chats, contacts or message bodies into the product.
        this.incomingCount += event.messages.filter(message => !message.key.fromMe &&
          /^\d+@(s\.whatsapp\.net|lid)$/.test(message.key.remoteJid ?? '')).length;
      });
      socket.ev.on('messages.update', updates => {
        if (this.stopped || this.socket !== socket) return;
        this.observeTestStatus(updates);
      });
    } catch {
      this.state = 'error'; this.error = 'BAILEYS_CONNECTION_FAILED';
      throw new Error(this.error);
    }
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
    const socket = this.socket; this.socket = undefined;
    if (socket) await socket.end(undefined);
    await this.credentialWrites;
    await this.accountChecks;
    this.state = 'stopped';
  }
}
