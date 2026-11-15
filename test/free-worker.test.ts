import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadFreeWorkerConfig } from '../src/runtime/free-worker.js';

const env = () => ({ FREE_WORKER_DATABASE_URL: 'postgres://worker:synthetic@localhost/worker_test',
  PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false', WHATSAPP_ENABLED: 'true', WHATSAPP_PROVIDER: 'baileys',
  WHATSAPP_BAILEYS_AUTH_DIR: join(tmpdir(), 'synthetic-worker'),
  WHATSAPP_ACCOUNT_NAMESPACE: `baileys:${randomUUID()}`, WHATSAPP_ACCOUNT_JID: '15550000001@s.whatsapp.net' });

describe('Dedicated free worker configuration', () => {
  it('requires the explicit worker credential and rejects conflicting inherited credentials', () => {
    expect(() => loadFreeWorkerConfig({ ...env(), FREE_WORKER_DATABASE_URL: '' })).toThrow('FREE_WORKER_DATABASE_REQUIRED');
    expect(() => loadFreeWorkerConfig({ ...env(), DATABASE_URL: 'postgres://owner@localhost/other_test' })).toThrow('FREE_WORKER_DATABASE_MISMATCH');
    expect(loadFreeWorkerConfig(env()).whatsapp.provider).toBe('baileys');
  });
  it('rejects pooling, missing TLS, paid capabilities and an unpinned account', () => {
    expect(() => loadFreeWorkerConfig({ ...env(), FREE_WORKER_DATABASE_URL: 'postgres://worker@ep-test-pooler.us-east-2.aws.neon.tech/db?sslmode=require' })).toThrow('FREE_RUNTIME_DIRECT_DATABASE_REQUIRED');
    expect(() => loadFreeWorkerConfig({ ...env(), FREE_WORKER_DATABASE_URL: 'postgres://worker@ep-test.us-east-2.aws.neon.tech/db' })).toThrow('FREE_RUNTIME_DATABASE_TLS_REQUIRED');
    expect(() => loadFreeWorkerConfig({ ...env(), PAYMENTS_ENABLED: 'true' })).toThrow('FREE_RUNTIME_PAYMENTS_MUST_BE_DISABLED');
    expect(() => loadFreeWorkerConfig({ ...env(), WHATSAPP_ACCOUNT_NAMESPACE: '' })).toThrow('BAILEYS_ACCOUNT_BINDING_INVALID');
  });
});
