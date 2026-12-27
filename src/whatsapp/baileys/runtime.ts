import { open, readFile, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';
import makeWASocket, { Browsers, useMultiFileAuthState } from '@whiskeysockets/baileys';
import pino from 'pino';
import { ChannelOutbox } from '../../channels/outbox.js';
import { withTransaction, type DatabasePool, type DatabaseClient } from '../../db/pool.js';
import type { PrivacyService } from '../../interactions/privacy.js';
import type { BaileysConfig } from '../config.js';
import { WhatsAppInbox, type WhatsAppInboxExtension } from '../inbox.js';
import { WhatsAppWorker, slowTickDiagnostic } from '../worker.js';
import { checkAuthDirectory, hasBaileysPairedCredentials } from './auth.js';
import { protectBaileysConsole } from './diagnostics.js';
import { normalizeBaileysMessages, normalizeBaileysStatuses } from './events.js';
import { bindBaileysAccount, individualJid, validateAccount, type BaileysAccount } from './identity.js';
import { BaileysSession } from './session.js';
import { BaileysTransport } from './transport.js';
import { baileysSocketOptions } from './socket-options.js';
import { WhatsAppControlNotices } from '../control-notices.js';
import { WhatsAppInvitationService } from '../invitations.js';
import type { PaymentService } from '../../payments/service.js';
import { WhatsAppConsultationService } from '../consultations.js';
import { WhatsAppParticipationService } from '../participation.js';
import { BaileysLinkInbox } from './link-inbox.js';

type SocketFactory = ConstructorParameters<typeof BaileysSession>[0];
type Authorize = ConstructorParameters<typeof ChannelOutbox>[3];
export interface BaileysOperatingPolicy {
  open(): boolean;
  authorize: (sourceKey: string, terms?: Parameters<Authorize>[2]) => void;
}
const workflowUnavailable: Authorize = () => Promise.reject(new Error('BAILEYS_DOMAIN_WORKFLOW_NOT_ENABLED'));

/** Internal composition. HTTP/MCP cannot supply an account, socket or domain authorization. */
export class BaileysRuntime {
  readonly session: BaileysSession;
  readonly inbox: WhatsAppInbox;
  readonly outbox: ChannelOutbox;
  readonly invitations: WhatsAppInvitationService | undefined;
  readonly consultations: WhatsAppConsultationService | undefined;
  private readonly worker: WhatsAppWorker;
  private previousState = '';
  private stopping: Promise<void> | undefined;

  constructor(pool: DatabasePool, binding: BaileysAccount, createSocket: SocketFactory, privacy: PrivacyService,
    private readonly emit: (code: string) => void, authorize: Authorize = workflowUnavailable, extension?: WhatsAppInboxExtension, product = false, payments?: PaymentService,
    private readonly operating?: BaileysOperatingPolicy, private readonly linkInbox?: BaileysLinkInbox) {
    validateAccount(binding);
    this.invitations = product ? new WhatsAppInvitationService(pool, privacy, () => ({ outbox: this.outbox, account: binding }),!!payments) : undefined;
    this.consultations = this.invitations ? new WhatsAppConsultationService(pool,binding,this.invitations,()=>this.outbox,privacy,payments) : undefined;
    if (this.invitations) extension = new WhatsAppParticipationService(pool, binding, this.invitations,this.consultations,!!payments);
    this.inbox = new WhatsAppInbox(pool, binding.namespace, binding, extension);
    this.session = new BaileysSession(createSocket,
      self => withTransaction(pool, client => bindBaileysAccount(client, binding, self)), {
        messages: async (self, event, authenticatedSelfLid) => {
          const events = normalizeBaileysMessages(binding, self, event, authenticatedSelfLid, !!this.linkInbox);
          const remaining = this.linkInbox ? await this.linkInbox.stage(events).catch(() => {
            emit('BAILEYS_LINK_STAGE_FAILED'); throw new Error('BAILEYS_LINK_STAGE_FAILED');
          }) : events;
          if (remaining.length < events.length) emit('BAILEYS_LINK_STAGING_COMPLETED');
          if (!remaining.length || (operating && !operating.open())) return;
          try {
            await this.inbox.persist(remaining);
            emit('BAILEYS_INBOX_PERSISTED');
          }
          catch { emit('BAILEYS_INBOX_PERSIST_FAILED'); throw new Error('BAILEYS_INBOX_PERSIST_FAILED'); }
        },
        statuses: async (self, event) => {
          try { await this.inbox.persist(normalizeBaileysStatuses(binding, self, event)); emit('BAILEYS_STATUS_PERSISTED'); }
          catch { emit('BAILEYS_STATUS_PERSIST_FAILED'); throw new Error('BAILEYS_STATUS_PERSIST_FAILED'); }
        },
      }, !!this.linkInbox, () => this.worker.wake());
    const transport = new BaileysTransport(binding, this.session);
    const domainAuthorize: Authorize = this.invitations
      ? (client, key, terms) => key.startsWith('whatsapp-invitation:') ? this.invitations!.authorize(client, key, terms)
        : this.consultations!.authorize(client,key,terms) : authorize;
    this.outbox = new ChannelOutbox(pool, transport, privacy, (client, key, terms) => {
      operating?.authorize(key, terms);
      return domainAuthorize(client, key, terms);
    }, binding, this.consultations ? (client,key)=>this.consultations!.claimed(client,key):undefined,
      this.consultations ? (client,key)=>this.consultations!.lockOutput(client,key):undefined);
    const controls = product ? new WhatsAppControlNotices(pool, binding, transport) : undefined;
    this.worker = new WhatsAppWorker(this.inbox, code => emit(code ?? 'BAILEYS_WORKER_FAILED'), {
      outbox: this.outbox,
      ...(controls ? {
        beforeProcessing: async () => {
          operating?.authorize('');
          if (this.session.status().connection === 'connected')
            await this.linkInbox?.drain(entry => this.inbox.persistStagedLink(entry));
          await this.invitations!.sweep();
        },
        afterProcessing:async()=>{await this.consultations!.tick();},
        beforeDispatch: async () => { operating?.authorize(''); await this.consultations!.flushNotices(); await controls.dispatchNext(); },
      } : {}),
      connected: () => {
        const state = this.session.status();
        const next = `${state.connection}:${state.error ?? ''}`;
        if (next !== this.previousState) {
          this.previousState = next;
          emit(state.error ?? `BAILEYS_${state.connection.toUpperCase()}`);
        }
        return state.connection === 'connected';
      },
    }, { onSlowTick: report => emit(slowTickDiagnostic(report)) });
  }
  async start(): Promise<void> {
    await this.session.start();
    this.worker.start();
    this.emit('BAILEYS_RUNTIME_STARTED');
  }
  stop(): Promise<void> {
    return this.stopping ??= (async () => {
      // Stop claims first, drain the bounded send, then close ingress and flush durable writes/credentials.
      await this.worker.stop();
      await this.session.stop();
      this.emit('BAILEYS_RUNTIME_STOPPED');
    })();
  }
  healthy(): boolean {
    return (!this.operating || this.operating.open()) && this.session.status().connection === 'connected' && this.worker.healthy();
  }
  async loseLease(): Promise<void> {
    // Stop new claims immediately, then drain work already committed before closing the socket.
    const draining = this.worker.stop();
    await this.session.failPersistence('BAILEYS_DATABASE_LEASE_LOST');
    await draining;
  }
}

/** Uses an already paired M0 session; main runtime never displays QR or sends diagnostic messages. */
export async function startBaileysRuntime(pool: DatabasePool, config: BaileysConfig, privacy: PrivacyService,
  emit: (code: string) => void, verification?: { authorize: Authorize; inbox: WhatsAppInboxExtension }, product = false, payments?: PaymentService, expectedAccount?: BaileysAccount,
  operating?: BaileysOperatingPolicy) {
  if (product && config.paidEnabled && !payments) throw new Error('BAILEYS_PAID_CONFIGURATION_REQUIRED');
  const authDir = await checkAuthDirectory(config.authDir, process.cwd());
  if (verification && !(await pool.query<{ name: string }>('SELECT current_database() AS name')).rows[0]?.name.endsWith('_test'))
    throw new Error('BAILEYS_VERIFICATION_DATABASE_REQUIRED');
  const lockPath = resolve(authDir, 'askhuman-session.lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); }
  catch { throw new Error('BAILEYS_SESSION_LOCK_UNAVAILABLE'); }
  let runtime: BaileysRuntime | undefined;
  let activeSocket: ReturnType<typeof makeWASocket> | undefined;
  let lease: DatabaseClient | undefined;
  let restoreConsole: (() => void) | undefined;
  let closed = false;
  let leaseHeld = false;
  let leaseLost = false;
  const onLeaseError = () => {
    leaseLost = true;
    emit('BAILEYS_DATABASE_LEASE_LOST');
    void runtime?.loseLease().catch(() => emit('BAILEYS_LEASE_SHUTDOWN_FAILED'));
  };
  const stop = async () => {
    if (closed) return;
    closed = true;
    try { await runtime?.stop(); }
    finally {
      try {
        if (lease) {
          try { if (leaseHeld && !leaseLost) await lease.query('SELECT pg_advisory_unlock(hashtextextended($1,0))', [namespace]); }
          finally { lease.off('error', onLeaseError); lease.release(leaseLost); }
        }
      } finally {
        try { await lock.close(); await unlink(lockPath); }
        finally { restoreConsole?.(); }
      }
    }
  };
  let namespace = '';
  try {
    await lock.writeFile(String(process.pid)); await lock.sync();
    const binding = JSON.parse(await readFile(resolve(authDir, 'askhuman-account.json'), 'utf8')) as BaileysAccount;
    validateAccount(binding); namespace = binding.namespace;
    if (expectedAccount && (binding.namespace !== expectedAccount.namespace || binding.accountJid !== expectedAccount.accountJid))
      throw new Error('BAILEYS_ACCOUNT_CHANGED');
    // Cross-process ownership also holds if somebody copies the private session directory.
    lease = await pool.connect();
    const acquired = await lease.query<{ acquired: boolean }>('SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS acquired', [namespace]);
    if (!acquired.rows[0]?.acquired) throw new Error('BAILEYS_ACCOUNT_RUNTIME_LOCKED');
    leaseHeld = true;
    lease.on('error', onLeaseError);
    await pool.query('SELECT reply_author_jid,reply_outbox_id FROM channel_inbox_events LIMIT 0');
    await pool.query('SELECT observed_at FROM channel_delivery_evidence LIMIT 0');
    if (product) {
      await pool.query('SELECT prompt_id FROM whatsapp_workflow_sessions LIMIT 0');
      await pool.query('SELECT source_key,feedback_retry_at FROM whatsapp_consultation_outputs LIMIT 0');
      await pool.query('SELECT call_id FROM whatsapp_feedback_offers LIMIT 0');
    }
    const diagnostic = (level: string) => emit(`BAILEYS_LIBRARY_${/^[a-z0-9]+$/i.test(level) ? level.toUpperCase() : 'DIAGNOSTIC'}`);
    restoreConsole = protectBaileysConsole(console, diagnostic);
    const { state, saveCreds } = await useMultiFileAuthState(authDir);
    if (!hasBaileysPairedCredentials(state.creds)) throw new Error('BAILEYS_PAIRING_REQUIRED');
    if (individualJid(state.creds.me!.id) !== binding.accountJid) throw new Error('BAILEYS_ACCOUNT_CHANGED');
    const linkInbox = product && operating ? new BaileysLinkInbox(authDir, namespace) : undefined;
    await linkInbox?.initialize();
    const writeKeys = state.keys.set.bind(state.keys);
    state.keys.set = async data => {
      try { await writeKeys(data); }
      catch { await runtime?.session.failPersistence(); throw new Error('BAILEYS_AUTH_SAVE_FAILED'); }
    };
    runtime = new BaileysRuntime(pool, binding, () => {
      if (leaseLost) throw new Error('BAILEYS_DATABASE_LEASE_LOST');
      activeSocket = makeWASocket({ auth: state,
      logger: pino({ level: 'warn', hooks: { logMethod(_args, _method, level) { diagnostic(String(level)); } } }),
      browser: Browsers.ubuntu('AskHuman development'),
      ...baileysSocketOptions,
      });
      return Promise.resolve({ saveCreds, socket: activeSocket });
    }, privacy, emit, verification?.authorize, verification?.inbox, product,config.paidEnabled ? payments:undefined, operating, linkInbox);
    await runtime.start();
    return { stop, healthy: () => runtime!.healthy(), session: runtime.session, outbox: runtime.outbox, account: binding, ...(runtime.consultations ? {consultations:runtime.consultations}:{}),
      // Internal operator verification only; never exposed through HTTP/MCP.
      disconnect: async () => {
        if (!activeSocket?.ws.isOpen) throw new Error('BAILEYS_RECONNECT_CHECK_NOT_READY');
        await activeSocket.ws.close();
      },
    };
  } catch (error) {
    await stop();
    const code = error instanceof Error && /^BAILEYS_[A-Z_]+$/.test(error.message) ? error.message : 'BAILEYS_RUNTIME_START_FAILED';
    // eslint-disable-next-line preserve-caught-error -- Session/database causes can expose credentials or private account identifiers.
    throw new Error(code);
  }
}
