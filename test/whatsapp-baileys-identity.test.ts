import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { proto, type AuthenticationCreds, type WASocket } from '@whiskeysockets/baileys';
import { baileysAddress, individualJid, pinBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { BaileysTestSession } from '../src/whatsapp/baileys/session.js';
import { hasBaileysPairedCredentials } from '../src/whatsapp/baileys/auth.js';

describe('Baileys saved QR credentials', () => {
  const paired = () => ({ registered: false, me: { id: '55000000001:8@s.whatsapp.net' }, account: {
    details: new Uint8Array([1]), accountSignatureKey: new Uint8Array([2]),
    accountSignature: new Uint8Array([3]), deviceSignature: new Uint8Array([4]),
  } });
  it.each([false, true])('accepts persisted QR pairing independently of registered=%s', registered => {
    const creds = { ...paired(), registered };
    expect(hasBaileysPairedCredentials(creds)).toBe(true);
  });
  it('accepts the protobuf JSON credential representation saved after QR pairing', () => {
    const restored = JSON.parse(JSON.stringify({ ...paired(),
      account: proto.ADVSignedDeviceIdentity.create(paired().account) })) as Pick<AuthenticationCreds, 'me' | 'account'>;
    expect(hasBaileysPairedCredentials(restored)).toBe(true);
  });
  it('does not treat the registration flag alone or a partial account as paired', () => {
    expect(hasBaileysPairedCredentials({ account: paired().account })).toBe(false);
    expect(hasBaileysPairedCredentials({ me: paired().me })).toBe(false);
    expect(hasBaileysPairedCredentials({ ...paired(), me: { id: 'unsupported@g.us' } })).toBe(false);
    for (const field of ['details', 'accountSignatureKey', 'accountSignature', 'deviceSignature'] as const) {
      const creds = paired(); creds.account[field] = new Uint8Array();
      expect(hasBaileysPairedCredentials(creds)).toBe(false);
    }
  });
});

describe('Baileys M1 account boundary', () => {
  it('restores a stable namespace, ignores only device suffixes and refuses another account without rewriting', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'askhuman-account-'));
    try {
      const first = await pinBaileysAccount(dir, '55000000001:8@s.whatsapp.net');
      expect(await pinBaileysAccount(dir, '55000000001:9@s.whatsapp.net')).toEqual(first);
      const before = await readFile(join(dir, 'askhuman-account.json'), 'utf8');
      await expect(pinBaileysAccount(dir, '55000000002@s.whatsapp.net')).rejects.toThrow('BAILEYS_ACCOUNT_CHANGED');
      expect(await readFile(join(dir, 'askhuman-account.json'), 'utf8')).toBe(before);
      const pn = baileysAddress(first, first.accountJid, '771:2@s.whatsapp.net');
      const lid = baileysAddress(first, first.accountJid, '771:2@lid');
      expect(pn.externalUserId).toBe('771@s.whatsapp.net'); expect(lid.externalUserId).toBe('771@lid');
      expect(pn).not.toEqual(lid);
      expect(() => baileysAddress(first, '55000000002@s.whatsapp.net', '771@lid')).toThrow('BAILEYS_ACCOUNT_CHANGED');
      await writeFile(join(dir, 'askhuman-account.json'), '{broken', 'utf8');
      await expect(pinBaileysAccount(dir, first.accountJid)).rejects.toThrow();
      expect(await readFile(join(dir, 'askhuman-account.json'), 'utf8')).toBe('{broken');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it.each(['771@g.us', 'status@broadcast', '771@newsletter', '+771@s.whatsapp.net', '771', '771@c.us', '771:abc@lid'])('rejects unsupported address %s', value => {
    expect(() => individualJid(value)).toThrow('BAILEYS_INDIVIDUAL_JID_REQUIRED');
  });
  it('blocks sends until account verification succeeds and closes on a pin/storage mismatch without exposing identifiers', async () => {
    const ev = new EventEmitter();
    const socket = { ev, user: { id: '55000000001:8@s.whatsapp.net' }, sendMessage: vi.fn(), end: vi.fn().mockResolvedValue(undefined) };
    let reject!: (error: Error) => void;
    const verify = vi.fn(() => new Promise((_resolve, rejectPromise) => { reject = rejectPromise; }));
    const session = new BaileysTestSession(() => Promise.resolve({ socket: socket as unknown as WASocket, saveCreds: () => Promise.resolve() }), verify);
    await session.start(); ev.emit('connection.update', { connection: 'open' });
    expect(session.status().connection).toBe('verifying_account');
    await expect(session.sendSelfTest()).rejects.toThrow('BAILEYS_NOT_CONNECTED');
    await vi.waitFor(() => expect(verify).toHaveBeenCalled());
    reject(new Error('Synthetic private account mismatch'));
    await vi.waitFor(() => expect(session.status().error).toBe('BAILEYS_ACCOUNT_VERIFICATION_FAILED'));
    expect(socket.sendMessage).not.toHaveBeenCalled(); expect(socket.end).toHaveBeenCalled();
    expect(JSON.stringify(session.status())).not.toMatch(/55000000001|Synthetic private/);
    await session.stop();
  });
  it('ignores account verification completion after the socket has closed', async () => {
    const ev = new EventEmitter();
    const socket = { ev, user: { id: '55000000001:8@s.whatsapp.net' }, sendMessage: vi.fn(), end: vi.fn().mockResolvedValue(undefined) };
    let accept!: () => void;
    const session = new BaileysTestSession(() => Promise.resolve({ socket: socket as unknown as WASocket, saveCreds: () => Promise.resolve() }),
      () => new Promise<void>(resolve => { accept = resolve; }));
    await session.start(); ev.emit('connection.update', { connection: 'open' });
    await vi.waitFor(() => expect(accept).toBeTypeOf('function'));
    ev.emit('connection.update', { connection: 'close' }); accept();
    await vi.waitFor(() => expect(session.status().connection).toBe('disconnected'));
    expect(session.status().canSendTest).toBe(false);
    await session.stop();
  });
  it('connects only after a successful pin and refuses sending if the socket account changes', async () => {
    const ev = new EventEmitter();
    const socket = { ev, user: { id: '55000000001:8@s.whatsapp.net' }, sendMessage: vi.fn(), end: vi.fn().mockResolvedValue(undefined) };
    const verify = vi.fn().mockResolvedValue(undefined);
    const session = new BaileysTestSession(() => Promise.resolve({ socket: socket as unknown as WASocket, saveCreds: () => Promise.resolve() }), verify);
    await session.start(); ev.emit('connection.update', { connection: 'open' });
    await vi.waitFor(() => expect(session.status().connection).toBe('connected'));
    expect(verify).toHaveBeenCalledWith('55000000001@s.whatsapp.net');
    socket.user.id = '55000000002@s.whatsapp.net';
    await expect(session.sendSelfTest()).rejects.toThrow('BAILEYS_ACCOUNT_CHANGED');
    expect(socket.sendMessage).not.toHaveBeenCalled(); await session.stop();
  });
});
