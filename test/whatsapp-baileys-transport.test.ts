import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DisconnectReason, proto, type BaileysEventMap, type WASocket } from '@whiskeysockets/baileys';
import { normalizeBaileysMessages, normalizeBaileysStatuses } from '../src/whatsapp/baileys/events.js';
import { BaileysTransport } from '../src/whatsapp/baileys/transport.js';
import { BaileysTestSession } from '../src/whatsapp/baileys/session.js';
import { readBaileysVerificationEnvironment } from '../scripts/whatsapp-baileys-verify.js';
import { resolve } from 'node:path';
import { tmpdir } from 'node:os';

const binding = { namespace: `baileys:${randomUUID()}`, accountJid: '55000000001@s.whatsapp.net' };
const chat = '771@lid';
const outgoing = `AHB${'A'.repeat(32)}`;
const timestamp = Math.floor(Date.now() / 1000);
const batch = (): BaileysEventMap['messages.upsert'] => ({ type: 'notify', messages: [{
  key: { fromMe: false, id: 'incoming', remoteJid: chat }, messageTimestamp: timestamp,
  message: { extendedTextMessage: { text: 'Synthetic answer', contextInfo: { stanzaId: outgoing, participant: binding.accountJid,
    remoteJid: chat, quotedMessage: { conversation: 'Do not retain the quoted content' } } } },
}] });
afterEach(() => vi.useRealTimers());

describe('Real durable-session verification configuration', () => {
  const config = { WHATSAPP_BAILEYS_AUTH_DIR: resolve(tmpdir(), 'askhuman-verifier'),
    WHATSAPP_BAILEYS_TEST_DATABASE_URL: 'postgresql://synthetic:synthetic@127.0.0.1:55432/askhuman_verify_test' };
  it('requires explicit account state and an independent test database', () => {
    expect(() => readBaileysVerificationEnvironment({})).toThrow('BAILEYS_VERIFY_EXPLICIT_AUTH_DIR_REQUIRED');
    expect(() => readBaileysVerificationEnvironment({ ...config, WHATSAPP_BAILEYS_TEST_DATABASE_URL: '' }))
      .toThrow('BAILEYS_VERIFY_TEST_DATABASE_REQUIRED');
    expect(readBaileysVerificationEnvironment(config)).toMatchObject({ databaseName: 'askhuman_verify_test', authDir: config.WHATSAPP_BAILEYS_AUTH_DIR });
  });
  it.each(['postgresql://user:pass@example.com/askhuman_test', 'postgresql://user:pass@127.0.0.1/askhuman',
    'postgresql://user:pass@127.0.0.1/askhuman_test?host=example.com', 'postgresql://user:pass@127.0.0.1/askhuman_test#other',
    'https://127.0.0.1/askhuman_test'])(
    'rejects non-isolated or routed verification database %s', database => {
      expect(() => readBaileysVerificationEnvironment({ ...config, WHATSAPP_BAILEYS_TEST_DATABASE_URL: database }))
        .toThrow('BAILEYS_VERIFY_ISOLATED_LOOPBACK_DATABASE_REQUIRED');
    });
});

