import { createServer, type Server } from 'node:http';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, describe, expect, it } from 'vitest';
import { redact, updateMcpCwd, validateLiveEnvironment, webhookProxy } from '../scripts/live-test.js';

const servers: Server[] = [];
async function listen(server: Server) {
  servers.push(server);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing TCP address');
  return `http://127.0.0.1:${address.port}`;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map(server => new Promise<void>((resolve, reject) => {
    server.closeAllConnections();
    server.close(error => error ? reject(error) : resolve());
  })));
});

describe('live test launcher boundaries', () => {
  it('exposes only authenticated Telegram POSTs and preserves Reply payloads and headers', async () => {
    const received: { path?: string; secret?: string; body: string }[] = [];
    const upstream = await listen(createServer((req, res) => {
      let body = '';
      req.on('data', (chunk: Buffer) => { body += chunk.toString(); });
      req.on('end', () => {
        received.push({ path: req.url ?? '', secret: req.headers['x-telegram-bot-api-secret-token'] as string, body });
        res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      });
    }));
    const ingress = await listen(webhookProxy(upstream, 'valid-test-webhook-secret'));
    for (const route of ['/health', '/mcp', '/calls', '/sessions', '/internal/identity-window-ingress', '/telegram/webhook?extra=1', '//telegram/webhook']) {
      expect((await fetch(ingress + route, { method: 'POST' })).status).toBe(404);
    }
    expect((await fetch(ingress + '/telegram/webhook')).status).toBe(404);
    for (const token of ['', 'wrong-secret']) {
      expect((await fetch(ingress + '/telegram/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': token } })).status).toBe(401);
    }
    expect(received).toHaveLength(0);
    const body = JSON.stringify({ update_id: 42, message: { text: 'Human answer', reply_to_message: { message_id: 7 } } });
    const response = await fetch(ingress + '/telegram/webhook', { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': 'valid-test-webhook-secret' }, body });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(received).toEqual([{ path: '/telegram/webhook', secret: 'valid-test-webhook-secret', body }]);
  });

  it('exposes only exact identity payment paths and the SVG icon query, without requiring the webhook secret', async () => {
    const seen: string[] = [];
    const target = await listen(createServer((req, res) => { seen.push(`${req.method} ${req.url}`); req.resume(); req.on('end', () => res.writeHead(200).end('{}')); }));
    const ingress = await listen(webhookProxy(target, 'test-secret'));
    const id = '12345678-1234-1234-1234-123456789abc';
    const path = `/identity-windows/pay/${id}`;
    for (const method of ['GET', 'POST', 'OPTIONS']) expect((await fetch(ingress + path, { method })).status).toBe(200);
    expect((await fetch(`${ingress}${path}?icon=1`)).status).toBe(200);
    for (const suffix of ['/extra', '?account=wallet', '?icon=2', '?icon=1&extra=1', '/', '/../../calls'])
      expect((await fetch(`${ingress}${path}${suffix}`)).status).toBe(404);
    expect((await fetch(`${ingress}${path}`, { method: 'PUT' })).status).toBe(404);
    expect((await fetch(`${ingress}/identity-windows/pay/guess`)).status).toBe(404);
    expect(seen).toHaveLength(4);
  });

  it('reports upstream failure instead of acknowledging a lost answer', async () => {
    const dead = createServer();
    const target = await listen(dead);
    await new Promise<void>(resolve => dead.close(() => resolve()));
    servers.splice(servers.indexOf(dead), 1);
    const ingress = await listen(webhookProxy(target, 'test-secret'));
    expect((await fetch(ingress + '/telegram/webhook', { method: 'POST', headers: { 'x-telegram-bot-api-secret-token': 'test-secret' } })).status).toBe(502);
  });
  it('exposes only GET checkout pages, status and the one bundled asset', async () => {
    const target = await listen(createServer((req, res) => { req.resume(); req.on('end', () => res.writeHead(200).end('checkout')); }));
    const ingress = await listen(webhookProxy(target, 'test-secret'));
    const page = '/identity-windows/checkout/12345678-1234-1234-1234-123456789abc';
    for (const path of [page, page + '/status', '/identity-windows/checkout.js']) {
      expect((await fetch(ingress + path)).status).toBe(200);
      expect((await fetch(ingress + path, { method: 'POST' })).status).toBe(404);
    }
    for (const path of [page + '/extra', page + '?extra=1', '/identity-windows/checkout/guess', '/identity-windows/checkout.js.map', '/identity-windows/checkout.css'])
      expect((await fetch(ingress + path)).status).toBe(404);
  });

  it('repairs only the AskHuman working directory and preserves payment approval settings', () => {
    const original = '[mcp_servers.other]\ncwd = "/other"\n[mcp_servers.askhuman]\ncwd = "."\ndefault_tools_approval_mode = "writes"\n[mcp_servers.askhuman.tools.get_answer]\napproval_mode = "prompt"\n';
    const fixed = updateMcpCwd(original, 'C:\\Users\\Demo\\Project');
    expect(fixed).toBe(original.replace('cwd = "."', 'cwd = "C:/Users/Demo/Project"'));
    expect(updateMcpCwd(fixed, 'C:\\Users\\Demo\\Project')).toBe(fixed);
    expect(() => updateMcpCwd('[mcp_servers.other]\ncwd = "."\n', '/project')).toThrow('Missing askhuman cwd');
  });

  it('redacts complete credentials and nested URL secrets, even with malformed configuration', () => {
    const env = { SOLANA_RPC_URL: 'https://rpc.example/?api-key=secret-api-key', DATABASE_URL: 'postgresql://user:secret-password@localhost/db', TELEGRAM_BOT_TOKEN: '123:secret-token' };
    const output = redact(`${env.SOLANA_RPC_URL} ${env.DATABASE_URL} secret-api-key secret-password 123:secret-token`, env);
    expect(output).not.toMatch(/secret-api-key|secret-password|secret-token/);
    expect(redact('invalid-url', { SOLANA_RPC_URL: 'invalid-url' })).toBe('[REDACTED]');
  });

  it('rejects remote databases, mainnet, and mismatched local database ports', () => {
    const env: NodeJS.ProcessEnv = {
      PAYMENTS_ENABLED: 'true', SOLANA_CLUSTER: 'devnet', SOLANA_RPC_URL: 'https://api.devnet.solana.com',
      SOLANA_PROGRAM_ID: '8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K', SOLANA_TEST_MINT: '2xy2tb2P9t5EYFfqKgdRwCxisj5GMN6wuT7T4LmZAW37',
      SOLANA_FEE_RECIPIENT: '2PhztEC3iVRpqg2HQw3vBEoxXWNuj3bVrjrMpvio4rDT', SOLANA_AUTHORITY_KEYPAIR: path.join(tmpdir(), 'authority.json'), ASKHUMAN_TOTAL_BUDGET: '11000000',
      TELEGRAM_BOT_TOKEN: '123:valid-test-token', TELEGRAM_WEBHOOK_SECRET: 'valid-test-secret', POSTGRES_DB: 'askhuman', POSTGRES_PORT: '55432',
      DATABASE_URL: 'postgresql://user:password@localhost:55432/askhuman',
    };
    expect(validateLiveEnvironment(env).host).toBe('127.0.0.1');
    expect(() => validateLiveEnvironment({ ...env, DATABASE_URL: 'postgresql://user:password@remote:55432/askhuman' })).toThrow('loopback');
    expect(() => validateLiveEnvironment({ ...env, POSTGRES_PORT: '5432' })).toThrow('POSTGRES_PORT');
    expect(() => validateLiveEnvironment({ ...env, SOLANA_CLUSTER: 'mainnet' })).toThrow('devnet');
  });
});
