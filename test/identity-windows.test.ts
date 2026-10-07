import { describe, expect, it, vi } from 'vitest';
import path from 'node:path';
import {
  AccountRole, address, appendTransactionMessageInstructions, blockhash, compileTransaction,
  createTransactionMessage, getBase64EncodedWireTransaction,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
} from '@solana/kit';
import { findAssociatedTokenPda, getTransferCheckedInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { loadIdentityWindowConfig } from '../src/identity-windows/config.js';
import { SolanaIdentityWindowGateway } from '../src/identity-windows/solana-gateway.js';
import type { IdentityRequest } from '../src/identity-windows/gateway.js';
import type { SafeSolanaRpc } from '../src/solana/network.js';
import { loadConfig } from '../src/config.js';
import { PaymentWorker } from '../src/payments/worker.js';
import { identityComputeBudget } from '../src/identity-windows/transaction-policy.js';
import { getSetComputeUnitPriceInstruction } from '@solana-program/compute-budget';

const payer = '11111111111111111111111111111112';
const mint = '11111111111111111111111111111113';
const recipient = '11111111111111111111111111111114';
const reference = '11111111111111111111111111111115';
const hash = '11111111111111111111111111111111';
const terms: IdentityRequest = { payerWallet: payer, mint, destinationOwner: recipient,
  amount: 1000000n, reference, txBlockhash: hash, txLastValidBlockHeight: '100', txMessage: null };

async function wire(overrides: Partial<IdentityRequest> = {}, extra = false, budget: Instruction[] = []) {
  const input = { ...terms, ...overrides };
  const [source] = await findAssociatedTokenPda({ owner: address(input.payerWallet), mint: address(input.mint), tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const [destination] = await findAssociatedTokenPda({ owner: address(input.destinationOwner), mint: address(input.mint), tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const transfer = getTransferCheckedInstruction({ source, destination, mint: address(input.mint), authority: address(input.payerWallet), amount: input.amount, decimals: 6 });
  const ix = { ...transfer, accounts: [...transfer.accounts, { address: address(input.reference), role: AccountRole.READONLY }] };
  return getBase64EncodedWireTransaction(compileTransaction(appendTransactionMessageInstructions([...budget, ...(extra ? [ix, ix] : [ix])],
    setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash(input.txBlockhash!), lastValidBlockHeight: 100n },
      setTransactionMessageFeePayer(address(input.payerWallet), createTransactionMessage({ version: 'legacy' }))))));
}

describe('identity window configuration', () => {
  it.each(['IDENTITY_WINDOW_PRICE', 'IDENTITY_WINDOW_SECONDS', 'IDENTITY_WINDOW_REQUEST_TTL_SECONDS'])(
    'rejects invalid %s during application startup', key => {
      expect(() => loadConfig({ DATABASE_URL: 'postgresql://localhost/test', PAYMENTS_ENABLED: 'true',
        ASKHUMAN_TOTAL_BUDGET: '5500000', SOLANA_CLUSTER: 'devnet', SOLANA_RPC_URL: 'https://api.devnet.solana.com',
        SOLANA_PROGRAM_ID: payer, SOLANA_TEST_MINT: mint, SOLANA_FEE_RECIPIENT: recipient,
        SOLANA_AUTHORITY_KEYPAIR: path.resolve('..', 'authority.json'), [key]: '0',
      })).toThrow(key);
    },
  );
  it('uses fixed base units and validates only enabled payments', () => {
    expect(loadIdentityWindowConfig({ PAYMENTS_ENABLED: 'false', IDENTITY_WINDOW_PRICE: 'bad' })).toBeUndefined();
    expect(loadIdentityWindowConfig({ PAYMENTS_ENABLED: 'true' })).toEqual({ cluster: 'devnet', price: 1000000n, periodSeconds: 86400, requestTtlSeconds: 600 });
  });
  it('never labels unsupported networks as Devnet', () => {
    expect(() => loadIdentityWindowConfig({ PAYMENTS_ENABLED: 'true', SOLANA_CLUSTER: 'mainnet' })).toThrow('devnet or localnet');
    expect(loadIdentityWindowConfig({ PAYMENTS_ENABLED: 'true', SOLANA_CLUSTER: 'localnet' })?.cluster).toBe('localnet');
  });
  it.each([
    { IDENTITY_WINDOW_PRICE: '0' }, { IDENTITY_WINDOW_PRICE: '1.2' }, { IDENTITY_WINDOW_PRICE: '-1' },
    { IDENTITY_WINDOW_PRICE: '9223372036854775808' }, { IDENTITY_WINDOW_SECONDS: '0' },
    { IDENTITY_WINDOW_SECONDS: '31536001' }, { IDENTITY_WINDOW_REQUEST_TTL_SECONDS: 'NaN' },
    { IDENTITY_WINDOW_REQUEST_TTL_SECONDS: '86401' }, { IDENTITY_WINDOW_PUBLIC_URL: 'http://public.example' },
    { IDENTITY_WINDOW_PUBLIC_URL: 'https://user:password@public.example' },
    { IDENTITY_WINDOW_PUBLIC_URL: 'https://public.example/path' },
  ])('rejects invalid terms %j', overrides => {
    expect(() => loadIdentityWindowConfig({ PAYMENTS_ENABLED: 'true', ...overrides })).toThrow();
  });
});

describe('finalized identity transaction reader', () => {
  async function fixture(actualWire?: string, height = 90n, failed = false, budget = false) {
    const stored = await wire({}, false, budget ? [...identityComputeBudget()] : []);
    const rpc = {
      getSlot: vi.fn(() => ({ send: () => Promise.resolve(10n) })),
      getBlockHeight: vi.fn(() => ({ send: () => Promise.resolve(height) })),
      getSignaturesForAddress: vi.fn(() => ({ send: () => Promise.resolve([{ signature: 'test-signature' }]) })),
      getTransaction: vi.fn(() => ({ send: () => Promise.resolve({ transaction: [actualWire ?? stored, 'base64'], meta: { err: failed ? 'InstructionError' : null, innerInstructions: [] } }) })),
    };
    return { rpc, gateway: new SolanaIdentityWindowGateway(rpc as unknown as SafeSolanaRpc), request: { ...terms, txMessage: stored } };
  }
  it('requires finalized reads, exact message equality and preserves a late finalized payment', async () => {
    const { rpc, gateway, request } = await fixture(undefined, 101n);
    expect(await gateway.findByReference(reference, request)).toMatchObject({ status: 'found', blockhashExpired: true, payment: { finalized: true, succeeded: true, feePayer: payer, transfers: [{ amount: 1000000n }] } });
    expect(rpc.getTransaction).toHaveBeenCalledWith('test-signature', { commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0 });
    expect(rpc.getSignaturesForAddress).toHaveBeenCalledWith(reference, { commitment: 'finalized', minContextSlot: 10n, limit: 100 });
  });
  it('credits exactly the issued budget and transfer, preserving old issued requests too', async () => {
    const current = await fixture(undefined, 90n, false, true);
    expect((await current.gateway.findByReference(reference, current.request)).status).toBe('found');
    const removed = await fixture(await wire(), 90n, false, true);
    expect((await removed.gateway.findByReference(reference, removed.request)).status).toBe('absent');
    const added = await fixture(await wire({}, false, [...identityComputeBudget()]));
    expect((await added.gateway.findByReference(reference, added.request)).status).toBe('absent');
    const repriced = await fixture(await wire({}, false, [identityComputeBudget()[0], getSetComputeUnitPriceInstruction({ microLamports: 1n })]), 90n, false, true);
    expect((await repriced.gateway.findByReference(reference, repriced.request)).status).toBe('absent');
    expect((await repriced.gateway.findByReference(reference, { ...repriced.request, txMessage: await wire({}, false, [identityComputeBudget()[0], getSetComputeUnitPriceInstruction({ microLamports: 1n })]) })).status).toBe('absent');
  });
  it.each([
    { amount: 1000001n }, { mint: recipient }, { destinationOwner: mint }, { payerWallet: reference },
    { reference: recipient }, { txBlockhash: payer },
  ])('never credits changed terms %#', async overrides => {
    const { gateway, request } = await fixture(await wire(overrides));
    expect(await gateway.findByReference(reference, request)).toEqual({ status: 'absent', blockhashExpired: false });
  });
  it('rejects added instructions and stored transaction tampering', async () => {
    const extra = await fixture(await wire({}, true));
    expect((await extra.gateway.findByReference(reference, extra.request)).status).toBe('absent');
    const valid = await fixture();
    expect((await valid.gateway.findByReference(reference, { ...valid.request, txMessage: await wire({ amount: 1n }) })).status).toBe('absent');
  });
  it('observes failure without opening a window and fails closed on missing metadata', async () => {
    const failed = await fixture(undefined, 90n, true);
    expect(await failed.gateway.findByReference(reference, failed.request)).toMatchObject({ status: 'found', payment: { succeeded: false } });
    const missing = await fixture();
    missing.rpc.getTransaction.mockImplementation(() => ({ send: () => Promise.resolve(null as never) }));
    await expect(missing.gateway.findByReference(reference, missing.request)).rejects.toThrow('UNAVAILABLE');
  });
});

describe('identity polling in the existing worker', () => {
  it('checks identity every five seconds and keeps paid recovery running after an identity failure', async () => {
    vi.useFakeTimers();
    const paid = { runBatch: vi.fn(() => Promise.resolve()) };
    const identity = { runBatch: vi.fn(() => Promise.reject(new Error('RPC unavailable'))) };
    const telemetry = vi.fn();
    const worker = new PaymentWorker(paid, telemetry, 1000, identity);
    try {
      worker.start(); await vi.advanceTimersByTimeAsync(0);
      expect(identity.runBatch).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(4999);
      expect(identity.runBatch).toHaveBeenCalledTimes(1);
      expect(paid.runBatch).toHaveBeenCalledTimes(5);
      await vi.advanceTimersByTimeAsync(1);
      expect(identity.runBatch).toHaveBeenCalledTimes(2);
      expect(telemetry).toHaveBeenCalledWith({ stage: 'worker_failed', code: 'PAYMENT_BATCH_FAILED' });
    } finally { await worker.stop(); vi.useRealTimers(); }
  });
});
