import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import type { DatabasePool } from '../src/db/pool.js';
import { HttpAskHumanApi } from '../src/mcp/api-client.js';
import { createMcpFetchHandler } from '../src/mcp/fetch.js';
import { createPublicFunction } from '../src/runtime/public-function.js';
import { createPublicMcpFunction } from '../src/runtime/public-mcp.js';

const database = vi.hoisted(() => ({ query: vi.fn(), on: vi.fn(), end: vi.fn().mockResolvedValue(undefined) }));
vi.mock('../src/db/pool.js', async importOriginal => ({
  ...await importOriginal<object>(), createPool: () => database as unknown as DatabasePool,
}));
const PORTAL = 'https://portal.example';
const METADATA = `${PORTAL}/.well-known/oauth-protected-resource/mcp`;
const env = (overrides: Record<string, string | undefined> = {}) => ({ FREE_API_DATABASE_URL: 'postgres://askhuman_interaction_api:synthetic@localhost/isolated_test',
  PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false', WHATSAPP_ACCOUNT_NAMESPACE: `baileys:${randomUUID()}`,
  WHATSAPP_ACCOUNT_JID: '15550000001@s.whatsapp.net', PORTAL_ORIGIN: PORTAL, ...overrides });
const probe = (authorization?: string, body: BodyInit = '{}', extra: RequestInit = {}) => new Request('https://fixture.invalid/mcp', { method: 'POST',
  headers: { 'content-type': 'application/json', ...(authorization ? { authorization } : {}) }, body, ...extra });
const jwtShape = () => `${randomBytes(20).toString('base64url')}.${randomBytes(60).toString('base64url')}.${randomBytes(40).toString('base64url')}`;
const night = () => new Date('2026-11-16T00:00:00Z'); // 21:00 in America/Sao_Paulo

let network: MockInstance<typeof fetch>;
beforeEach(() => {
  vi.clearAllMocks();
  database.query.mockRejectedValue(new Error('private_database_credentials_and_details'));
  network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no network in this test'));
});
afterEach(() => { network.mockRestore(); });

