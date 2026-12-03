import type { SocketConfig, WAVersion } from '@whiskeysockets/baileys';

/**
 * WhatsApp Web client version announced in the handshake. The version bundled with Baileys 7.0.0-rc14
 * was rejected by WhatsApp with status 405 from 2026-12-01, so the worker never connected. The pinned
 * value was accepted by a real unauthenticated handshake on 2026-12-03 (`npm run whatsapp:baileys --
 * --check-handshake`). WhatsApp retires old versions: rerun that check before each release and after any
 * `BAILEYS_CLIENT_VERSION_REJECTED`, then update this constant after confirming the new value.
 */
export const WHATSAPP_WEB_VERSION: WAVersion = [2, 3000, 1056491763];

/** Shared M0/M2 boundaries, checked against installed Baileys 7.0.0-rc14. */
export const baileysSocketOptions = {
  version: WHATSAPP_WEB_VERSION,
  syncFullHistory: false,
  shouldSyncHistoryMessage: () => false,
  fireInitQueries: false,
  markOnlineOnConnect: false,
  emitOwnEvents: false,
  // The library otherwise caches outgoing bodies and replays them on retry receipts.
  enableRecentMessageCache: false,
  enableAutoSessionRecreation: false,
  maxMsgRetryCount: 0,
  getMessage: () => Promise.resolve(undefined),
  shouldIgnoreJid: (jid: string) => !/^\d+(?::\d+)?@(s\.whatsapp\.net|lid)$/.test(jid),
} satisfies Partial<SocketConfig>;
