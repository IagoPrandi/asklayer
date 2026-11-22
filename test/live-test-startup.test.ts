import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ apiRunning: false, reused: false, mismatch: false, tunnelFailure: false, webhook: vi.fn(), writes: vi.fn(), commands: [] as { command: string; args: string[]; killed: boolean }[] }));
const buyerAddress = 'ER6yt8ZtiEQ6R3YLiag3SqdG55gz5AkTqc8M3SXjfTT4';
const authorityAddress = '6RJhQLrAoLcY5aUFbRnWkbDA1RWrA4FGb1LhoNyf3XiT';
vi.mock('node:fs/promises', () => ({ access: vi.fn(), readFile: vi.fn(() => Promise.resolve('[mcp_servers.askhuman]\ncwd = "."\n')), writeFile: state.writes }));
vi.mock('node:child_process', async () => {
  const { promisify } = await import('node:util');
  return {
    execFile: Object.defineProperty(vi.fn(), promisify.custom, { value: () => Promise.resolve({ stdout: JSON.stringify({ enabled: true, transport: { type: 'stdio', command: 'node', args: ['dist/mcp/stdio.js'], cwd: process.cwd(), env: null } }) }) }),
    spawn: (command: string, args: string[]) => {
      const record = { command, args, killed: false };
      state.commands.push(record);
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), exitCode: null as number | null, kill: () => { record.killed = true; child.exitCode = 0; child.emit('exit', 0); return true; } });
      queueMicrotask(() => {
        if (args.includes('dist/server.js')) state.apiRunning = true;
        else if (args.includes('tunnel')) {
          if (state.tunnelFailure) { child.exitCode = 1; child.emit('exit', 1); }
          else child.stderr.write('Tunnel ready: https://test-launcher.trycloudflare.com\n');
        } else { child.exitCode = 0; child.stdout.end(); child.stderr.end(); child.emit('exit', 0); }
      });
      return child;
    },
  };
});
vi.mock('../src/solana/buyer.js', () => ({
  SolanaBuyer: { create: vi.fn(() => Promise.resolve({ wallet: buyerAddress, config: { mint: '2xy2tb2P9t5EYFfqKgdRwCxisj5GMN6wuT7T4LmZAW37' }, rpc: { getBalance: () => ({ send: () => Promise.resolve({ value: 1000000000n }) }) } })) },
  loadBuyerKeypair: vi.fn(() => Promise.resolve({ address: authorityAddress })),
}));
vi.mock('../src/solana/escrow-client.js', () => ({ configAddress: vi.fn(), readConfig: vi.fn(() => Promise.resolve({ authority: authorityAddress })) }));
vi.mock('@solana-program/token', () => ({ TOKEN_PROGRAM_ADDRESS: 'token-program', findAssociatedTokenPda: vi.fn(() => Promise.resolve(['ata'])), fetchMaybeToken: vi.fn(() => Promise.resolve({ exists: true, programAddress: 'token-program', data: { owner: buyerAddress, mint: '2xy2tb2P9t5EYFfqKgdRwCxisj5GMN6wuT7T4LmZAW37', amount: 100000000n } })) }));
vi.mock('../src/telegram/client.js', () => ({ TelegramClient: class { setWebhook = state.webhook; } }));
vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({ Client: class {
  connect = vi.fn(); close = vi.fn();
  listTools = vi.fn(() => Promise.resolve({ tools: ['ask_expert', 'create_investigation', 'end_session', 'get_answer', 'get_answer_feedback', 'get_consultation_context', 'get_investigation', 'get_investigation_history', 'get_session', 'record_answer_feedback', 'wait_for_answer', 'share_answer_feedback', 'start_session', 'stop_responses', 'update_investigation'].map(name => ({ name })) }));
} }));
vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({ StdioClientTransport: class {} }));

import { runLiveTest } from '../scripts/live-test.js';

