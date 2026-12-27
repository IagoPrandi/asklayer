import { afterEach, describe, expect, it, vi } from 'vitest';
import { resolve } from 'node:path';
import { loadFreeConfig } from '../src/runtime/free-config.js';
import { WhatsAppWorker } from '../src/whatsapp/worker.js';
import type { WhatsAppInbox } from '../src/whatsapp/inbox.js';

const env = (): NodeJS.ProcessEnv => ({DATABASE_URL: 'postgresql://test:test@localhost/launch_test',
  PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false', WHATSAPP_ENABLED: 'true',
  WHATSAPP_PROVIDER: 'baileys', WHATSAPP_BAILEYS_AUTH_DIR: resolve(process.cwd(), '..', 'synthetic-auth')});
afterEach(() => vi.useRealTimers());
describe('Free launch configuration', () => {
  it('needs no wallet, balance, Telegram or payment configuration', () => {
    const config = loadFreeConfig(env());
    expect(config.payments).toBeUndefined();
    expect(config.identityWindows).toBeUndefined();
    expect(config.telegram).toBeUndefined();
    expect(config.whatsapp).toMatchObject({provider: 'baileys'});
  });
  it.each(['PAYMENTS_ENABLED', 'WHATSAPP_PAID_ENABLED'])('rejects paid or implicit %s', name => {
    for (const value of ['true', '', undefined]) expect(() => loadFreeConfig({...env(), [name]: value})).toThrow('FREE_RUNTIME_PAYMENTS_MUST_BE_DISABLED');
  });
  it.each([
    {WHATSAPP_ENABLED:'false'}, {WHATSAPP_PROVIDER:'cloud_api'},
    {WHATSAPP_BAILEYS_AUTH_DIR:''}, {TELEGRAM_BOT_TOKEN:'synthetic'},
    {DATABASE_URL:'postgresql://test:test@ep-test-pooler.region.neon.tech/test?sslmode=require'},
    {DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test'},
    {DATABASE_URL:'https://example.test/not-a-database'},
  ])('fails closed for unsupported configuration %j', override => {
    expect(() => loadFreeConfig({...env(), ...override})).toThrow();
  });
  it('accepts a TLS-protected direct Neon connection', () => {
    expect(loadFreeConfig({...env(), DATABASE_URL:'postgresql://test:test@ep-test.region.neon.tech/test?sslmode=require'}).payments).toBeUndefined();
  });
});
describe('Worker readiness', () => {
  it('tracks failure, recovery, staleness and shutdown without disclosing the cause', async () => {
    vi.useFakeTimers();
    const reconcile = vi.fn().mockResolvedValue(undefined);
    const inbox = {reconcile, processOne:vi.fn().mockResolvedValue(false)} as unknown as WhatsAppInbox;
    const error = vi.fn();
    const worker = new WhatsAppWorker(inbox, error);
    worker.start(); expect(worker.healthy()).toBe(false);
    await vi.advanceTimersByTimeAsync(500); expect(worker.healthy()).toBe(true);
    expect(worker.healthy(Date.now()+300_001)).toBe(false);
    reconcile.mockRejectedValueOnce(new Error('private-connection-credential'));
    await vi.advanceTimersByTimeAsync(500); expect(worker.healthy()).toBe(false);
    expect(error).toHaveBeenCalledWith(undefined);
    // The failed cycle counts as idle, so the retry waits the next backoff step (1 s) instead of 500 ms.
    await vi.advanceTimersByTimeAsync(1000); expect(worker.healthy()).toBe(true);
    await worker.stop(); expect(worker.healthy()).toBe(false);
  });
});
