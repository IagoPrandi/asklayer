import { performance } from 'node:perf_hooks';
import { setTimeout as delay } from 'node:timers/promises';

import {
  appendTransactionMessageInstructions,
  createTransactionMessage,
  compileTransaction,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  type Base64EncodedWireTransaction,
  type Instruction,
  type KeyPairSigner,
  type Signature,
  type TransactionMessageBytesBase64,
} from '@solana/kit';

import type { SafeSolanaRpc } from './network.js';

export interface TransactionReceipt {
  signature: Signature;
  feeLamports: number;
  finalizedLatencyMs: number;
}

export interface PreparedTransaction {
  wireTransaction: Base64EncodedWireTransaction;
  estimatedFeeLamports: number;
  signature: Signature | null;
  lastValidBlockHeight: bigint;
}

export function formatRpcError(error: unknown): string {
  return JSON.stringify(error, (_key: string, value: unknown) => {
    if (typeof value !== 'bigint') return value;
    return value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)
      ? Number(value)
      : value.toString();
  });
}

export async function prepareAndSimulateTransaction(
  rpc: SafeSolanaRpc,
  feePayer: KeyPairSigner,
  instructions: readonly Instruction[],
  options: { sign?: boolean } = {},
): Promise<PreparedTransaction> {
  const latestBlockhash = (await rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()).value;
  const transactionMessage = pipe(
    createTransactionMessage({ version: 0 }),
    (message) => setTransactionMessageFeePayerSigner(feePayer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
  );
  const sign = options.sign ?? true;
  const transaction = sign
    ? await signTransactionMessageWithSigners(transactionMessage)
    : compileTransaction(transactionMessage);
  const wireTransaction = getBase64EncodedWireTransaction(transaction);
  const simulation = await rpc
    .simulateTransaction(wireTransaction, {
      commitment: 'confirmed',
      encoding: 'base64',
      sigVerify: sign,
    })
    .send();
  if (simulation.value.err !== null) {
    throw new Error(`Transaction simulation failed: ${formatRpcError(simulation.value.err)}.`);
  }

  const encodedMessage = getBase64Decoder().decode(
    transaction.messageBytes,
  ) as TransactionMessageBytesBase64;
  const estimatedFee = await rpc
    .getFeeForMessage(encodedMessage, { commitment: 'confirmed' })
    .send();
  if (estimatedFee.value === null) {
    throw new Error('RPC could not estimate the transaction fee.');
  }

  return {
    wireTransaction,
    estimatedFeeLamports: Number(estimatedFee.value),
    signature: sign ? getSignatureFromTransaction(transaction) : null,
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight,
  };
}

export async function waitForFinalized(rpc: SafeSolanaRpc, signature: Signature): Promise<void> {
  return waitForCommitment(rpc, signature, 'finalized');
}

export async function waitForCommitment(
  rpc: SafeSolanaRpc,
  signature: Signature,
  commitment: 'confirmed' | 'finalized',
  timeoutMs = 90_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const response = await rpc
      .getSignatureStatuses([signature], {
        searchTransactionHistory: true,
      })
      .send();
    const status = response.value[0];
    if (status?.err !== null && status?.err !== undefined) {
      throw new Error(`Transaction ${signature} failed: ${formatRpcError(status.err)}.`);
    }
    if (
      status?.err === null &&
      (status.confirmationStatus === 'finalized' ||
        (commitment === 'confirmed' && status.confirmationStatus === 'confirmed'))
    )
      return;
    await delay(500);
  }
  throw new Error(
    `Transaction ${signature} was not ${commitment} within ${timeoutMs} milliseconds.`,
  );
}

export async function sendPreparedTransaction(
  rpc: SafeSolanaRpc,
  prepared: PreparedTransaction,
): Promise<TransactionReceipt> {
  const startedAt = performance.now();
  const signature = await rpc
    .sendTransaction(prepared.wireTransaction, {
      encoding: 'base64',
      maxRetries: 3n,
      preflightCommitment: 'confirmed',
      skipPreflight: false,
    })
    .send();
  await waitForFinalized(rpc, signature);

  const transaction = await rpc
    .getTransaction(signature, {
      commitment: 'finalized',
      encoding: 'json',
      maxSupportedTransactionVersion: 0,
    })
    .send();
  if (transaction?.meta === null || transaction?.meta === undefined) {
    throw new Error(`Finalized transaction ${signature} has no metadata.`);
  }

  return {
    signature,
    feeLamports: Number(transaction.meta.fee),
    finalizedLatencyMs: Math.round(performance.now() - startedAt),
  };
}
