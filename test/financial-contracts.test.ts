import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONTRACT_VERSION, commandSchema, publicReceipt, quoteDigest, type FinancialCommand, type FinancialReceipt, type Operation, type UnsignedCommand } from '../src/financial/contracts/schema.js';
import { OfflineContractBoundary } from '../src/financial/contracts/offline-boundary.js';
import { FinancialError, type WalletProvider, type FiatRailProvider, type FeeSponsor, type PaymentAuthorizer, type ChainEscrow } from '../src/financial/contracts/providers.js';
import { DEVNET_GENESIS_HASH } from '../src/solana/network.js';
import { loadPaymentConfig } from '../src/payments/config.js';
import { loadIdentityWindowConfig } from '../src/identity-windows/config.js';
import { resolveBilling } from '../src/preferences/domain.js';

const id = '12345678-1234-4234-8234-123456789012';
const another = '12345678-1234-4234-8234-123456789013';
const wallet = '11111111111111111111111111111112';
const otherWallet = '11111111111111111111111111111113';
const config = { network: 'devnet' as const, genesisHash: DEVNET_GENESIS_HASH, mint: wallet, program: wallet };
const now = Date.parse('2026-10-24T12:00:00Z');
const common = { version: CONTRACT_VERSION, request_id: id, wallet_owner_id: id,
  network: 'devnet' as const, genesis_hash: DEVNET_GENESIS_HASH, expires_at: '2026-10-24T12:05:00Z' };
const token = { mint: wallet, decimals: 6 as const, amount: '5000000' };
const quoted = { call_id: id, round: 1, buyer_wallet: wallet, expert_wallet: otherWallet,
  fee_wallet: wallet, token, fee_amount: '500000', program: wallet,
  deadline: '2026-10-24T13:00:00Z', privacy_inspection_id: id, policy_version: 'per-operation.v1' as const };
const fiat = { currency: 'BRL' as const, minor: '3000' };

const terms = [
  { ...common, operation: 'wallet.create', account_ref: id, control_model: 'user_owned' },
  { ...common, ...quoted, operation: 'wallet.sign', wallet_ref: id, authorization_ref: id, transaction_digest: 'a'.repeat(64) },
  { ...common, operation: 'payin', fiat, token, owner_wallet: wallet, account_ref: id, provider_quote_ref: id },
  { ...common, operation: 'payout', fiat, token, owner_wallet: wallet, beneficiary_ref: id, refund_wallet: wallet, provider_quote_ref: id, authorization_ref: id },
  { ...common, ...quoted, operation: 'authorize', approval_ref: id, transaction_digest: 'a'.repeat(64) },
  { ...common, ...quoted, operation: 'sponsor', transaction_digest: 'a'.repeat(64), authorization_ref: id, max_fee_lamports: '5000', max_rent_lamports: '2039280' },
  { ...common, ...quoted, operation: 'escrow', authorization_ref: id, escrow_ref: id },
  { ...common, ...quoted, operation: 'settle', escrow_ref: id, answer_ref: id },
  { ...common, ...quoted, operation: 'refund', escrow_ref: id, refund_wallet: wallet, refund_amount: '5500000' },
  { ...common, operation: 'reconcile', target_request_id: another, target_operation: 'payin', provider_ref: id },
] as const;
function signTerms(value: object): FinancialCommand {
  const quote_digest = quoteDigest(value as UnsignedCommand);
  return commandSchema.parse({ ...value, quote_digest });
}
const commands = terms.map(signTerms);
const command = commands[2]!;
function receipt(input: FinancialCommand): FinancialReceipt {
  return { version: CONTRACT_VERSION, request_id: input.request_id,
    operation: input.operation, provider_ref: id, status: 'confirmed', evidence_ref: id };
}
function boundary() { return new OfflineContractBoundary(config, () => now); }
const success = (input: FinancialCommand) => Promise.resolve(receipt(input));
afterEach(() => vi.unstubAllGlobals());

