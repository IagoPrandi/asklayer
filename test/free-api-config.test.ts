import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadFreeApiConfig } from '../src/runtime/free-api-config.js';
import { loadFreeConfig } from '../src/runtime/free-config.js';

const env = {
  PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
  FREE_API_DATABASE_URL: 'postgresql://askhuman_interaction_api:synthetic@ep-fixture-pooler.us-east-2.aws.neon.tech/interaction_test?sslmode=verify-full',
  WHATSAPP_ACCOUNT_NAMESPACE: `baileys:${randomUUID()}`, WHATSAPP_ACCOUNT_JID: '15550000001@s.whatsapp.net',
};
describe('M2 connection and account boundaries', () => {
  it('accepts a pooled API connection without allowing it for the session lease', () => {
    expect(loadFreeApiConfig(env).databaseUrl).toContain('-pooler.');
    expect(() => loadFreeConfig({ ...env, DATABASE_URL: env.FREE_API_DATABASE_URL,
      WHATSAPP_ENABLED: 'true', WHATSAPP_PROVIDER: 'baileys', WHATSAPP_BAILEYS_AUTH_DIR: '/private/synthetic' }))
      .toThrow('FREE_RUNTIME_DIRECT_DATABASE_REQUIRED');
  });
  it('rejects an owner/worker connection in the API configuration', () => {
    expect(() => loadFreeApiConfig({ ...env, FREE_API_DATABASE_URL: env.FREE_API_DATABASE_URL.replace('askhuman_interaction_api', 'owner') }))
      .toThrow('FREE_API_DATABASE_ROLE_REQUIRED');
  });
  it('requires verifying TLS, explicit free mode and a valid server account pin', () => {
    expect(() => loadFreeApiConfig({ ...env, FREE_API_DATABASE_URL: env.FREE_API_DATABASE_URL.split('?')[0] }))
      .toThrow('FREE_API_DATABASE_TLS_REQUIRED');
    expect(() => loadFreeApiConfig({ ...env, PAYMENTS_ENABLED: 'true' })).toThrow('FREE_API_PAYMENTS_MUST_BE_DISABLED');
    expect(() => loadFreeApiConfig({ ...env, WHATSAPP_ACCOUNT_NAMESPACE: '' })).toThrow('BAILEYS_ACCOUNT_BINDING_INVALID');
  });
});
