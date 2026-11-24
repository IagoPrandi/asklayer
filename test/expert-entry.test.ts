import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { BaileysEventMap } from '@whiskeysockets/baileys';
import { MAX_EXPERT_ANSWER_CHARACTERS, MAX_EXPERT_MESSAGE_CHARACTERS } from '../src/channels/expert-text-limits.js';
import { normalizeBaileysMessages } from '../src/whatsapp/baileys/events.js';
import type { WhatsAppEvent } from '../src/whatsapp/events.js';
import { refusalNotice } from '../src/whatsapp/entry-notices.js';

const binding = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const sender = '771@lid';
const now = Math.floor(Date.now() / 1000);
const upsert = (message: Record<string, unknown> | undefined, type: 'notify' | 'append' = 'notify', timestamp: number | null = now): BaileysEventMap['messages.upsert'] => ({
  type, messages: [{ key: { fromMe: false, id: 'incoming', remoteJid: sender }, ...(timestamp === null ? {} : { messageTimestamp: timestamp }), message }] } as BaileysEventMap['messages.upsert']);
/** Compares the whole event but for the opaque key, which is checked to be one. */
const withKey = (events: WhatsAppEvent[], rest: Omit<WhatsAppEvent, 'key'>) => {
  expect(events).toHaveLength(1);
  expect(events[0]!.key).toMatch(/^message:[a-f0-9]{64}$/);
  return [{ key: events[0]!.key, ...rest }];
};
const normalize = (value: BaileysEventMap['messages.upsert'], recoverLinks = false) => normalizeBaileysMessages(binding, binding.accountJid, value, undefined, recoverLinks);

describe('M27.2 specialist entry limits', () => {
  it('defines one limit per message and one for the accumulated answer', () => {
    expect(MAX_EXPERT_MESSAGE_CHARACTERS).toBe(65_536);
    expect(MAX_EXPERT_ANSWER_CHARACTERS).toBe(200_000);
  });

  it('accepts a text of exactly the message limit as an ordinary text event', () => {
    const content = 'a'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS);
    expect(normalize(upsert({ conversation: content }))).toEqual([expect.objectContaining({ kind: 'text', userId: sender, content })]);
  });

  it('turns one character above the limit into a refusal with the sender and the size, never the content', () => {
    const content = 'secret '.repeat(10_000);
    for (const text of ['a'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS + 1), content]) {
      const events = normalize(upsert({ extendedTextMessage: { text } }));
      expect(events).toEqual(withKey(events, { kind: 'unsupported', reason: 'text_too_long', messageId: 'incoming', userId: sender,
        timestamp: new Date(now * 1000), length: text.length }));
      expect(JSON.stringify(events)).not.toMatch(/secret|aaaa/);
    }
  });

  it.each([{ conversation: '' }, { conversation: ' \n\t ' }, { extendedTextMessage: { text: '   ' } }])('keeps blank text anonymous and unsupported_text: %j', body => {
    const events = normalize(upsert(body));
    expect(events).toEqual(withKey(events, { kind: 'unsupported', reason: 'unsupported_text' }));
  });

  it.each([{ imageMessage: { caption: 'private caption' } }, { audioMessage: {} }, { ephemeralMessage: { message: { conversation: 'wrapped' } } },
    { conversation: 'text', imageMessage: {} }, undefined])('answers an unsupported message type with the sender and no content: %j', body => {
    const events = normalize(upsert(body));
    expect(events).toEqual(withKey(events, { kind: 'unsupported', reason: 'unsupported_message', messageId: 'incoming', userId: sender, timestamp: new Date(now * 1000) }));
    expect(JSON.stringify(events)).not.toMatch(/private caption|wrapped/);
  });

  it('never produces an anonymous unsupported event because of size or type', () => {
    const batch = { type: 'notify', messages: [
      upsert({ conversation: 'x'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS + 1) }).messages[0]!,
      { ...upsert({ videoMessage: {} }).messages[0]!, key: { fromMe: false, id: 'video', remoteJid: sender } },
    ] } as BaileysEventMap['messages.upsert'];
    const events = normalize(batch);
    expect(events).toHaveLength(2);
    for (const event of events.filter(e => e.kind === 'unsupported')) expect(event.userId).toBe(sender);
  });

  it('keeps the other refusals anonymous', () => {
    const stamp = normalize(upsert({ conversation: 'ok' }, 'notify', null));
    expect(stamp).toEqual(withKey(stamp, { kind: 'unsupported', reason: 'invalid_timestamp' }));
    const reply = upsert({ extendedTextMessage: { text: 'ok', contextInfo: { stanzaId: 'x', participant: '999@lid', remoteJid: sender } } });
    const events = normalize(reply);
    expect(events).toEqual(withKey(events, { kind: 'unsupported', reason: 'invalid_reply_context' }));
  });

  it('does not emit a refusal while recovering offline links', () => {
    expect(normalize(upsert({ conversation: 'x'.repeat(MAX_EXPERT_MESSAGE_CHARACTERS + 1) }, 'append'), true)).toEqual([]);
    expect(normalize(upsert({ imageMessage: {} }, 'append'), true)).toEqual([]);
  });

  it('words the refusal notices in English and Brazilian Portuguese', () => {
    expect(refusalNotice('text_too_long', 'en', 70_000)).toBe('Your message has 70,000 characters, above the limit of 65,536 per message. It was not received; please send it in smaller parts, which are added together into the same answer (up to 200,000 characters in total).');
    expect(refusalNotice('text_too_long', 'pt-BR', 70_000)).toBe('Sua mensagem tem 70.000 caracteres, acima do limite de 65.536 por mensagem. Ela não foi recebida; envie em partes menores, que serão somadas na mesma resposta (até 200.000 caracteres no total).');
    expect(refusalNotice('unsupported_message', 'en')).toBe('I only accept text messages. Your message was not received; please send your answer as text.');
    expect(refusalNotice('unsupported_message', 'pt-BR')).toBe('Só aceito mensagens de texto. Sua mensagem não foi recebida; envie sua resposta como texto.');
  });
});