describe('financial.v1 offline provider boundaries', () => {
  it.each(commands.map(value => [value.operation, value] as const))('%s accepts exact terms, coalesces concurrent requests and rejects PII', async (_operation, input) => {
    const network = vi.fn(() => { throw new Error('Network forbidden'); });
    vi.stubGlobal('fetch', network);
    const handler = vi.fn(success);
    const harness = boundary();
    const results = await Promise.all([harness.execute(input, handler), harness.execute({ ...input }, handler)]);
    expect(results).toEqual([receipt(input), receipt(input)]);
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(boundary().execute({ ...input, name: 'Private Name' }, handler)).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
    expect(handler).toHaveBeenCalledTimes(1);
    expect(network).not.toHaveBeenCalled();
  });

  it('implements all five provider interfaces with offline adapters', async () => {
    const walletProvider: WalletProvider = { create: success, sign: success };
    const fiatProvider: FiatRailProvider = { payin: success, payout: success, reconcile: success };
    const sponsor: FeeSponsor = { sponsor: success };
    const authorizer: PaymentAuthorizer = { authorize: success };
    const escrow: ChainEscrow = { escrow: success, settle: success, refund: success, reconcile: success };
    const adapters = { 'wallet.create': walletProvider.create, 'wallet.sign': walletProvider.sign,
      payin: fiatProvider.payin, payout: fiatProvider.payout, sponsor: sponsor.sponsor,
      authorize: authorizer.authorize, escrow: escrow.escrow, settle: escrow.settle,
      refund: escrow.refund, reconcile: escrow.reconcile };
    expect(Object.keys(adapters).sort()).toEqual(commands.map(value => value.operation).sort());
    for (const input of commands) {
      // Dispatch is synthetic; the schemas exercise each adapter's actual contract.
      const adapter = adapters[input.operation] as (value: FinancialCommand, signal: AbortSignal) => Promise<FinancialReceipt>;
      expect(await boundary().execute(input, adapter)).toEqual(receipt(input));
    }
  });

  it('rejects changed terms on a claimed key, including a different operation', async () => {
    const harness = boundary();
    const handler = vi.fn(success);
    await harness.execute(command, handler);
    await expect(harness.execute(signTerms({ ...terms[2], fiat: { currency: 'BRL', minor: '3001' } }), handler))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    await expect(harness.execute(commands[3], handler)).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
    expect(handler).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ ...command, version: 'financial.v2' }, 'INVALID_PAYLOAD'],
    [{ ...command, network: 'mainnet-beta' }, 'NETWORK_MISMATCH'],
    [{ ...command, genesis_hash: wallet }, 'NETWORK_MISMATCH'],
    [{ ...command, token: { ...token, mint: otherWallet } }, 'ASSET_MISMATCH'],
    [{ ...commands[4], program: otherWallet }, 'ASSET_MISMATCH'],
    [{ ...command, fiat: { ...fiat, currency: 'USD' } }, 'INVALID_PAYLOAD'],
    [{ ...command, fiat: { ...fiat, minor: 30.25 } }, 'INVALID_PAYLOAD'],
    [{ ...command, token: { ...token, decimals: 9 } }, 'INVALID_PAYLOAD'],
    [{ ...command, fiat: { ...fiat, account: 'private bank account' } }, 'INVALID_PAYLOAD'],
    [{ ...command, wallet_owner_id: 'private@example.com' }, 'INVALID_PAYLOAD'],
    [{ ...command, quote_digest: 'a'.repeat(64) }, 'DIGEST_MISMATCH'],
    [signTerms({ ...terms[2], expires_at: '2026-10-24T12:00:00Z' }), 'QUOTE_EXPIRED'],
    [signTerms({ ...terms[8], refund_wallet: otherWallet }), 'INVALID_PAYLOAD'],
    [signTerms({ ...terms[8], refund_amount: '5500001' }), 'INVALID_PAYLOAD'],
    [signTerms({ ...terms[4], deadline: common.expires_at }), 'INVALID_PAYLOAD'],
  ])('rejects unsafe input before adapter dispatch (%s)', async (input, code) => {
    const handler = vi.fn(success);
    await expect(boundary().execute(input, handler)).rejects.toMatchObject({ code });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(['1.2', '-1', '01', '1e6', '', '0', '9223372036854775808', '9'.repeat(100)])('rejects invalid amount %s without throwing from schema parsing', value => {
    expect(commandSchema.safeParse({ ...command, token: { ...token, amount: value } }).success).toBe(false);
  });

  it('binds digest to all terms and ignores JSON key order', () => {
    const original = terms[2];
    expect(quoteDigest(original)).toBe(quoteDigest({ ...original, fiat: { minor: '3000', currency: 'BRL' } }));
    for (const changed of [{ wallet_owner_id: another }, { request_id: another }, { owner_wallet: otherWallet },
      { expires_at: '2026-10-24T12:04:00Z' }, { network: 'mainnet-beta' }])
      expect(quoteDigest({ ...original, ...changed } as UnsignedCommand)).not.toBe(quoteDigest(original));
  });

  it('bounds timeouts, aborts and never repeats an uncertain side effect', async () => {
    const harness = boundary();
    let signal: AbortSignal | undefined;
    const handler = vi.fn((_input: FinancialCommand, observed: AbortSignal) => {
      signal = observed;
      return new Promise<never>(() => {});
    });
    await expect(harness.execute(command, handler, 5)).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(signal?.aborted).toBe(true);
    await expect(harness.execute(command, handler, 5)).rejects.toMatchObject({ code: 'TIMEOUT' });
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(boundary().execute(command, handler, 0)).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('does not promote pending/unknown, even on replay', async () => {
    for (const status of ['pending', 'unknown'] as const) {
      const harness = boundary();
      const handler = vi.fn(() => Promise.resolve({ ...receipt(command), status }));
      expect((await harness.execute(command, handler)).status).toBe(status);
      expect((await harness.execute(command, handler)).status).toBe(status);
      expect(handler).toHaveBeenCalledTimes(1);
    }
  });

  it('replays a prior receipt after expiry and isolates it from caller or adapter mutation', async () => {
    let clock = now;
    const harness = new OfflineContractBoundary(config, () => clock);
    const handler = vi.fn((input: FinancialCommand) => {
      const result = receipt(input);
      input.request_id = another;
      return Promise.resolve(result);
    });
    const first = await harness.execute(command, handler);
    first.status = 'unknown';
    clock += 3600_000;
    expect((await harness.execute(command, handler)).status).toBe('confirmed');
    expect(handler).toHaveBeenCalledTimes(1);
    await expect(harness.execute(signTerms({ ...terms[2], request_id: another }), handler))
      .rejects.toMatchObject({ code: 'QUOTE_EXPIRED' });
  });

  it.each([
    { request_id: another }, { operation: 'settle' as Operation }, { status: 'completed' },
    { evidence_ref: undefined }, { email: 'private@example.com' },
  ])('rejects invalid/cross-request provider receipts', async changed => {
    await expect(boundary().execute(command, () => Promise.resolve({ ...receipt(command), ...changed })))
      .rejects.toMatchObject({ code: 'INVALID_PROVIDER_RESPONSE' });
  });

  it('redacts untyped upstream errors, preserves typed denials and strips private references from the projection', async () => {
    await expect(boundary().execute(command, () => Promise.reject(new Error('secret provider token'))))
      .rejects.toThrow('PROVIDER_UNAVAILABLE');
    await expect(boundary().execute(command, () => Promise.reject(new FinancialError('AUTHORIZATION_DENIED'))))
      .rejects.toMatchObject({ code: 'AUTHORIZATION_DENIED' });
    expect(publicReceipt(receipt(command))).toEqual({ version: CONTRACT_VERSION, request_id: id, operation: 'payin', status: 'confirmed' });
  });

  it('rejects non-sandbox initialization without changing legacy disabled/free mode', () => {
    expect(() => new OfflineContractBoundary({ ...config, network: 'mainnet-beta' as 'devnet' })).toThrow('NETWORK_MISMATCH');
    expect(() => new OfflineContractBoundary({ ...config, genesisHash: wallet })).toThrow('NETWORK_MISMATCH');
    expect(loadPaymentConfig({ PAYMENTS_ENABLED: 'false', SOLANA_CLUSTER: 'mainnet-beta' })).toBeUndefined();
    expect(loadIdentityWindowConfig({ PAYMENTS_ENABLED: 'false' })).toBeUndefined();
    expect(resolveBilling(false, { charges: true, walletAddress: null, identityDisclosure: 'hidden',
      identityWindowExpiresAt: null, contact: null }, null)).toEqual({ mode: 'free', reason: 'payments_disabled', source: 'platform' });
  });
});