beforeEach(() => {
  state.apiRunning = false; state.reused = false; state.mismatch = false; state.tunnelFailure = false; state.commands.length = 0;
  state.webhook.mockReset(); state.writes.mockReset();
  const env = {
    PAYMENTS_ENABLED: 'true', SOLANA_CLUSTER: 'devnet', SOLANA_RPC_URL: 'https://api.devnet.solana.com', SOLANA_PROGRAM_ID: '8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K',
    SOLANA_TEST_MINT: '2xy2tb2P9t5EYFfqKgdRwCxisj5GMN6wuT7T4LmZAW37', SOLANA_FEE_RECIPIENT: '2PhztEC3iVRpqg2HQw3vBEoxXWNuj3bVrjrMpvio4rDT', SOLANA_AUTHORITY_KEYPAIR: path.join(tmpdir(), 'authority.json'),
    ASKHUMAN_TOTAL_BUDGET: '11000000', TELEGRAM_BOT_TOKEN: '123:valid-test-token', TELEGRAM_WEBHOOK_SECRET: 'valid-test-secret', POSTGRES_DB: 'askhuman', POSTGRES_PORT: '55432',
    DATABASE_URL: 'postgresql://user:password@localhost:55432/askhuman', PORT: '3000', ASKHUMAN_API_URL: 'http://127.0.0.1:3000', npm_execpath: '/npm-cli.js',
  };
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  vi.stubEnv('ASKHUMAN_MAX_SPEND_PER_CALL', undefined);
  vi.spyOn(console, 'log').mockImplementation((message: string) => {
    if (message.startsWith('Live environment ready.')) process.emit('SIGINT');
  });
  vi.stubGlobal('fetch', vi.fn((input: string) => {
    const url = new URL(input);
    if (url.hostname.endsWith('trycloudflare.com')) return Promise.resolve(new Response(null, { status: url.pathname === '/health' ? 404 : 401 }));
    if (url.pathname === '/health') {
      if (!state.apiRunning && !state.reused) return Promise.reject(new Error('refused', { cause: { code: 'ECONNREFUSED' } }));
      return Promise.resolve(Response.json({ status: 'ok' }));
    }
    return Promise.resolve(Response.json({ paymentsEnabled: true, buyerWallet: buyerAddress, budget: { totalAmount: state.mismatch ? '5500000' : '11000000', spentAmount: '0', reservedAmount: '0', availableAmount: '11000000', overcommitted: false, reconciliationRequired: false }, sessions: [], experts: [],
      pricing: { fundAmount: '5000000', feeAmount: '500000', totalAmount: '5500000', decimals: 6, unit: 'paid_round', currency: 'devnet_test_token', fixed: true },
      timing: { responseWindowSeconds: 900, maxDispatchAttempts: 2, depositWindowSeconds: 120, settleGraceSeconds: 300, humanPollSeconds: 30, settlementPollSeconds: 5 },
      solCosts: { includedInTokenBudget: false, description: 'Separate SOL costs', escrowRentLamports: null, vaultRentLamports: null, networkFeeLamports: null },
    }));
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('live startup lifecycle', () => {
  it('prepares the environment, registers only the verified webhook and stops owned services on interrupt', async () => {
    const signalsBefore = process.listenerCount('SIGTERM');
    await runLiveTest([]);
    expect(state.commands.some(command => command.args.includes('src/db/migrate.ts'))).toBe(true);
    expect(state.commands.some(command => command.args.includes('src/db/seed.ts'))).toBe(true);
    expect(state.webhook).toHaveBeenCalledExactlyOnceWith('https://test-launcher.trycloudflare.com/telegram/webhook', 'valid-test-secret');
    expect(state.commands.filter(command => command.args.includes('tunnel') || command.args.includes('dist/server.js')).every(command => command.killed)).toBe(true);
    expect(state.commands.some(command => command.args.includes('bootstrap') || command.args.includes('down'))).toBe(false);
    expect(state.writes.mock.calls.every((call: unknown[]) => String(call[0]).endsWith('config.toml'))).toBe(true);
    expect(process.listenerCount('SIGTERM')).toBe(signalsBefore);
  });

  it('preserves a reused API and changes no webhook when its authorization differs', async () => {
    state.reused = true; state.mismatch = true;
    await expect(runLiveTest([])).rejects.toThrow('configuration differs');
    expect(state.commands.some(command => command.args.includes('dist/server.js'))).toBe(false);
    expect(state.webhook).not.toHaveBeenCalled();
  });

  it('cleans its API after tunnel failure and never registers an unverified endpoint', async () => {
    state.tunnelFailure = true;
    await expect(runLiveTest([])).rejects.toThrow('Cloudflare tunnel exited');
    expect(state.webhook).not.toHaveBeenCalled();
    expect(state.commands.find(command => command.args.includes('dist/server.js'))?.killed).toBe(true);
  });

  it('preflight leaves services, files, webhook and financial authorization unchanged', async () => {
    state.reused = true;
    await runLiveTest(['--check']);
    expect(state.commands.every(command => command.args.includes('--version') || command.args.includes('version'))).toBe(true);
    expect(state.writes).not.toHaveBeenCalled();
    expect(state.webhook).not.toHaveBeenCalled();
    expect(process.env.ASKHUMAN_TOTAL_BUDGET).toBe('11000000');
  });
});
