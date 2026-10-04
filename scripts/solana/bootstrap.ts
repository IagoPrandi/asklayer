import path from 'node:path';

import {
  ASSOCIATED_TOKEN_PROGRAM_ADDRESS,
  fetchMaybeMint,
  fetchMaybeToken,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getInitializeMint2Instruction,
  getMintSize,
  getMintToCheckedInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import { getCreateAccountInstruction, getTransferSolInstruction } from '@solana-program/system';
import { isSome, lamports, unwrapOption, type KeyPairSigner } from '@solana/kit';

import { parseTokenAmount } from './amount.js';
import {
  assertSafeSolanaRpc,
  createSafeRpc,
  describeRpcEndpoint,
  loadSolanaScriptConfig,
} from './config.js';
import {
  hasExecuteFlag,
  loadOrCreateKeypair,
  requireInteractiveConfirmation,
  writePrivateJson,
} from './io.js';
import {
  prepareAndSimulateTransaction,
  sendPreparedTransaction,
  waitForFinalized,
} from './transactions.js';

const TOKEN_DECIMALS = 6;

function parsePositiveNumber(name: string, raw: string | undefined, defaultValue: number): number {
  const value = Number(raw ?? defaultValue);
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`${name} must be a positive number.`);
  }
  return value;
}

function parseSolFundingMode(value: string | undefined): 'airdrop' | 'deployer' {
  const mode = value ?? 'airdrop';
  if (mode !== 'airdrop' && mode !== 'deployer') {
    throw new Error('SOLANA_SOL_FUNDING_MODE must be airdrop or deployer.');
  }
  return mode;
}

