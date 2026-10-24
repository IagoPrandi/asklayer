import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildWhatsAppTestReceiver, readWhatsAppTestEnvironment } from '../scripts/whatsapp-webhook-test.js';
import { createPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';

const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
  throw new Error('A dedicated TEST_DATABASE_URL ending in _test is required');
const config = { graphApiVersion: 'v25.0', accessToken: 'synthetic-token', appSecret: 'synthetic-app-secret-only',
  verifyToken: 'synthetic-verify-token-only', wabaId: '100001', phoneNumberId: '200001' };
const pool = createPool(databaseUrl);
const app = buildWhatsAppTestReceiver(pool, config);
const event = { object: 'whatsapp_business_account', entry: [{ id: config.wabaId, changes: [{ field: 'messages',
  value: { messaging_product: 'whatsapp', metadata: { phone_number_id: config.phoneNumberId }, statuses: [
    { id: 'wamid.synthetic-test-receiver', recipient_id: '55000000001', status: 'failed', timestamp: '1792553397' },
  ] } }] }] };
const post = (value: unknown, secret = config.appSecret) => {
  const raw = JSON.stringify(value);
  return app.inject({ method: 'POST', url: '/whatsapp/webhook', headers: { 'content-type': 'application/json',
    'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}` }, payload: raw });
};
beforeAll(async () => { await runMigrations(pool); await app.ready(); });
beforeEach(async () => { await pool.query('TRUNCATE experts,channel_delivery_evidence,channel_inbox_events CASCADE'); });
afterAll(async () => { await app.close(); await pool.end(); });

describe('isolated WhatsApp test receiver', () => {
  it('requires a separate explicit loopback test database and refuses URL routing overrides', () => {
    const env = { WHATSAPP_TEST_DATABASE_URL: databaseUrl, WHATSAPP_APP_SECRET: config.appSecret,
      WHATSAPP_VERIFY_TOKEN: config.verifyToken, WHATSAPP_WABA_ID: config.wabaId, WHATSAPP_PHONE_NUMBER_ID: config.phoneNumberId };
    expect(readWhatsAppTestEnvironment({ ...env, WHATSAPP_ENABLED: 'false' }).whatsapp).toEqual({
      appSecret: config.appSecret, verifyToken: config.verifyToken, wabaId: config.wabaId, phoneNumberId: config.phoneNumberId,
    });
    for (const url of ['', 'postgres://user:secret@db.example/receiver_test', 'postgres://user:secret@127.0.0.1/production',
      'postgres://user:secret@127.0.0.1/receiver_test?host=db.example'])
      expect(() => readWhatsAppTestEnvironment({ ...env, WHATSAPP_TEST_DATABASE_URL: url })).toThrow('WHATSAPP_TEST_DATABASE_URL');
    expect(() => readWhatsAppTestEnvironment({ ...env, WHATSAPP_APP_SECRET: '' })).toThrow('WHATSAPP_APP_SECRET');
    expect(() => readWhatsAppTestEnvironment({ ...env, WHATSAPP_TEST_PORT: '65536' })).toThrow('WHATSAPP_TEST_PORT');
  });

  it('exposes only verification and signed ingestion, without application or payment routes', async () => {
    const valid = await app.inject({ url: `/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=${config.verifyToken}&hub.challenge=12345` });
    expect(valid.statusCode).toBe(200);
    expect(valid.body).toBe('12345');
    expect((await app.inject({ url: '/whatsapp/webhook' })).statusCode).toBe(403);
    for (const path of ['/', '/health', '/experts', '/calls', '/mcp', '/identity-windows/checkout/synthetic'])
      expect((await app.inject({ url: path })).statusCode).toBe(404);
    expect((await post(event, 'wrong-secret')).statusCode).toBe(401);
    expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
  });

  it('commits and deduplicates status events without creating domain work', async () => {
    expect((await post(event)).json()).toEqual({ ok: true, received: 1, duplicates: 0, unsupported: 0 });
    expect((await post(event)).json()).toEqual({ ok: true, received: 0, duplicates: 1, unsupported: 0 });
    expect((await pool.query('SELECT provider_status,state FROM channel_inbox_events')).rows).toEqual([
      { provider_status: 'failed', state: 'pending' },
    ]);
    expect((await pool.query('SELECT 1 FROM calls')).rowCount).toBe(0);
    expect((await pool.query('SELECT 1 FROM channel_outbox')).rowCount).toBe(0);
  });

  it('rejects foreign assets and refuses acknowledgement when persistence fails', async () => {
    const foreign = structuredClone(event);
    foreign.entry[0]!.id = '999999';
    expect((await post(foreign)).statusCode).toBe(403);
    const failure = vi.spyOn(pool, 'connect').mockRejectedValueOnce(new Error('Synthetic database outage'));
    try { expect((await post(event)).statusCode).toBe(500); }
    finally { failure.mockRestore(); }
    expect((await pool.query('SELECT 1 FROM channel_inbox_events')).rowCount).toBe(0);
    expect((await post(event)).statusCode).toBe(200);
  });
});
