import { isAddress } from '@solana/kit';
import path from 'node:path';
export interface PaymentConfig {
  totalBudget: bigint;
  budgetScope: string;
  fundAmount: bigint;
  feeAmount: bigint;
  responseTimeoutMs: number;
  depositWindowMs: number;
  maxDispatchAttempts: number;
  settleGraceMs: number;
  maxSettleAttempts: number;
  retryBackoffMs: number;
}
const MAX_AMOUNT = 9_223_372_036_854_775_807n;
export function loadPaymentConfig(
  env: NodeJS.ProcessEnv,
): PaymentConfig | undefined {
  const enabled = env.PAYMENTS_ENABLED ?? 'false';
  if (enabled !== 'true' && enabled !== 'false')
    throw new Error('PAYMENTS_ENABLED must be true or false');
  if (enabled === 'false') return undefined;
  if (env.ASKHUMAN_MAX_SPEND_PER_CALL !== undefined)
    throw new Error('ASKHUMAN_MAX_SPEND_PER_CALL has been replaced by ASKHUMAN_TOTAL_BUDGET; migrate the configured authorization explicitly');
  for (const name of [
    'SOLANA_RPC_URL',
    'SOLANA_CLUSTER',
    'SOLANA_PROGRAM_ID',
    'SOLANA_TEST_MINT',
    'SOLANA_AUTHORITY_KEYPAIR',
    'SOLANA_FEE_RECIPIENT',
    'ASKHUMAN_TOTAL_BUDGET',
  ]) {
    if (!env[name]?.trim())
      throw new Error(`${name} is required when payments are enabled`);
  }
  if (!['devnet', 'localnet'].includes(env.SOLANA_CLUSTER!))
    throw new Error('Payments require devnet or localnet');
  const rpc = new URL(env.SOLANA_RPC_URL!);
  if (!['http:', 'https:'].includes(rpc.protocol))
    throw new Error('SOLANA_RPC_URL must use HTTP(S)');
  if (
    env.SOLANA_CLUSTER === 'localnet' &&
    !['localhost', '127.0.0.1', '[::1]'].includes(rpc.hostname)
  )
    throw new Error('Localnet requires a loopback RPC');
  for (const name of [
    'SOLANA_PROGRAM_ID',
    'SOLANA_TEST_MINT',
    'SOLANA_FEE_RECIPIENT',
  ]) {
    if (!isAddress(env[name]!))
      throw new Error(`${name} must be a 32-byte base58 address`);
  }
  const keyPath = path.resolve(env.SOLANA_AUTHORITY_KEYPAIR!);
  const relative = path.relative(process.cwd(), keyPath);
  if (
    !path.isAbsolute(env.SOLANA_AUTHORITY_KEYPAIR!) ||
    !(
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    )
  ) {
    throw new Error(
      'SOLANA_AUTHORITY_KEYPAIR must be an absolute path outside the repository',
    );
  }
  function amount(
    name: string,
    defaultValue: string,
    positive: boolean,
  ): bigint {
    const value = env[name] ?? defaultValue;
    if (!/^\d+$/.test(value))
      throw new Error(`${name} must contain integer base units`);
    const parsed = BigInt(value);
    if (parsed > MAX_AMOUNT || parsed < (positive ? 1n : 0n))
      throw new Error(`${name} is out of range`);
    return parsed;
  }
  function integer(name: string, defaultValue: number, max: number): number {
    const value = Number(env[name] ?? defaultValue);
    if (!Number.isSafeInteger(value) || value < 1 || value > max)
      throw new Error(`${name} is out of range`);
    return value;
  }
  const config: PaymentConfig = {
    totalBudget: amount('ASKHUMAN_TOTAL_BUDGET', '', true),
    budgetScope: `${env.SOLANA_CLUSTER}:${env.SOLANA_PROGRAM_ID}:${env.SOLANA_TEST_MINT}`,
    fundAmount: amount('PAYMENT_FUND_AMOUNT', '5000000', true),
    feeAmount: amount('PAYMENT_FEE_AMOUNT', '500000', false),
    responseTimeoutMs:
      integer('PAYMENT_RESPONSE_TIMEOUT_SECONDS', 900, 86400) * 1000,
    depositWindowMs:
      integer('PAYMENT_DEPOSIT_WINDOW_SECONDS', 120, 86400) * 1000,
    maxDispatchAttempts: integer('PAYMENT_MAX_DISPATCH_ATTEMPTS', 2, 10),
    settleGraceMs: 300_000,
    maxSettleAttempts: integer('PAYMENT_MAX_SETTLE_ATTEMPTS', 5, 20),
    retryBackoffMs: integer('PAYMENT_RETRY_BACKOFF_SECONDS', 5, 3600) * 1000,
  };
  if (config.fundAmount + config.feeAmount > MAX_AMOUNT)
    throw new Error('Payment total is out of range');
  if (
    config.depositWindowMs +
      config.responseTimeoutMs * config.maxDispatchAttempts >
    86400_000
  )
    throw new Error('Payment deadline exceeds 24 hours');
  return config;
}