async function main(): Promise<void> {
  const execute = hasExecuteFlag();
  const config = loadSolanaScriptConfig();
  const rpc = createSafeRpc(config);
  const genesisHash = await assertSafeSolanaRpc(rpc, config);

  const roleFiles = {
    deployer: 'deployer.json',
    authority: 'authority.json',
    feeRecipient: 'fee-recipient.json',
    buyer: 'buyer.json',
    demoExpert: 'demo-expert.json',
    testMint: 'test-mint.json',
  } as const;
  const entries = await Promise.all(
    Object.entries(roleFiles).map(async ([role, filename]) => [
      role,
      await loadOrCreateKeypair(config.keypairDirectory, filename),
    ] as const),
  );
  const keys = Object.fromEntries(entries) as Record<keyof typeof roleFiles, {
    keypair: KeyPairSigner;
    created: boolean;
    path: string;
  }>;

  const deployerSol = parsePositiveNumber('SOLANA_DEPLOYER_SOL', process.env.SOLANA_DEPLOYER_SOL, 2);
  const authoritySol = parsePositiveNumber('SOLANA_AUTHORITY_SOL', process.env.SOLANA_AUTHORITY_SOL, 1);
  const buyerSol = parsePositiveNumber('SOLANA_BUYER_SOL', process.env.SOLANA_BUYER_SOL, 1);
  const solFundingMode = parseSolFundingMode(process.env.SOLANA_SOL_FUNDING_MODE);
  const initialBuyerTokens = parseTokenAmount(process.env.SOLANA_INITIAL_BUYER_TOKENS ?? '100', TOKEN_DECIMALS);

  const summary = {
    mode: execute ? 'execute after interactive confirmation' : 'plan only',
    cluster: config.cluster,
    rpcEndpoint: describeRpcEndpoint(config),
    genesisHash,
    keypairDirectory: config.keypairDirectory,
    warning: 'All generated keypairs are for devnet/localnet only. Never fund them on mainnet.',
    roles: Object.fromEntries(
      Object.entries(keys).map(([role, entry]) => [role, {
        address: entry.keypair.address,
        path: entry.path,
        createdNow: entry.created,
      }]),
    ),
    requestedSolBalances: {
      deployer: deployerSol,
      authority: authoritySol,
      buyer: buyerSol,
    },
    solFundingMode,
    testToken: {
      mint: keys.testMint.keypair.address,
      decimals: TOKEN_DECIMALS,
      buyerTargetAmount: process.env.SOLANA_INITIAL_BUYER_TOKENS ?? '100',
    },
    plannedTransactions: [
      `Request up to ${deployerSol} ${config.cluster} SOL for the deployer`,
      solFundingMode === 'airdrop'
        ? `Request up to ${authoritySol} ${config.cluster} SOL for the platform authority`
        : `Transfer up to ${authoritySol} ${config.cluster} SOL from deployer to platform authority`,
      solFundingMode === 'airdrop'
        ? `Request up to ${buyerSol} ${config.cluster} SOL for the buyer`
        : `Transfer up to ${buyerSol} ${config.cluster} SOL from deployer to buyer`,
      `Create six-decimal test mint ${keys.testMint.keypair.address} (fee payer: deployer)`,
      `Mint ${process.env.SOLANA_INITIAL_BUYER_TOKENS ?? '100'} test tokens to the buyer (fee payer: deployer)`,
    ],
  };
  console.log(JSON.stringify(summary, null, 2));

  if (!execute) {
    console.log('Plan complete. Re-run with --execute to simulate, confirm, and submit devnet/localnet transactions.');
    return;
  }

  await requireInteractiveConfirmation(config.cluster);

  const airdropTargets = [
    { name: 'deployer', keypair: keys.deployer.keypair, targetSol: deployerSol },
    { name: 'authority', keypair: keys.authority.keypair, targetSol: authoritySol },
    { name: 'buyer', keypair: keys.buyer.keypair, targetSol: buyerSol },
  ];
  const airdropSignatures: Record<string, string> = {};
  const solFundingTransfers: Record<string, Awaited<ReturnType<typeof sendPreparedTransaction>>> = {};
  for (const target of airdropTargets) {
    const balance = (await rpc.getBalance(target.keypair.address, { commitment: 'confirmed' }).send()).value;
    const targetLamports = BigInt(Math.ceil(target.targetSol * 1_000_000_000));
    if (balance >= lamports(targetLamports)) {
      continue;
    }
    const missingLamports = targetLamports - balance;
    if (target.name === 'deployer' || solFundingMode === 'airdrop') {
      const signature = await rpc.requestAirdrop(
        target.keypair.address,
        lamports(missingLamports),
        { commitment: 'confirmed' },
      ).send();
      await waitForFinalized(rpc, signature);
      airdropSignatures[target.name] = signature;
      continue;
    }

    const prepared = await prepareAndSimulateTransaction(
      rpc,
      keys.deployer.keypair,
      [getTransferSolInstruction({
        source: keys.deployer.keypair,
        destination: target.keypair.address,
        amount: missingLamports,
      })],
    );
    console.log(JSON.stringify({
      transaction: `fund ${target.name} with SOL`,
      simulation: 'passed',
      cluster: config.cluster,
      token: 'native SOL',
      feePayer: keys.deployer.keypair.address,
      recipient: target.keypair.address,
      amountLamports: missingLamports.toString(),
      estimatedFeeLamports: prepared.estimatedFeeLamports,
    }, null, 2));
    await requireInteractiveConfirmation(config.cluster);
    solFundingTransfers[target.name] = await sendPreparedTransaction(rpc, prepared);
  }

  const mintAddress = keys.testMint.keypair.address;
  const mintAccount = await fetchMaybeMint(rpc, mintAddress, { commitment: 'confirmed' });
  let mintCreationReceipt;
  if (!mintAccount.exists) {
    const rentLamports = await rpc.getMinimumBalanceForRentExemption(
      BigInt(getMintSize()),
      { commitment: 'confirmed' },
    ).send();
    const prepared = await prepareAndSimulateTransaction(
      rpc,
      keys.deployer.keypair,
      [
        getCreateAccountInstruction({
          payer: keys.deployer.keypair,
          newAccount: keys.testMint.keypair,
          lamports: rentLamports,
          space: BigInt(getMintSize()),
          programAddress: TOKEN_PROGRAM_ADDRESS,
        }),
        getInitializeMint2Instruction({
          mint: mintAddress,
          decimals: TOKEN_DECIMALS,
          mintAuthority: keys.deployer.keypair.address,
          freezeAuthority: null,
        }),
      ],
    );
    console.log(JSON.stringify({
      transaction: 'create test mint',
      simulation: 'passed',
      feePayer: keys.deployer.keypair.address,
      mint: mintAddress,
      estimatedFeeLamports: prepared.estimatedFeeLamports,
    }, null, 2));
    await requireInteractiveConfirmation(config.cluster);
    mintCreationReceipt = await sendPreparedTransaction(rpc, prepared);
  } else {
    if (
      mintAccount.programAddress !== TOKEN_PROGRAM_ADDRESS ||
      mintAccount.data.decimals !== TOKEN_DECIMALS ||
      !isSome(mintAccount.data.mintAuthority) ||
      unwrapOption(mintAccount.data.mintAuthority) !== keys.deployer.keypair.address ||
      isSome(mintAccount.data.freezeAuthority)
    ) {
      throw new Error('Existing test mint does not match the required decimals or authorities.');
    }
  }

  const [buyerTokenAccount] = await findAssociatedTokenPda({
    mint: mintAddress,
    owner: keys.buyer.keypair.address,
    tokenProgram: TOKEN_PROGRAM_ADDRESS,
  });
  const buyerToken = await fetchMaybeToken(rpc, buyerTokenAccount, { commitment: 'confirmed' });
  if (
    buyerToken.exists &&
    (
      buyerToken.programAddress !== TOKEN_PROGRAM_ADDRESS ||
      buyerToken.data.owner !== keys.buyer.keypair.address ||
      buyerToken.data.mint !== mintAddress
    )
  ) {
    throw new Error('Existing buyer token account does not match the buyer or test mint.');
  }
  const currentBuyerBalance = buyerToken.exists ? buyerToken.data.amount : 0n;
  let fundingReceipt;
  if (currentBuyerBalance < initialBuyerTokens) {
    const prepared = await prepareAndSimulateTransaction(
      rpc,
      keys.deployer.keypair,
      [
        getCreateAssociatedTokenIdempotentInstruction({
          payer: keys.deployer.keypair,
          ata: buyerTokenAccount,
          owner: keys.buyer.keypair.address,
          mint: mintAddress,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
        }, { programAddress: ASSOCIATED_TOKEN_PROGRAM_ADDRESS }),
        getMintToCheckedInstruction({
          mint: mintAddress,
          token: buyerTokenAccount,
          mintAuthority: keys.deployer.keypair,
          amount: initialBuyerTokens - currentBuyerBalance,
          decimals: TOKEN_DECIMALS,
        }),
      ],
    );
    console.log(JSON.stringify({
      transaction: 'create buyer token account if needed and fund buyer',
      simulation: 'passed',
      feePayer: keys.deployer.keypair.address,
      mint: mintAddress,
      recipient: keys.buyer.keypair.address,
      baseUnits: (initialBuyerTokens - currentBuyerBalance).toString(),
      estimatedFeeLamports: prepared.estimatedFeeLamports,
    }, null, 2));
    await requireInteractiveConfirmation(config.cluster);
    fundingReceipt = await sendPreparedTransaction(rpc, prepared);
  }

  const manifestPath = path.join(config.keypairDirectory, 'bootstrap-result.json');
  const result = {
    ...summary,
    completedAt: new Date().toISOString(),
    airdropSignatures,
    solFundingTransfers,
    mintCreation: mintCreationReceipt ?? null,
    buyerFunding: fundingReceipt ?? null,
    buyerTokenAccount,
  };
  await writePrivateJson(manifestPath, result);
  console.log(JSON.stringify({ ...result, manifestPath }, null, 2));
}

await main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`Solana bootstrap failed: ${message}`);
  process.exitCode = 1;
});
