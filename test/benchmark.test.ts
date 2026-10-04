import { describe, expect, it } from 'vitest';
import { renderBenchmarkReport, summarizeBenchmark, type BenchmarkCycle } from '../scripts/solana/benchmark-report.js';
import { createSafeRpc } from '../src/solana/network.js';
import { publicToolError } from '../src/mcp/api-client.js';
import { SolanaOperationError } from '../src/solana/errors.js';
import { assertSolFunding } from '../src/solana/funding.js';
import { address } from '@solana/kit';
import type { SafeSolanaRpc } from '../src/solana/network.js';

const completed = (latencyMs: number, round: number): BenchmarkCycle => ({ round, status: 'complete', latencyMs,
  networkFeeLamports: '10000', vaultRentLamports: '2039280', recipientTokenAccountRentLamports: round === 1 ? '2039280' : '0', escrowReceiptRentLamports: '2749200' });

describe('devnet benchmark evidence', () => {
  it('computes even-sample median, worst case and rent separately from network fees', () => {
    const cycles = [8, 1, 2, 3, 9, 4, 7, 6, 5, 10].map((latency, index) => completed(latency, index + 1));
    expect(summarizeBenchmark(cycles, 10)).toMatchObject({ medianLatencyMs: 5.5, worstLatencyMs: 10,
      attemptedCycles: 10, completedCycles: 10, successRate: 1, minimumSampleMet: true,
      completedNetworkFeeLamports: '100000', completedVaultRentLamports: '20392800',
      completedRecipientTokenAccountRentLamports: '2039280', completedEscrowReceiptRentLamports: '27492000' });
    expect(renderBenchmarkReport(cycles, 10)).toContain('do not represent mainnet');
  });
  it('counts failed attempts, reports unattempted rounds and refuses to imply a ten-cycle result', () => {
    const cycles: BenchmarkCycle[] = [completed(8, 1), completed(2, 2), { round: 3, status: 'failed', code: 'RPC_UNAVAILABLE' }];
    expect(summarizeBenchmark(cycles, 10)).toMatchObject({ successRate: 2 / 3, medianLatencyMs: 5,
      failedOrIncompleteCycles: 1, unattemptedCycles: 7, minimumSampleMet: false });
    expect(renderBenchmarkReport(cycles, 10)).toContain('NOT MET');
    expect(renderBenchmarkReport(cycles, 10)).toContain('not inferred to be zero');
  });
  it('uses null for unmeasured latency and exact bigint accounting', () => {
    expect(summarizeBenchmark([], 10)).toMatchObject({ medianLatencyMs: null, worstLatencyMs: null, successRate: null });
    expect(summarizeBenchmark([{ ...completed(1, 1), networkFeeLamports: '9007199254740993' }, completed(2, 2)], 10))
      .toMatchObject({ completedNetworkFeeLamports: '9007199254750993' });
    expect(() => summarizeBenchmark([{ ...completed(1, 1), latencyMs: -1 }], 10)).toThrow('BENCHMARK_LATENCY_INVALID');
    expect(() => summarizeBenchmark([{ ...completed(1, 1), networkFeeLamports: undefined } as unknown as BenchmarkCycle], 10)).toThrow('BENCHMARK_COST_INVALID');
  });
});

describe('payment infrastructure failures', () => {
  it('sanitizes actual transport failure without retaining RPC credentials', async () => {
    const rpc = createSafeRpc({ cluster: 'localnet', rpcUrl: 'http://username:private@127.0.0.1:1/?api-key=private', keypairDirectory: 'unused' });
    try {
      await rpc.getGenesisHash().send();
      throw new Error('Expected failure');
    } catch (error) {
      expect(error).toBeInstanceOf(SolanaOperationError);
      expect(error).toMatchObject({ code: 'RPC_UNAVAILABLE' });
      expect(JSON.stringify(publicToolError(error))).not.toMatch(/username|private|127\.0\.0\.1/);
    }
  });
  it('rejects a payer who can afford a network fee but cannot afford recipient rent', async () => {
    const rpc = { getBalance: () => ({ send: () => Promise.resolve({ value: 10_000n }) }) } as unknown as SafeSolanaRpc;
    await expect(assertSolFunding(rpc, address('11111111111111111111111111111112'), 2_044_280n, 'AUTHORITY_SOL_INSUFFICIENT'))
      .rejects.toMatchObject({ code: 'AUTHORITY_SOL_INSUFFICIENT' });
  });
});