describe('Baileys authenticated event normalization', () => {
  it('accepts only the authenticated self LID as an alternate quoted author, preserving canonical account and exact chat', () => {
    const value = batch();
    value.messages[0]!.message!.extendedTextMessage!.contextInfo!.participant = '9001@lid';
    expect(normalizeBaileysMessages(binding, binding.accountJid, value)[0]?.reason).toBe('invalid_reply_context');
    expect(normalizeBaileysMessages(binding, binding.accountJid, value, '9001@lid')[0]).toMatchObject({
      replyAuthorJid: binding.accountJid, replyChatJid: chat, replyTo: outgoing,
    });
    expect(normalizeBaileysMessages(binding, binding.accountJid, value, '9002@lid')[0]?.reason).toBe('invalid_reply_context');
    value.messages[0]!.message!.extendedTextMessage!.contextInfo!.remoteJid = '772@lid';
    expect(normalizeBaileysMessages(binding, binding.accountJid, value, '9001@lid')[0]?.reason).toBe('invalid_reply_context');
    expect(() => normalizeBaileysMessages(binding, binding.accountJid, batch(), '9001@s.whatsapp.net')).toThrow('BAILEYS_ACCOUNT_LID_INVALID');
  });
  it('retains only exact Reply provenance and opaque PN/LID identifiers', () => {
    const events = normalizeBaileysMessages(binding, '55000000001:8@s.whatsapp.net', batch());
    expect(events).toEqual([expect.objectContaining({ kind: 'text', userId: chat, replyTo: outgoing,
      replyAuthorJid: binding.accountJid, replyChatJid: chat, content: 'Synthetic answer' })]);
    expect(JSON.stringify(events)).not.toContain('Do not retain');
    const pn = batch(); pn.messages[0]!.key.remoteJid = '771@s.whatsapp.net';
    pn.messages[0]!.message!.extendedTextMessage!.contextInfo!.remoteJid = '771@s.whatsapp.net';
    expect(normalizeBaileysMessages(binding, binding.accountJid, pn)[0]!.key).not.toBe(events[0]!.key);
  });
  it.each(['append', 'request', 'own', 'group', 'broadcast', 'newsletter', 'wrong sender'])(
    'does not originate product messages from %s', variant => {
      const value = batch();
      if (variant === 'append') value.type = 'append';
      if (variant === 'request') value.requestId = 'history-request';
      if (variant === 'own') value.messages[0]!.key.fromMe = true;
      if (variant === 'group') value.messages[0]!.key.remoteJid = '1@g.us';
      if (variant === 'broadcast') value.messages[0]!.key.remoteJid = 'status@broadcast';
      if (variant === 'newsletter') value.messages[0]!.key.remoteJid = '1@newsletter';
      if (variant === 'wrong sender') value.messages[0]!.key.participant = '772@lid';
      expect(normalizeBaileysMessages(binding, binding.accountJid, value)).toEqual([]);
    });
  it.each(['media', 'wrapped', 'edit', 'empty', 'too long', 'timestamp', 'author', 'missing author', 'chat', 'missing stanza'])(
    'quarantines %s without retaining private text or quoted content', variant => {
      const value = batch(), m = value.messages[0]!, context = m.message!.extendedTextMessage!.contextInfo!;
      if (variant === 'media') m.message = { imageMessage: { caption: 'Synthetic answer' } };
      if (variant === 'wrapped') m.message = { ephemeralMessage: { message: m.message! } };
      if (variant === 'edit') m.message = { protocolMessage: { editedMessage: m.message! } };
      if (variant === 'empty') m.message!.extendedTextMessage!.text = '';
      if (variant === 'too long') m.message!.extendedTextMessage!.text = 'x'.repeat(4097);
      if (variant === 'timestamp') delete m.messageTimestamp;
      if (variant === 'author') context.participant = '772@lid';
      if (variant === 'missing author') delete context.participant;
      if (variant === 'chat') context.remoteJid = '773@lid';
      if (variant === 'missing stanza') delete context.stanzaId;
      const events = normalizeBaileysMessages(binding, binding.accountJid, value);
      expect(events).toEqual([expect.objectContaining({ kind: 'unsupported' })]);
      expect(JSON.stringify(events)).not.toMatch(/Synthetic answer|Do not retain/);
    });
  it('rejects a switched account before any normalization', () => {
    expect(() => normalizeBaileysMessages(binding, '99@lid', batch())).toThrow('BAILEYS_ACCOUNT_CHANGED');
    expect(() => normalizeBaileysStatuses(binding, '99@lid', [])).toThrow('BAILEYS_ACCOUNT_CHANGED');
  });
  it('keeps exact outgoing receipts separate from responses and leaves absent provider time absent', () => {
    const update = { key: { id: outgoing, fromMe: true, remoteJid: chat }, update: { status: proto.WebMessageInfo.Status.READ } };
    const events = normalizeBaileysStatuses(binding, binding.accountJid, [update, { ...update, key: { ...update.key, fromMe: false } },
      { ...update, key: { ...update.key, id: 'personal-message' } }, { ...update, key: { ...update.key, remoteJid: '1@g.us' } },
      { ...update, update: { status: proto.WebMessageInfo.Status.PLAYED } }]);
    expect(events).toEqual([expect.objectContaining({ kind: 'status', status: 'read', messageId: outgoing, userId: chat })]);
    expect(events[0]!.timestamp).toBeUndefined();
  });
});

