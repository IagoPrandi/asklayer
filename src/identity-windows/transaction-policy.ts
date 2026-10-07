import { getSetComputeUnitLimitInstruction, getSetComputeUnitPriceInstruction } from '@solana-program/compute-budget';

/** Explicit limits stop Phantom from adding priority fees to the immutable message. */
export function identityComputeBudget() {
  return [
    getSetComputeUnitLimitInstruction({ units: 200_000 }),
    getSetComputeUnitPriceInstruction({ microLamports: 0n }),
  ] as const;
}
