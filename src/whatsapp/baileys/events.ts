import { proto, type BaileysEventMap, type WAMessageKey } from '@whiskeysockets/baileys';
import { digest } from '../../interactions/privacy.js';
import { MAX_EXPERT_MESSAGE_CHARACTERS } from '../../channels/expert-text-limits.js';
import { whatsappLinkHash, type WhatsAppEvent } from '../events.js';
import { baileysAddress, individualJid, type BaileysAccount } from './identity.js';

const opaque = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 256;
function time(value: unknown): Date | undefined {
  const seconds = typeof value === 'number' ? value : typeof value === 'object' && value !== null && 'toNumber' in value
    ? (value as { toNumber(): number }).toNumber() : NaN;
  return Number.isSafeInteger(seconds) && seconds > 0 && seconds <= 8640000000000 ? new Date(seconds * 1000) : undefined;
}
function chatKey(key: WAMessageKey, fromMe: boolean): string | undefined {
  if (key.fromMe !== fromMe || !opaque(key.id)) return;
  try {
    const chat = individualJid(key.remoteJid ?? '');
    if (key.participant && individualJid(key.participant) !== chat) return;
    return chat;
  } catch { return; }
}

/** Called only by a verified live socket; deliberately does not unwrap media/edits/history. */
export function normalizeBaileysMessages(binding: BaileysAccount, self: string, batch: BaileysEventMap['messages.upsert'], authenticatedSelfLid?: string, recoverLinks = false): WhatsAppEvent[] {
  baileysAddress(binding, self, binding.accountJid);
  const selfLid = authenticatedSelfLid ? individualJid(authenticatedSelfLid) : undefined;
  if (selfLid && !selfLid.endsWith('@lid')) throw new Error('BAILEYS_ACCOUNT_LID_INVALID');
  const offline = batch.type === 'append' && recoverLinks;
  if ((!offline && batch.type !== 'notify') || batch.requestId) return [];
  if (batch.messages.length > 1000) throw new Error('BAILEYS_BATCH_TOO_LARGE');
  const events: WhatsAppEvent[] = [];
  for (const message of batch.messages) {
    const chat = chatKey(message.key, false);
    if (!chat) continue;
    const key = `message:${digest(JSON.stringify([chat, message.key.id]))}`;
    const reject = (reason: string) => { if (!offline) events.push({ key, kind: 'unsupported', reason }); };
    // Only the refusals the specialist must hear about carry the sender (and never the content): the admission decides who is answered.
    const refuse = (reason: 'text_too_long' | 'unsupported_message', at: Date, length?: number) => {
      if (!offline) events.push({ key, kind: 'unsupported', reason, messageId: message.key.id!, userId: chat, timestamp: at, ...(length === undefined ? {} : { length }) });
    };
    const body = message.message;
    const timestamp = time(message.messageTimestamp);
    if (!timestamp) { reject('invalid_timestamp'); continue; }
    // Only plain text and extended plain text are supported. Quoted content is never copied.
    const fields = Object.keys(body ?? {}).filter(k => body?.[k as keyof typeof body] != null && k !== 'messageContextInfo');
    if (fields.length !== 1 || !['conversation', 'extendedTextMessage'].includes(fields[0]!)) {
      refuse('unsupported_message', timestamp); continue;
    }
    const content = body?.conversation ?? body?.extendedTextMessage?.text;
    if (typeof content !== 'string' || !content.trim()) { reject('unsupported_text'); continue; }
    if (content.length > MAX_EXPERT_MESSAGE_CHARACTERS) { refuse('text_too_long', timestamp, content.length); continue; }
    const context = body?.extendedTextMessage?.contextInfo;
    let reply: Pick<WhatsAppEvent, 'replyTo' | 'replyAuthorJid' | 'replyChatJid'> = {};
    if (context?.stanzaId || context?.quotedMessage || context?.participant || context?.remoteJid) {
      try {
        const author = individualJid(context.participant ?? '');
        if (!opaque(context.stanzaId) || (author !== binding.accountJid && author !== selfLid) ||
            (context.remoteJid && individualJid(context.remoteJid) !== chat)) throw new Error('invalid');
        reply = { replyTo: context.stanzaId, replyAuthorJid: binding.accountJid, replyChatJid: chat };
      } catch { reject('invalid_reply_context'); continue; }
    }
    if (!offline || (!reply.replyTo && whatsappLinkHash(content)))
      events.push({ key, kind: 'text', messageId: message.key.id!, userId: chat, content, timestamp, ...reply });
  }
  return events;
}

export function normalizeBaileysStatuses(binding: BaileysAccount, self: string, updates: BaileysEventMap['messages.update']): WhatsAppEvent[] {
  baileysAddress(binding, self, binding.accountJid);
  if (updates.length > 1000) throw new Error('BAILEYS_BATCH_TOO_LARGE');
  const statuses = new Map<number, WhatsAppEvent['status']>([
    [proto.WebMessageInfo.Status.SERVER_ACK, 'sent'], [proto.WebMessageInfo.Status.DELIVERY_ACK, 'delivered'],
    [proto.WebMessageInfo.Status.READ, 'read'], [proto.WebMessageInfo.Status.ERROR, 'failed'],
  ]);
  return updates.flatMap(({ key, update }) => {
    const chat = chatKey(key, true);
    const status = update.status == null ? undefined : statuses.get(update.status);
    // Ignore receipts from unrelated personal messages on this linked account.
    if (!chat || !status || !/^AHB[A-F0-9]{32}$/.test(key.id!)) return [];
    const timestamp = time(update.messageTimestamp);
    return [{ key: `status:${digest(JSON.stringify([chat, key.id, status, timestamp?.toISOString() ?? null]))}`,
      kind: 'status' as const, messageId: key.id!, userId: chat, status, ...(timestamp ? { timestamp } : {}) }];
  });
}
