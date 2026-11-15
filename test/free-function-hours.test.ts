import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { DatabasePool } from '../src/db/pool.js';
import { createFreeFunction } from '../src/runtime/free-function.js';

const database = vi.hoisted(() => ({ query: vi.fn().mockRejectedValue(new Error('UNEXPECTED_DATABASE_ACCESS')),
  end: vi.fn().mockResolvedValue(undefined), on: vi.fn() }));
vi.mock('../src/db/pool.js', async importOriginal => ({
  ...await importOriginal<object>(), createPool: () => database as unknown as DatabasePool,
}));
describe('Closed Function does not wake the database', () => {
  it('returns explicit hours before authorization or domain SQL, even across a warm-isolate boundary', async () => {
    let now = new Date('2026-11-13T00:00:00Z');
    const authorize = vi.fn(() => false);
    const handler = await createFreeFunction({ now: () => now, authorize, ownerToken: () => undefined, allowedOrigins: [],
      env: { PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
        FREE_API_DATABASE_URL: 'postgres://askhuman_interaction_api:synthetic@localhost/fixture_test',
        WHATSAPP_ACCOUNT_NAMESPACE: `baileys:${randomUUID()}`, WHATSAPP_ACCOUNT_JID: '15550000001@s.whatsapp.net' } });
    try {
      const request = () => new Request('https://fixture.invalid/mcp', { method: 'POST' });
      const closed = await handler.fetch(request());
      expect(closed.status).toBe(503); expect(await closed.text()).toContain('09:00 to 21:00');
      expect(closed.headers.get('retry-after')).toBe('3600');
      expect(authorize).not.toHaveBeenCalled(); expect(database.query).not.toHaveBeenCalled();
      now = new Date('2026-11-13T12:00:00Z');
      expect((await handler.fetch(request())).status).toBe(401);
      expect(authorize).toHaveBeenCalledTimes(1); expect(database.query).not.toHaveBeenCalled();
      now = new Date('2026-11-14T00:00:00Z');
      expect((await handler.fetch(request())).status).toBe(503);
      expect(authorize).toHaveBeenCalledTimes(1); expect(database.query).not.toHaveBeenCalled();
    } finally { await handler.close(); }
    expect(database.end).toHaveBeenCalledTimes(1);
  });
});
