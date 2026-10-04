import { randomUUID } from 'node:crypto';
import { mkdir, realpath, writeFile, rename, unlink } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { address, fetchEncodedAccount, signature } from '@solana/kit';
import { findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { z } from 'zod';
import { buildApp } from '../../src/app.js';
import { createPool } from '../../src/db/pool.js';
import { runMigrations } from '../../src/db/migrate.js';
import { loadPaymentConfig } from '../../src/payments/config.js';
import { PaymentService } from '../../src/payments/service.js';
import { SolanaEscrowGateway, callIdBytes } from '../../src/payments/solana-gateway.js';
import { PaymentWorker } from '../../src/payments/worker.js';
import type { PaymentEvent } from '../../src/payments/telemetry.js';
import { SolanaBuyer, BuyerPaymentError } from '../../src/solana/buyer.js';
import { SolanaOperationError } from '../../src/solana/errors.js';
import { assertPathOutsideRepository } from '../../src/solana/network.js';
import { assertBuyerTokenFunding, assertSolFunding } from '../../src/solana/funding.js';
import { configAddress, readConfig, roundAddresses } from '../../src/solana/escrow-client.js';
import { getOpenCallInstruction } from '../../src/solana/generated/index.js';
import { prepareAndSimulateTransaction } from '../../src/solana/transactions.js';
import { loadBuyerKeypair } from '../../src/solana/buyer.js';
import type { ExpertMessenger } from '../../src/telegram/client.js';
import { hasExecuteFlag, requireInteractiveConfirmation } from './io.js';
import { renderBenchmarkReport, summarizeBenchmark, type BenchmarkCycle } from './benchmark-report.js';

const CYCLES = 10;
const paymentResult = z.object({
  callId: z.string().uuid().optional(),
  payment: z.object({ round: z.number(), escrow: z.string(), depositSignature: z.string() }),
});

async function main() {
  const execute = hasExecuteFlag();
  const env = process.env;
  const config = loadPaymentConfig(env);
  if (!config || env.SOLANA_CLUSTER !== 'devnet') throw new Error('BENCHMARK_REQUIRES_DEVNET_PAYMENTS');
  if (!env.SOLANA_BENCHMARK_EXPERT_WALLET) throw new Error('SOLANA_BENCHMARK_EXPERT_WALLET_REQUIRED');
  const expert = address(env.SOLANA_BENCHMARK_EXPERT_WALLET);
  const buyer = await SolanaBuyer.create(env);
  const rpc = buyer.rpc;
  const chainConfig = await readConfig(rpc, await configAddress());
  const databaseUrl = env.TEST_DATABASE_URL;
  if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test')) throw new Error('BENCHMARK_REQUIRES_TEST_DATABASE');
  const provision = createPool(databaseUrl);
  const runId = randomUUID().replaceAll('-', '');
  const databaseName = `askhuman_m8_${runId}_test`;
  const isolatedUrl = new URL(databaseUrl);
  isolatedUrl.pathname = `/${databaseName}`;
  const pool = createPool(isolatedUrl.toString());
  const journalPool = createPool(isolatedUrl.toString());
  const events: (PaymentEvent & { observedAt: string })[] = [];
  const telemetry = (event: PaymentEvent) => { events.push({ ...event, observedAt: new Date().toISOString() }); };
  const cycles: BenchmarkCycle[] = [];
  // Validate both signers/configurations read-only before creating a database or signing.
  try {
    await SolanaEscrowGateway.create(journalPool, env, telemetry);
    const ata = async (owner: typeof expert) => (await findAssociatedTokenPda({ owner, mint: buyer.config.mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
    const buyerToken = await ata(address(buyer.wallet));
    const expertToken = await ata(expert);
    const feeToken = await ata(buyer.config.feeRecipient);
    const [escrowRent, tokenRent] = await Promise.all([
      rpc.getMinimumBalanceForRentExemption(267n).send(),
      rpc.getMinimumBalanceForRentExemption(165n).send(),
    ]);
    const total = (config.fundAmount + config.feeAmount) * BigInt(CYCLES);
    if (total > buyer.config.totalBudget) throw new BuyerPaymentError('PAYMENT_SPEND_LIMIT_EXCEEDED');
    await assertBuyerTokenFunding(rpc, buyerToken, address(buyer.wallet), buyer.config.mint, total);
    const recipientAccounts = await Promise.all([...new Set([expertToken, feeToken])].map((account) => fetchEncodedAccount(rpc, account, { commitment: 'finalized' })));
    const recipientRent = BigInt(recipientAccounts.filter((account) => !account.exists).length) * tokenRent;
    // Vault rent is returned after each settlement; retain enough for one live vault.
    await assertSolFunding(rpc, address(buyer.wallet), escrowRent * BigInt(CYCLES) + tokenRent + 100_000n, 'BUYER_SOL_INSUFFICIENT');
    await assertSolFunding(rpc, chainConfig.authority, recipientRent + 100_000n, 'AUTHORITY_SOL_INSUFFICIENT');
    const previewCallId = randomUUID();
    const addresses = await roundAddresses(callIdBytes(previewCallId), 1);
    const previewSigner = await loadBuyerKeypair(buyer.config.keypairPath);
    const preview = await prepareAndSimulateTransaction(rpc, previewSigner, [getOpenCallInstruction({
      buyer: previewSigner, config: await configAddress(), mint: buyer.config.mint,
      buyerToken, ...addresses, callId: callIdBytes(previewCallId), round: 1, fund: config.fundAmount, fee: config.feeAmount,
      deadline: BigInt(Math.ceil((Date.now() + config.depositWindowMs + config.responseTimeoutMs * config.maxDispatchAttempts) / 1000)), experts: [expert],
    })], { sign: false });
    const parent = assertPathOutsideRepository(env.SOLANA_BENCHMARK_OUTPUT_DIR ?? path.join(buyer.config.network.keypairDirectory, 'benchmarks'), 'benchmark output');
    // Check real parent too, preventing a symlink from putting evidence inside the repo.
    await mkdir(parent, { recursive: true });
    assertPathOutsideRepository(await realpath(parent), 'benchmark output');
    const output = path.join(parent, runId);
    console.log(JSON.stringify({ cluster: 'devnet', cycles: CYCLES, buyer: buyer.wallet, authority: chainConfig.authority,
      expert, feeRecipient: buyer.config.feeRecipient, mint: buyer.config.mint,
      fundPerRound: config.fundAmount.toString(), feePerRound: config.feeAmount.toString(), totalTokenDebit: total.toString(),
      feePayers: { deposit: buyer.wallet, settlement: chainConfig.authority },
      estimatedDepositNetworkFeeLamports: preview.estimatedFeeLamports,
      permanentEscrowRentLamports: (escrowRent * BigInt(CYCLES)).toString(), transientVaultRentLamports: tokenRent.toString(),
      recipientTokenAccountRentLamports: recipientRent.toString(), databaseName, output,
      transport: 'Real MCP stdio, HTTP and Solana devnet; synthetic Telegram delivery and expert replies.',
      simulation: 'Unsigned open_call simulation passed. Every executed transaction is simulated before submission.',
    }, null, 2));
    if (!execute) { console.log('Preview only. Run with --execute for interactive devnet authorization.'); return; }
    await requireInteractiveConfirmation('devnet');
    const activeRun = path.join(parent, `buyer-${buyer.wallet}.active.json`);
    try {
      await writeFile(activeRun, JSON.stringify({ runId, databaseName, output }), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'EEXIST')
        throw new Error('BENCHMARK_ACTIVE_RUN_REQUIRES_RECONCILIATION', { cause: error });
      throw error;
    }
    await mkdir(output);
    const save = async () => {
      const report = { schemaVersion: 1, runId, cluster: 'devnet', databaseName, buyer: buyer.wallet, authority: chainConfig.authority,
        expert, mint: buyer.config.mint, fundPerRound: config.fundAmount.toString(), feePerRound: config.feeAmount.toString(),
        measurement: 'Webhook receipt to backend finalized observation and committed answer release',
        syntheticTelegram: true, mainnetRepresentative: false, ...summarizeBenchmark(cycles, CYCLES), cycles, events };
      await writeFile(path.join(output, 'results.json.tmp'), `${JSON.stringify(report, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      await rename(path.join(output, 'results.json.tmp'), path.join(output, 'results.json'));
      await writeFile(path.join(output, 'report.md'), renderBenchmarkReport(cycles, CYCLES), 'utf8');
    };
    // Keep this named database, including recovery journals, even after a failed run.
    await provision.query(`CREATE DATABASE "${databaseName}"`);
    await runMigrations(pool);
    await save();
    const deliveries: number[] = [];
    const notices: string[] = [];
    const messenger: ExpertMessenger = {
      sendMessage: async () => { await Promise.resolve(); const id = 1000 + deliveries.length; deliveries.push(id); return id; },
      sendNotice: async (_user, content) => { await Promise.resolve(); notices.push(content); },
    };
    await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('Synthetic benchmark expert','M8 benchmark',12345,$1)`, [expert]);
    const gateway = await SolanaEscrowGateway.create(journalPool, env, telemetry);
    const payments = new PaymentService(pool, messenger, config, gateway, undefined, telemetry, journalPool);
    const worker = new PaymentWorker(payments, telemetry);
    const secret = randomUUID();
    const app = buildApp({ pool, payments, telegram: { messenger, webhookSecret: secret } });
    const client = new Client({ name: 'askhuman-devnet-benchmark', version: '1.0.0' });
    try {
      const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
      const transport = new StdioClientTransport({ command: process.execPath, args: ['node_modules/tsx/dist/cli.mjs', 'src/mcp/stdio.ts'],
        cwd: process.cwd(), env: Object.fromEntries(Object.entries({ ...env, ASKHUMAN_API_URL: baseUrl, PAYMENTS_ENABLED: 'true' }).filter((entry): entry is [string, string] => typeof entry[1] === 'string')), stderr: 'pipe' });
      await client.connect(transport);
      const authorized = await client.callTool({ name: 'start_session', arguments: { requestId: randomUUID(), objective: 'Authorized ten-cycle devnet benchmark', budgetAmount: total.toString(), maxWaitSeconds: 86400 } });
      if (authorized.isError) throw new Error('BENCHMARK_SESSION_AUTHORIZATION_FAILED');
      const { sessionId } = z.object({ sessionId: z.string().uuid() }).parse(authorized.structuredContent);
      let callId: string | undefined;
      for (let round = 1; round <= CYCLES; round++) {
        const cycle: BenchmarkCycle = { round, status: 'started' };
        cycles.push(cycle);
        await save();
        try {
          const paid = await client.callTool(round === 1
            ? { name: 'ask_expert', arguments: { sessionId, requestId: randomUUID(), question: 'Which procurement constraint should a B2B research pilot investigate?', topic: 'M8 benchmark' } }
            : { name: 'send_followup', arguments: { callId, sessionId, requestId: randomUUID(), message: `Benchmark follow-up ${round}: how should the pilot validate this constraint?` } }, undefined, { timeout: 120_000 });
          if (paid.isError) {
            const text = paid.content as { type: string; text?: string }[];
            const error = z.object({ error: z.object({ code: z.string().regex(/^[A-Z_]+$/), recovery: z.object({ callId: z.string().uuid().optional(), escrow: z.string().optional(), depositSignature: z.string().optional() }).optional() }) }).parse(JSON.parse(text.find((part) => part.type === 'text')!.text!));
            Object.assign(cycle, error.error.recovery);
            throw new Error(error.error.code);
          }
          const result = paymentResult.parse(paid.structuredContent);
          callId ??= result.callId;
          if (!callId || result.payment.round !== round) throw new Error('BENCHMARK_ROUND_MISMATCH');
          Object.assign(cycle, { callId, escrow: result.payment.escrow, depositSignature: result.payment.depositSignature });
          await save();
          const answerText = `Synthetic benchmark answer ${runId} round ${round}: interview procurement leaders before committing the research budget.`;
          const webhook = await app.inject({ method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': secret }, payload: {
            update_id: round, message: { message_id: 2000 + round, from: { id: 12345 }, text: answerText, reply_to_message: { message_id: deliveries.at(-1) } },
          } });
          if (webhook.statusCode !== 200) throw new Error('BENCHMARK_WEBHOOK_FAILED');
          const received = events.find((event) => event.stage === 'answer_received' && event.escrow === cycle.escrow);
          if (!received?.occurredAt) throw new Error('BENCHMARK_RECEIPT_TIME_MISSING');
          cycle.receivedAt = received.occurredAt;
          const held = await client.callTool({ name: 'get_answer', arguments: { callId } });
          const hidden = z.object({ messages: z.array(z.unknown()), payment: z.object({ status: z.literal('settling') }) }).parse(held.structuredContent);
          if (hidden.messages.length || JSON.stringify(held).includes(answerText)) throw new Error('BENCHMARK_HELD_ANSWER_LEAK');
          worker.start();
          const timeout = Date.now() + 180_000;
          while (!events.some((event) => event.stage === 'settle_finalized' && event.escrow === cycle.escrow)) {
            if (Date.now() > timeout) throw new Error('BENCHMARK_SETTLEMENT_TIMEOUT');
            const status = (await payments.getSummary(callId)).status;
            if (['refunded', 'settle_failed', 'refunding'].includes(status)) throw new Error('BENCHMARK_SETTLEMENT_FAILED');
            await delay(500);
          }
          await worker.stop();
          const final = events.find((event) => event.stage === 'settle_finalized' && event.escrow === cycle.escrow)!;
          cycle.finalizedObservedAt = final.observedAt;
          cycle.latencyMs = Date.parse(final.observedAt) - Date.parse(cycle.receivedAt);
          cycle.settleSignature = final.signature!;
          const quote = { callId, round, buyerWallet: buyer.wallet, expertWallet: expert, fundAmount: config.fundAmount, feeAmount: config.feeAmount, deadline: new Date((await payments.getSummary(callId)).deadlineAt) };
          const receipt = await gateway.read(quote, cycle.escrow!);
          if (receipt.status !== 'settled' || !receipt.finalized || receipt.payouts.length !== 1 || receipt.payouts[0]!.amount !== config.fundAmount)
            throw new Error('BENCHMARK_CONSERVATION_FAILED');
          const released = await client.callTool({ name: 'get_answer', arguments: { callId } });
          const answer = z.object({ messages: z.array(z.object({ round: z.number(), content: z.string() })) }).parse(released.structuredContent);
          if (answer.messages.length !== 1 || answer.messages[0]!.round !== round || answer.messages[0]!.content !== answerText)
            throw new Error('BENCHMARK_RELEASE_FAILED');
          if (!notices.some((notice) => notice.includes(cycle.settleSignature!))) throw new Error('BENCHMARK_RECEIPT_NOTICE_MISSING');
          const { vault } = await roundAddresses(callIdBytes(callId), round);
          const history = await rpc.getSignaturesForAddress(address(cycle.escrow!), { commitment: 'finalized', limit: 100 }).send();
          if (history.length === 100) throw new Error('BENCHMARK_HISTORY_LIMIT_EXCEEDED');
          const txs = [...new Set([cycle.depositSignature!, cycle.settleSignature, ...history.map((entry) => entry.signature)])];
          let fees = 0n, vaultCost = 0n, ataCost = 0n, escrowCost = 0n;
          for (const tx of txs) {
            const transaction = await rpc.getTransaction(signature(tx), { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 }).send();
            if (!transaction?.meta) throw new Error('BENCHMARK_TRANSACTION_METADATA_MISSING');
            const meta = transaction.meta;
            fees += meta.fee;
            const keys = [...transaction.transaction.message.accountKeys, ...(meta.loadedAddresses?.writable ?? []), ...(meta.loadedAddresses?.readonly ?? [])];
            const creationRent = (account: string) => {
              const index = keys.indexOf(address(account));
              return index >= 0 && meta.preBalances[index] === 0n ? meta.postBalances[index]! : 0n;
            };
            vaultCost += creationRent(vault);
            escrowCost += creationRent(cycle.escrow!);
            for (const recipient of new Set([expertToken, feeToken])) ataCost += creationRent(recipient);
          }
          Object.assign(cycle, { networkFeeLamports: fees.toString(), vaultRentLamports: vaultCost.toString(), recipientTokenAccountRentLamports: ataCost.toString(), escrowReceiptRentLamports: escrowCost.toString(), status: 'complete' });
          await save();
          console.log(`Round ${round}/${CYCLES}: finalized in ${cycle.latencyMs} ms; network fees ${fees} lamports.`);
        } catch (error) {
          cycle.status = 'failed';
          cycle.code = error instanceof Error && /^[A-Z_]+$/.test(error.message) ? error.message : 'BENCHMARK_CYCLE_FAILED';
          await worker.stop();
          await save();
          // eslint-disable-next-line preserve-caught-error -- Nested RPC/backend causes may expose secrets or held content.
          throw new Error(`${cycle.code}: reconcile ${databaseName} and ${output} before any new run.`);
        }
      }
      await unlink(activeRun);
      console.log(`Report: ${path.join(output, 'report.md')}`);
    } finally {
      await worker.stop();
      await client.close();
      await app.close();
    }
  } finally {
    await pool.end();
    await journalPool.end();
    await provision.end();
  }
}

main().catch((error: unknown) => {
  const code = error instanceof BuyerPaymentError || error instanceof SolanaOperationError ? error.code
    : error instanceof Error && /^[A-Z_]+(?:: reconcile [a-zA-Z0-9_]+ and .+ before any new run\.)?$/.test(error.message) ? error.message : 'BENCHMARK_FAILED';
  console.error(`Devnet benchmark failed: ${code}`);
  process.exitCode = 1;
});