describe('Baileys transport certainty and session boundaries', () => {
  const input = { destination: { channel: 'whatsapp' as const, businessAccountId: binding.namespace, externalUserId: chat },
    purpose: 'question' as const, content: 'Synthetic question', externalMessageId: outgoing };
  it('sends once using the persisted ID, with acceptance distinct from delivery', async () => {
    const sendText = vi.fn().mockResolvedValue(outgoing);
    const transport = new BaileysTransport(binding, { sendText, status: () => ({ connection: 'connected' }) } as never);
    expect(transport.prepareMessageId()).toMatch(/^AHB[A-F0-9]{32}$/);
    expect(await transport.send(input)).toEqual({ state: 'accepted', externalMessageId: outgoing });
    expect(sendText.mock.calls).toEqual([[chat, input.content, outgoing]]);
  });
  it.each(['namespace', 'jid', 'id', 'empty', 'long', 'offline'])(
    'rejects %s before calling the socket', async variant => {
      const sendText = vi.fn();
      const transport = new BaileysTransport(binding, { sendText, status: () => ({ connection: variant === 'offline' ? 'disconnected' : 'connected' }) } as never);
      const value = { ...input, destination: { ...input.destination } };
      if (variant === 'namespace') value.destination.businessAccountId = `baileys:${randomUUID()}`;
      if (variant === 'jid') value.destination.externalUserId = '1@g.us';
      if (variant === 'id') value.externalMessageId = 'not-persisted';
      if (variant === 'empty') value.content = ' ';
      if (variant === 'long') value.content = 'x'.repeat(4097);
      await expect(transport.send(value)).rejects.toMatchObject({ outcome: 'failed' });
      expect(sendText).not.toHaveBeenCalled();
    });
  it.each(['throw', 'mismatched ack'])('keeps %s uncertain without retry', async variant => {
    const sendText = vi.fn(() => variant === 'throw' ? Promise.reject(new Error('private transport details')) : Promise.resolve('different'));
    const transport = new BaileysTransport(binding, { sendText, status: () => ({ connection: 'connected' }) } as never);
    await expect(transport.send(input)).rejects.toMatchObject({ message: 'CHANNEL_DELIVERY_UNKNOWN', outcome: 'delivery_unknown' });
    expect(sendText).toHaveBeenCalledTimes(1);
  });
  it('bounds a stalled socket send and shuts down without logout or resend', async () => {
    vi.useFakeTimers();
    const ev = new EventEmitter();
    const end = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn(() => new Promise<never>(() => {}));
    const socket = { ev, user: { id: binding.accountJid }, end, sendMessage } as unknown as WASocket;
    const session = new BaileysTestSession(() => Promise.resolve({ socket, saveCreds: async () => {} }), async () => {});
    await session.start(); ev.emit('connection.update', { connection: 'open' });
    await vi.advanceTimersByTimeAsync(0);
    const send = session.sendText(chat, 'Synthetic', outgoing);
    const assertion = expect(send).rejects.toThrow('BAILEYS_SEND_TIMEOUT');
    await vi.advanceTimersByTimeAsync(10000); await assertion;
    await session.stop(); expect(end).toHaveBeenCalledTimes(1); expect(sendMessage).toHaveBeenCalledTimes(1);
  });
  it('waits for account verification before durable ingress and drains accepted writes during shutdown', async () => {
    let verify!: () => void, persist!: () => void;
    const account = new Promise<void>(resolve => { verify = resolve; });
    const write = new Promise<void>(resolve => { persist = resolve; });
    const messages = vi.fn(() => write), ev = new EventEmitter();
    const socket = { ev, user: { id: binding.accountJid }, end: vi.fn().mockResolvedValue(undefined) } as unknown as WASocket;
    const session = new BaileysTestSession(() => Promise.resolve({ socket, saveCreds: async () => {} }), () => account,
      { messages, statuses: async () => {} });
    await session.start(); ev.emit('connection.update', { connection: 'open' }); ev.emit('messages.upsert', batch());
    expect(messages).not.toHaveBeenCalled(); verify();
    await vi.waitFor(() => expect(messages).toHaveBeenCalledTimes(1));
    let finished = false; const stop = session.stop().then(() => { finished = true; });
    await Promise.resolve(); expect(finished).toBe(false); persist(); await stop;
    expect(finished).toBe(true);
    ev.emit('messages.upsert', batch()); expect(messages).toHaveBeenCalledTimes(1);
  });
  it('accepts events only from the current verified socket after bounded reconnection', async () => {
    vi.useFakeTimers();
    const sockets = [new EventEmitter(), new EventEmitter()].map(ev => ({ ev, user: { id: binding.accountJid }, end: vi.fn().mockResolvedValue(undefined) }));
    let index = 0;
    const messages = vi.fn().mockResolvedValue(undefined);
    const session = new BaileysTestSession(() => Promise.resolve({ socket: sockets[index++]! as unknown as WASocket, saveCreds: async () => {} }),
      async () => {}, { messages, statuses: async () => {} });
    await session.start(); sockets[0]!.ev.emit('connection.update', { connection: 'open' }); await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.connectionClosed } } } });
    await vi.advanceTimersByTimeAsync(1000);
    sockets[1]!.ev.emit('connection.update', { connection: 'open' }); await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.ev.emit('messages.upsert', batch()); sockets[1]!.ev.emit('messages.upsert', batch());
    await session.flushIngress(); expect(messages).toHaveBeenCalledTimes(1); await session.stop();
  });
  it('passes an offline batch to recovery only after socket verification and ignores explicit history requests', async () => {
    let verify!: () => void;
    const account = new Promise<void>(resolve => { verify = resolve; });
    const messages = vi.fn().mockResolvedValue(undefined);
    const ev = new EventEmitter();
    const socket = { ev, user: { id: binding.accountJid }, end: vi.fn().mockResolvedValue(undefined) } as unknown as WASocket;
    const session = new BaileysTestSession(() => Promise.resolve({ socket, saveCreds: async () => {} }), () => account,
      { messages, statuses: async () => {} }, true);
    await session.start();
    ev.emit('connection.update', { connection: 'open' });
    const offline = { ...batch(), type: 'append' };
    ev.emit('messages.upsert', offline);
    ev.emit('messages.upsert', { ...offline, requestId: 'explicit-history' });
    expect(messages).not.toHaveBeenCalled();
    verify();
    await session.flushIngress();
    expect(messages.mock.calls).toEqual([[binding.accountJid, offline, undefined]]);
    await session.stop();
  });
  it('closes the current socket if an earlier account check fails during reconnection', async () => {
    vi.useFakeTimers();
    let fail!: () => void;
    const check = new Promise<void>((_resolve, reject) => { fail = () => reject(new Error('Private account mismatch')); });
    const sockets = [new EventEmitter(), new EventEmitter()].map(ev => ({ ev, user: { id: binding.accountJid }, end: vi.fn().mockResolvedValue(undefined) }));
    let index = 0;
    const session = new BaileysTestSession(() => Promise.resolve({ socket: sockets[index++]! as unknown as WASocket, saveCreds: async () => {} }), () => check);
    await session.start(); sockets[0]!.ev.emit('connection.update', { connection: 'open' }); await vi.advanceTimersByTimeAsync(0);
    sockets[0]!.ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: DisconnectReason.connectionClosed } } } });
    await vi.advanceTimersByTimeAsync(1000); expect(index).toBe(2);
    fail(); await vi.advanceTimersByTimeAsync(0);
    expect(session.status()).toMatchObject({ connection: 'error', error: 'BAILEYS_ACCOUNT_VERIFICATION_FAILED' });
    expect(sockets[1]!.end).toHaveBeenCalledTimes(1); await session.stop();
  });
});
