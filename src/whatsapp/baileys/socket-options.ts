import type { SocketConfig } from '@whiskeysockets/baileys';

/** Shared M0/M2 boundaries, checked against installed Baileys 7.0.0-rc14. */
export const baileysSocketOptions = {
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
