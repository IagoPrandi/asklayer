export interface BenchmarkCycle {
  round: number;
  callId?: string;
  escrow?: string;
  depositSignature?: string;
  settleSignature?: string;
  status: 'started' | 'complete' | 'failed';
  code?: string;
  receivedAt?: string;
  finalizedObservedAt?: string;
  latencyMs?: number;
  networkFeeLamports?: string;
  vaultRentLamports?: string;
  recipientTokenAccountRentLamports?: string;
  escrowReceiptRentLamports?: string;
}

export function summarizeBenchmark(cycles: BenchmarkCycle[], plannedCycles: number) {
  const complete = cycles.filter((cycle) => cycle.status === 'complete');
  const latencies = complete.map((cycle) => {
    if (cycle.latencyMs === undefined || !Number.isFinite(cycle.latencyMs) || cycle.latencyMs < 0)
      throw new Error('BENCHMARK_LATENCY_INVALID');
    return cycle.latencyMs;
  }).sort((a, b) => a - b);
  const sum = (key: 'networkFeeLamports' | 'vaultRentLamports' | 'recipientTokenAccountRentLamports' | 'escrowReceiptRentLamports') =>
    complete.reduce((total, cycle) => {
      const value = cycle[key];
      if (value === undefined || !/^\d+$/.test(value)) throw new Error('BENCHMARK_COST_INVALID');
      return total + BigInt(value);
    }, 0n).toString();
  const middle = Math.floor(latencies.length / 2);
  return {
    plannedCycles,
    attemptedCycles: cycles.length,
    completedCycles: complete.length,
    failedOrIncompleteCycles: cycles.length - complete.length,
    unattemptedCycles: plannedCycles - cycles.length,
    successRate: cycles.length ? complete.length / cycles.length : null,
    minimumSampleMet: complete.length >= 10,
    medianLatencyMs: latencies.length ? (latencies.length % 2 ? latencies[middle]! : (latencies[middle - 1]! + latencies[middle]!) / 2) : null,
    worstLatencyMs: latencies.at(-1) ?? null,
    // Costs below cover completed cycles only. A failed cycle is never free by inference.
    completedNetworkFeeLamports: sum('networkFeeLamports'),
    completedVaultRentLamports: sum('vaultRentLamports'),
    completedRecipientTokenAccountRentLamports: sum('recipientTokenAccountRentLamports'),
    completedEscrowReceiptRentLamports: sum('escrowReceiptRentLamports'),
  };
}

export function renderBenchmarkReport(cycles: BenchmarkCycle[], plannedCycles: number): string {
  const summary = summarizeBenchmark(cycles, plannedCycles);
  return `# Solana devnet payment benchmark\n\n` +
    `Devnet test tokens only. These results do not represent mainnet performance, fiat value, or human response time. Telegram transport and expert answers are synthetic; the MCP stdio buyer, HTTP API, authenticated webhook, database, worker and on-chain payments are real.\n\n` +
    `Latency starts at the authenticated webhook's recorded receipt time and ends when the backend observes finalized settlement and commits payouts/answer release. It includes worker polling and database overhead. It is not the block production timestamp.\n\n` +
    `Completed: ${summary.completedCycles}/${plannedCycles}; attempted: ${summary.attemptedCycles}; success rate among attempted cycles: ${summary.successRate === null ? 'not measured' : `${(summary.successRate * 100).toFixed(2)}%`}. Minimum of ten completed cycles: ${summary.minimumSampleMet ? 'met' : 'NOT MET'}.\n\n` +
    `Median latency: ${summary.medianLatencyMs ?? 'not measured'} ms; worst latency: ${summary.worstLatencyMs ?? 'not measured'} ms.\n\n` +
    `Completed-cycle network fees: ${summary.completedNetworkFeeLamports} lamports. Vault rent locked and subsequently returned: ${summary.completedVaultRentLamports} lamports. Recipient token account rent: ${summary.completedRecipientTokenAccountRentLamports} lamports. Permanent escrow receipt rent: ${summary.completedEscrowReceiptRentLamports} lamports. Rent is separate from network fees and token fund/platform fee. Costs of failed/incomplete cycles require chain reconciliation and are not inferred to be zero.\n\n` +
    `| Round | Status | Receipt-to-finalized (ms) | Network fee (lamports) | Vault rent (lamports) | Recipient ATA rent (lamports) | Escrow receipt rent (lamports) | Deposit | Settlement |\n| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |\n` +
    cycles.map((cycle) => `| ${cycle.round} | ${cycle.status}${cycle.code ? ` (${cycle.code})` : ''} | ${cycle.latencyMs ?? ''} | ${cycle.networkFeeLamports ?? ''} | ${cycle.vaultRentLamports ?? ''} | ${cycle.recipientTokenAccountRentLamports ?? ''} | ${cycle.escrowReceiptRentLamports ?? ''} | ${link(cycle.depositSignature)} | ${link(cycle.settleSignature)} |`).join('\n') + '\n';
}

function link(signature?: string) {
  return signature ? `[transaction](https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet)` : '';
}
