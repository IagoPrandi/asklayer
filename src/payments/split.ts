/** Equal weights; remainder ties follow beneficiary registration order (PRD section 6). */
import { isAddress } from '@solana/kit';
export function splitFund(
  fund: bigint,
  wallets: readonly string[],
): { wallet: string; amount: bigint }[] {
  if (
    wallets.length < 1 ||
    wallets.length > 3 ||
    new Set(wallets).size !== wallets.length ||
    wallets.some((wallet) => !isAddress(wallet)) ||
    fund < BigInt(wallets.length)
  ) {
    throw new Error('Invalid fund or beneficiaries');
  }
  const count = BigInt(wallets.length);
  return wallets.map((wallet, index) => ({
    wallet,
    amount: fund / count + (BigInt(index) < fund % count ? 1n : 0n),
  }));
}
