import { describe, expect, it } from 'vitest';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { loadPaymentConfig } from '../src/payments/config.js';
import { splitFund } from '../src/payments/split.js';
import vectors from '../programs/askhuman_escrow/tests/vectors/payment-splits.json' with { type: 'json' };
const wallet = '11111111111111111111111111111112';
const environment = {
  DATABASE_URL: 'postgresql://localhost/test',
  PAYMENTS_ENABLED: 'true',
  ASKHUMAN_TOTAL_BUDGET: '5500000',
  SOLANA_CLUSTER: 'devnet',
  SOLANA_RPC_URL: 'https://api.devnet.solana.com',
  SOLANA_PROGRAM_ID: wallet,
  SOLANA_TEST_MINT: wallet,
  SOLANA_FEE_RECIPIENT: wallet,
  SOLANA_AUTHORITY_KEYPAIR: path.resolve(process.cwd(), '..', 'authority.json'),
};
describe('payment configuration', () => {
  it('preserves disabled mode and rejects ambiguous enablement', () => {
    expect(
      loadConfig({ DATABASE_URL: environment.DATABASE_URL }).payments,
    ).toBeUndefined();
    expect(
      loadPaymentConfig({
        PAYMENTS_ENABLED: 'false',
        SOLANA_CLUSTER: 'mainnet',
      }),
    ).toBeUndefined();
    expect(() => loadPaymentConfig({ PAYMENTS_ENABLED: '1' })).toThrow(
      'PAYMENTS_ENABLED',
    );
  });
  it('loads fixed-point amounts and the two clocks', () => {
    expect(loadPaymentConfig(environment)).toMatchObject({
      fundAmount: 5000000n,
      feeAmount: 500000n,
      maxDispatchAttempts: 2,
      responseTimeoutMs: 900000,
      depositWindowMs: 120000,
      settleGraceMs: 300000,
    });
  });
  it.each([
    'SOLANA_RPC_URL',
    'SOLANA_CLUSTER',
    'SOLANA_PROGRAM_ID',
    'SOLANA_TEST_MINT',
    'SOLANA_FEE_RECIPIENT',
    'ASKHUMAN_TOTAL_BUDGET',
    'SOLANA_AUTHORITY_KEYPAIR',
  ])('requires %s', (key) => {
    expect(() => loadPaymentConfig({ ...environment, [key]: '' })).toThrow(key);
  });
  it.each([
    { SOLANA_CLUSTER: 'mainnet' },
    { SOLANA_TEST_MINT: 'invalid' },
    { PAYMENT_FUND_AMOUNT: '0' },
    { PAYMENT_FEE_AMOUNT: '-1' },
    { PAYMENT_FUND_AMOUNT: '1.2' },
    { PAYMENT_MAX_DISPATCH_ATTEMPTS: '0' },
    { PAYMENT_RESPONSE_TIMEOUT_SECONDS: '86400' },
    { PAYMENT_FUND_AMOUNT: '9223372036854775808' },
    { SOLANA_AUTHORITY_KEYPAIR: path.resolve('buyer.json') },
    { SOLANA_CLUSTER: 'localnet', SOLANA_RPC_URL: 'https://remote.example' },
  ])('rejects unsafe configuration %j', (override) => {
    expect(() => loadPaymentConfig({ ...environment, ...override })).toThrow();
  });
});
describe('shared largest-remainder vectors', () => {
  it.each(vectors)('conserves $fund for $wallets', (vector) => {
    const result = splitFund(BigInt(vector.fund), vector.wallets);
    expect(result.map((item) => item.amount.toString())).toEqual(
      vector.amounts,
    );
    expect(result.map((item) => item.wallet)).toEqual(vector.wallets);
    expect(result.reduce((sum, item) => sum + item.amount, 0n)).toBe(
      BigInt(vector.fund),
    );
  });
  it('rejects duplicate, empty, excessive and underfunded beneficiaries', () => {
    for (const wallets of [
      [],
      [wallet, wallet],
      [wallet, wallet, wallet, wallet],
    ])
      expect(() => splitFund(5n, wallets)).toThrow();
    expect(() => splitFund(0n, [wallet])).toThrow();
  });
});
