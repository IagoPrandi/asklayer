import { randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabasePool } from '../src/db/pool.js';
import { createPublicFunction, publicOrigins } from '../src/runtime/public-function.js';

const database = vi.hoisted(() => ({ query: vi.fn(), on: vi.fn(), end: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/db/pool.js', async importOriginal => ({
  ...await importOriginal<object>(), createPool: () => database as unknown as DatabasePool,
}));
const env = () => ({ FREE_API_DATABASE_URL: 'postgres://askhuman_interaction_api:synthetic@localhost/isolated_test',
  PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false', WHATSAPP_ACCOUNT_NAMESPACE: `baileys:${randomUUID()}`,
  WHATSAPP_ACCOUNT_JID: '15550000001@s.whatsapp.net' });
const probe = (authorization?: string) => new Request('https://fixture.invalid/mcp', { method: 'POST',
  headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body: '{}' });
beforeEach(() => { vi.clearAllMocks(); database.query.mockRejectedValue(new Error('private_database_credentials_and_details')); });
describe('Public Function pre-database boundaries', () => {
  it('refuses an injected owner or different database login before creating a service', () => {
    for (const key of ['DATABASE_URL', 'DATABASE_URL_UNPOOLED']) {
      expect(() => createPublicFunction({ env: { ...env(), [key]: 'postgres://askhuman_migrator:synthetic@localhost/isolated_test' } }))
        .toThrow('PUBLIC_DATABASE_BINDING_MISMATCH');
      expect(() => createPublicFunction({ env: { ...env(), [key]: 'postgres://askhuman_interaction_api:synthetic@localhost/other_test' } }))
        .toThrow('PUBLIC_DATABASE_BINDING_MISMATCH');
    }
    expect(database.query).not.toHaveBeenCalled();
  });
  it('refuses absent/malformed credentials before waking PostgreSQL', async () => {
    const app = createPublicFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      for (const value of [undefined, 'Bearer shared-key', 'Basic xyz', `Bearer ah_${'a'.repeat(43)}, extra`])
        expect((await app.fetch(probe(value))).status).toBe(401);
      expect(database.query).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('closes a warm isolate before authentication SQL overnight', async () => {
    let now = new Date('2026-11-15T15:00:00Z');
    const app = createPublicFunction({ env: env(), now: () => now });
    try {
      expect((await app.fetch(probe())).status).toBe(401);
      now = new Date('2026-11-16T00:00:00Z');
      const result = await app.fetch(probe(`Bearer ah_${randomBytes(32).toString('base64url')}`));
      expect(result.status).toBe(503); expect(await result.text()).toContain('09:00 to 21:00');
      expect(database.query).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
  it('sanitizes infrastructure failures and never initializes a domain on failed authentication', async () => {
    const app = createPublicFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      const result = await app.fetch(probe(`Bearer ah_${randomBytes(32).toString('base64url')}`));
      expect(result.status).toBe(503); expect(await result.text()).toContain('Service unavailable');
      expect(database.query).toHaveBeenCalledTimes(1);
    } finally { await app.close(); }
  });
  it('accepts only bounded exact HTTPS origins and rejects wildcard/path/null configurations', () => {
    expect(publicOrigins({})).toEqual([]);
    expect(publicOrigins({ FREE_PUBLIC_ALLOWED_ORIGINS: '["https://client.example"]' })).toEqual(['https://client.example']);
    for (const value of ['*', 'null', '{}', '["*"]', '["http://client.example"]', '["https://client.example/path"]'])
      expect(() => publicOrigins({ FREE_PUBLIC_ALLOWED_ORIGINS: value })).toThrow('PUBLIC_ORIGINS_INVALID');
  });
  it('cancels a slow body within five seconds before database work', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const app = createPublicFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      const pending = app.fetch(new Request('https://fixture.invalid/mcp', { method: 'POST',
        headers: { authorization: `Bearer ah_${randomBytes(32).toString('base64url')}`, 'content-type': 'application/json' },
        body: new ReadableStream({ cancel }), duplex: 'half',
      } as RequestInit & { duplex: 'half' }));
      await vi.advanceTimersByTimeAsync(5001);
      expect((await pending).status).toBe(408);
      expect(cancel).toHaveBeenCalled(); expect(database.query).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); await app.close(); }
  });
});