describe('M21.3.2 the MCP function challenges every unauthenticated call with the protected-resource metadata', () => {
  it('requires a valid PORTAL_ORIGIN at startup', () => {
    expect(() => createPublicMcpFunction({ env: env({ PORTAL_ORIGIN: undefined }) })).toThrow('PORTAL_ORIGIN is required');
    expect(() => createPublicMcpFunction({ env: env({ PORTAL_ORIGIN: '   ' }) })).toThrow('PORTAL_ORIGIN is required');
    expect(() => createPublicMcpFunction({ env: env({ PORTAL_ORIGIN: 'http://portal.example' }) })).toThrow('PORTAL_ORIGIN');
    expect(() => createPublicMcpFunction({ env: env({ PORTAL_ORIGIN: `${PORTAL}/app` }) })).toThrow('PORTAL_ORIGIN');
    expect(database.query).not.toHaveBeenCalled();
  });

  it('answers 401 with resource_metadata and never touches the database or the network for absent or malformed credentials', async () => {
    const app = createPublicMcpFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      const absent = await app.fetch(probe());
      expect(absent.status).toBe(401);
      expect(absent.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${METADATA}"`);
      for (const value of ['Basic abc', 'Bearer opaque-token-without-dots', 'Bearer ah_short', `Bearer ah_${'a'.repeat(43)}, extra`,
        `DPoP ${jwtShape()}`, `Bearer ${jwtShape()}.extra`, 'Bearer a.b']) {
        const refused = await app.fetch(probe(value));
        expect(refused.status, value).toBe(401);
        expect(refused.headers.get('www-authenticate'), value).toBe(`Bearer error="invalid_token", resource_metadata="${METADATA}"`);
        expect(refused.headers.get('cache-control')).toBe('no-store');
      }
      expect(database.query).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('keeps the plain Bearer challenge on the Neon Function, which has no OAuth', async () => {
    const app = createPublicFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      expect((await app.fetch(probe())).headers.get('www-authenticate')).toBe('Bearer');
      expect((await app.fetch(probe(`Bearer ${jwtShape()}`))).status).toBe(401);
      expect(database.query).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });
});

describe('M21.3.3 connecting is not limited by the operating window', () => {
  it('does not answer 503 at the entry overnight, while the Neon Function keeps its contract', async () => {
    const open = createPublicMcpFunction({ env: env(), now: night });
    const closed = createPublicFunction({ env: env(), now: night });
    try {
      expect((await open.fetch(probe())).status).toBe(401);
      const credential = `Bearer ah_${randomBytes(32).toString('base64url')}`;
      const legacy = await closed.fetch(probe(credential));
      expect(legacy.status).toBe(503);
      expect(await legacy.text()).toContain('09:00 to 21:00');
      expect(database.query).not.toHaveBeenCalled();
      // Overnight the new function does authenticate (and so runs SQL): the cost accepted by D-E21-5.
      expect((await open.fetch(probe(credential))).status).toBe(503);
      expect(database.query).toHaveBeenCalledTimes(1);
    } finally { await open.close(); await closed.close(); }
  });
});

describe('M21.3.4 body and time limits apply before any credential is resolved, for OAuth tokens too', () => {
  it('passes a wide schema-valid investigation report through free tool validation within the body limit', async () => {
    const api = new HttpAskHumanApi({ baseUrl: 'https://fixture.invalid' });
    const interaction = vi.spyOn(api, 'interaction').mockResolvedValue({ version: 2 });
    const handle = createMcpFetchHandler({ api: () => api,
      authorize: () => true, allowedOrigins: [], financialTools: false });
    const notes = Array.from({ length: 30 }, (_, index) => `Topic ${index + 1}`);
    const references = Array.from({ length: 90 }, () => randomUUID());
    const update = {
      investigationId: randomUUID(), expectedVersion: 1, facts: notes, hypotheses: notes, gaps: notes, decisions: notes,
      report: { version: 1, scope: 'Compare methods', method: 'Expert interviews', partial: true,
        findings: Array.from({ length: 4 }, (_, index) => ({ text: `Finding ${index + 1}`, kind: 'expert_finding', sourceAnswerIds: references })),
        disagreements: [], recommendations: [], gaps: [], limitations: ['Partial coverage'], nextSteps: [] },
    };
    const body = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call',
      params: { name: 'update_investigation', arguments: update } });
    expect(Buffer.byteLength(body)).toBeLessThan(16 * 1024);
    const response = await handle(new Request('https://fixture.invalid/mcp', { method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body }));
    expect(response.status).toBe(200);
    expect(interaction).toHaveBeenCalledExactlyOnceWith('update_investigation', update);
  });

  it('refuses an oversized or wrongly typed body for a JWT-shaped credential without SQL or network', async () => {
    const app = createPublicMcpFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      const token = `Bearer ${jwtShape()}`;
      expect((await app.fetch(probe(token, 'x'.repeat(16 * 1024 + 1)))).status).toBe(413);
      expect((await app.fetch(new Request('https://fixture.invalid/mcp', { method: 'POST',
        headers: { authorization: token, 'content-type': 'application/json', 'content-length': String(16 * 1024 + 1) }, body: '{}' }))).status).toBe(413);
      expect((await app.fetch(new Request('https://fixture.invalid/mcp', { method: 'POST', headers: { authorization: token, 'content-type': 'text/plain' }, body: '{}' }))).status).toBe(415);
      expect((await app.fetch(new Request('https://fixture.invalid/mcp', { method: 'POST', headers: { authorization: token, 'content-type': 'application/json', 'content-encoding': 'gzip' }, body: '{}' }))).status).toBe(415);
      expect((await app.fetch(new Request('https://fixture.invalid/mcp', { method: 'POST', headers: { authorization: token, 'content-type': 'application/json', origin: 'https://attacker.example' }, body: '{}' }))).status).toBe(403);
      expect(database.query).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally { await app.close(); }
  });

  it('cancels a slow body within five seconds for a JWT-shaped credential', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const app = createPublicMcpFunction({ env: env(), now: () => new Date('2026-11-15T15:00:00Z') });
    try {
      const pending = app.fetch(new Request('https://fixture.invalid/mcp', { method: 'POST',
        headers: { authorization: `Bearer ${jwtShape()}`, 'content-type': 'application/json' },
        body: new ReadableStream({ cancel }), duplex: 'half',
      } as RequestInit & { duplex: 'half' }));
      await vi.advanceTimersByTimeAsync(5001);
      expect((await pending).status).toBe(408);
      expect(cancel).toHaveBeenCalled();
      expect(database.query).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); await app.close(); }
  });
});
