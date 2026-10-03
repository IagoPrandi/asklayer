import path from 'node:path';

import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  fetchMint,
  fetchMaybeToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getTokenSize,
  getTransferCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import { address } from '@solana/kit';

import { formatTokenAmount, parseTokenAmount } from './amount.js';
import {
  assertPathOutsideRepository,
  assertSafeSolanaRpc,
  createSafeRpc,
  describeRpcEndpoint,
  loadSolanaScriptConfig,
} from './config.js';
import { hasExecuteFlag, loadKeypair, requireInteractiveConfirmation, writePrivateJson } from './io.js';
import { prepareAndSimulateTransaction, sendPreparedTransaction } from './transactions.js';

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (value === undefined || value.trim() === '') {
    throw new Error(`${name} is required.`);
  }
  return value;
}

async function main(): Promise<void> {
  const execute = hasExecuteFlag();
  const config = loadSolanaScriptConfig();
  const rpc = createSafeRpc(config);
  const genesisHash = await assertSafeSolanaRpc(rpc, config);
  const buyerPath = assertPathOutsideRepository(
    process.env.SOLANA_BUYER_KEYPAIR ?? path.join(config.keypairDirectory, 'buyer.json'),
    'SOLANA_BUYER_KEYPAIR',
  );
  const buyer = await loadKeypair(buyerPath);
  const mintAddress = address(requiredEnvironment('SOLANA_TEST_MINT'));
  const recipient = address(requiredEnvironment('SOLANA_EXPERT_WALLET'));
  const mint = await fetchMint(rpc, mintAddress, { commitment: 'confirmed' });
  if (mint.programAddress !== TOKEN_PROGRAM_ADDRESS || mint.data.decimals !== 6) {
    throw new Error('Test mint must be owned by the SPL Token program and use 6 decimals.');
  }
  const amount = parseTokenAmount(requiredEnvironment('SOLANA_TRANSFER_AMOUNT'), mint.data.decimals);
  const [source] = await findAssociatedTokenPda({
    mint: mintAddress,
    owner: buyer.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const [destination] = await findAssociatedTokenPda({
    mint: mintAddress,
    owner: recipient,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const sourceAccount = await fetchMaybeToken(rpc, source, { commitment: 'confirmed' });
  if (
    !sourceAccount.exists ||
    sourceAccount.programAddress !== TOKEN_PROGRAM_ADDRESS ||
    sourceAccount.data.owner !== buyer.address ||
    sourceAccount.data.mint !== mintAddress
  ) {
    throw new Error('Buyer token account is missing or does not match the buyer and test mint.');
  }
  if (sourceAccount.data.amount < amount) {
    throw new Error('Buyer token balance is insufficient for the requested transfer.');
  }
  const destinationAccount = await fetchMaybeToken(rpc, destination, { commitment: 'confirmed' });
  const destinationExists = destinationAccount.exists;
  if (
    destinationAccount.exists &&
    (
      destinationAccount.programAddress !== TOKEN_PROGRAM_ADDRESS ||
      destinationAccount.data.owner !== recipient ||
      destinationAccount.data.mint !== mintAddress
    )
  ) {
    throw new Error('Existing recipient token account does not match the recipient and test mint.');
  }

  const instructions = [
    getCreateAssociatedTokenIdempotentInstruction({
      payer: buyer,
      ata: destination,
      owner: recipient,
      mint: mintAddress,
      tokenProgram: TOKEN_PROGRAM_ADDRESS,
    }, { programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS }),
    getTransferCheckedInstruction({
      source,
      mint: mintAddress,
      destination,
      authority: buyer,
      amount,
      decimals: mint.data.decimals,
    }),
  ];
  const prepared = await prepareAndSimulateTransaction(rpc, buyer, instructions);
  const recipientAtaRentLamports = destinationExists
    ? 0
    : Number(await rpc.getMinimumBalanceForRentExemption(
      BigInt(getTokenSize()),
      { commitment: 'confirmed' },
    ).send());
  const summary = {
    mode: execute ? 'execute after interactive confirmation' : 'plan and simulation only',
    cluster: config.cluster,
    rpcEndpoint: describeRpcEndpoint(config),
    genesisHash,
    feePayer: buyer.address,
    buyerKeypairPath: buyerPath,
    recipient,
    mint: mintAddress,
    amount: formatTokenAmount(amount, mint.data.decimals),
    baseUnits: amount.toString(),
    sourceTokenAccount: source,
    destinationTokenAccount: destination,
    createsDestinationTokenAccount: !destinationExists,
    estimatedFeeLamports: prepared.estimatedFeeLamports,
    estimatedRecipientAccountRentLamports: recipientAtaRentLamports,
    simulation: 'passed',
  };
  console.log(JSON.stringify(summary, null, 2));

  if (!execute) {
    console.log('Simulation passed. Re-run with --execute to confirm and submit the transfer.');
    return;
  }

  await requireInteractiveConfirmation(config.cluster);
  const receipt = await sendPreparedTransaction(rpc, prepared);
  const result = {
    ...summary,
    signature: receipt.signature,
    feeLamports: receipt.feeLamports,
    finalizedLatencyMs: receipt.finalizedLatencyMs,
    finalizedAt: new Date().toISOString(),
    explorerUrl: config.cluster === 'devnet'
      ? `https://explorer.solana.com/tx/${receipt.signature}?cluster=devnet`
      : null,
  };
  const metricsPath = assertPathOutsideRepository(
    process.env.SOLANA_TRANSFER_METRICS_PATH ?? path.join(config.keypairDirectory, 'direct-transfer-result.json'),
    'SOLANA_TRANSFER_METRICS_PATH',
  );
  await writePrivateJson(metricsPath, result);
  console.log(JSON.stringify({ ...result, metricsPath }, null, 2));
}

await main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Direct token transfer failed: ${message}`);
  process.exitCode = 1;
});
