import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { LOADER_V3_PROGRAM_ADDRESS } from '@solana-program/loader-v3';
import {
  address,
  createKeyPairSignerFromBytes,
  fetchEncodedAccount,
  isNone,
  type Address,
  type KeyPairSigner,
  type Signature,
} from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getMintDecoder,
} from '@solana-program/token';
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS as PROGRAM,
  EscrowStatus,
  getOpenCallInstruction,
  getRefundInstruction,
} from './generated/index.js';
import {
  assertPathOutsideRepository,
  assertSafeSolanaRpc,
  createSafeRpc,
  loadSolanaScriptConfig,
  type SafeSolanaRpc,
  type SolanaScriptConfig,
} from './network.js';
import {
  chainTime,
  configAddress,
  readConfig,
  readEscrow,
  roundAddresses,
  SETTLE_GRACE_SECONDS,
} from './escrow-client.js';
import { prepareAndSimulateTransaction, waitForCommitment } from './transactions.js';
import { SolanaOperationError } from './errors.js';
import { assertSolFunding, assertBuyerTokenFunding } from './funding.js';
import { callIdBytes } from '../payments/solana-gateway.js';
import type { paymentSummarySchema } from '../payments/schema.js';
import type { z } from 'zod';
import { sessionSummarySchema } from '../consultations/schema.js';

export type BuyerQuote = z.infer<typeof paymentSummarySchema>;
export class BuyerPaymentError extends Error {
  constructor(
    readonly code: string,
    readonly recovery?: Record<string, string>,
  ) {
    super(code);
  }
}
export interface BuyerPaymentSigner {
  readonly wallet: string;
  readonly totalBudget: bigint;
  deposit(callId: string, quote: BuyerQuote, registerIntent: (signature: string, lastValidBlockHeight: string) => Promise<void>): Promise<string>;
  explorerUrl(signature: string): string | null;
}
export interface BuyerConfig {
  network: SolanaScriptConfig;
  keypairPath: string;
  mint: Address;
  feeRecipient: Address;
  totalBudget: bigint;
}
const MAX_AMOUNT = 9_223_372_036_854_775_807n;

/** Buyer configuration is independent of the backend authority and database. */
export function loadBuyerConfig(env: NodeJS.ProcessEnv): BuyerConfig {
  if (env.ASKHUMAN_MAX_SPEND_PER_CALL !== undefined) throw new BuyerPaymentError('BUYER_BUDGET_CONFIG_MIGRATION_REQUIRED');
  if (env.SOLANA_CLUSTER !== 'devnet') throw new BuyerPaymentError('BUYER_DEVNET_REQUIRED');
  for (const name of [
    'SOLANA_RPC_URL',
    'SOLANA_PROGRAM_ID',
    'SOLANA_TEST_MINT',
    'SOLANA_FEE_RECIPIENT',
    'SOLANA_BUYER_KEYPAIR',
    'ASKHUMAN_TOTAL_BUDGET',
  ]) {
    if (!env[name]?.trim()) throw new BuyerPaymentError(`${name}_REQUIRED`);
  }
  if (env.SOLANA_PROGRAM_ID !== PROGRAM) throw new BuyerPaymentError('PROGRAM_ID_MISMATCH');
  const value = env.ASKHUMAN_TOTAL_BUDGET!;
  if (!/^\d+$/.test(value) || BigInt(value) < 1n || BigInt(value) > MAX_AMOUNT)
    throw new BuyerPaymentError('BUYER_SPEND_LIMIT_INVALID');
  if (!path.isAbsolute(env.SOLANA_BUYER_KEYPAIR!))
    throw new BuyerPaymentError('BUYER_KEYPAIR_PATH_INVALID');
  try {
    return {
      network: loadSolanaScriptConfig(env),
      keypairPath: assertPathOutsideRepository(env.SOLANA_BUYER_KEYPAIR!, 'SOLANA_BUYER_KEYPAIR'),
      mint: address(env.SOLANA_TEST_MINT!),
      feeRecipient: address(env.SOLANA_FEE_RECIPIENT!),
      totalBudget: BigInt(value),
    };
  } catch {
    throw new BuyerPaymentError('BUYER_CONFIG_INVALID');
  }
}

/** Loads an existing dedicated test-network key; never creates or logs one. */
export async function loadBuyerKeypair(filePath: string): Promise<KeyPairSigner> {
  try {
    if (!path.isAbsolute(filePath)) throw new Error('Absolute path required');
    assertPathOutsideRepository(filePath, 'SOLANA_BUYER_KEYPAIR');
    const resolved = assertPathOutsideRepository(await realpath(filePath), 'SOLANA_BUYER_KEYPAIR');
    const raw: unknown = JSON.parse(await readFile(resolved, 'utf8'));
    if (
      !Array.isArray(raw) ||
      raw.length !== 64 ||
      raw.some((v) => !Number.isInteger(v) || v < 0 || v > 255)
    )
      throw new Error('Invalid keypair');
    return await createKeyPairSignerFromBytes(Uint8Array.from(raw as number[]));
  } catch {
    throw new BuyerPaymentError('BUYER_KEYPAIR_INVALID');
  }
}

export class SolanaBuyer implements BuyerPaymentSigner {
  get totalBudget(): bigint { return this.config.totalBudget; }
  readonly wallet: Address;
  constructor(
    readonly rpc: SafeSolanaRpc,
    readonly config: BuyerConfig,
    private readonly signer: KeyPairSigner,
  ) {
    this.wallet = signer.address;
  }

  static async create(env: NodeJS.ProcessEnv): Promise<SolanaBuyer> {
    const config = loadBuyerConfig(env);
    const buyer = new SolanaBuyer(
      createSafeRpc(config.network),
      config,
      await loadBuyerKeypair(config.keypairPath),
    );
    await buyer.initialize();
    return buyer;
  }

  async initialize(): Promise<void> {
    try {
      await assertSafeSolanaRpc(this.rpc, this.config.network);
      const program = await fetchEncodedAccount(this.rpc, PROGRAM, { commitment: 'finalized' });
      if (
        !program.exists ||
        !program.executable ||
        program.programAddress !== LOADER_V3_PROGRAM_ADDRESS
      )
        throw new BuyerPaymentError('PROGRAM_UNAVAILABLE');
      await this.verifyConfig();
      const mint = await fetchEncodedAccount(this.rpc, this.config.mint, {
        commitment: 'finalized',
      });
      if (!mint.exists || mint.programAddress !== TOKEN_PROGRAM_ADDRESS || mint.data.length !== 82)
        throw new BuyerPaymentError('MINT_INVALID');
      const decoded = getMintDecoder().decode(mint.data);
      if (!decoded.isInitialized || decoded.decimals !== 6 || !isNone(decoded.freezeAuthority))
        throw new BuyerPaymentError('MINT_INVALID');
    } catch (error) {
      throw error instanceof BuyerPaymentError
        ? error
        : new BuyerPaymentError(error instanceof SolanaOperationError ? error.code : 'BUYER_STARTUP_FAILED');
    }
  }

  private async verifyConfig() {
    const config = await readConfig(this.rpc, await configAddress());
    if (config.mint !== this.config.mint || config.feeRecipient !== this.config.feeRecipient)
      throw new BuyerPaymentError('CONFIG_MISMATCH');
    if (config.authority === this.wallet)
      throw new BuyerPaymentError('BUYER_AUTHORITY_KEY_FORBIDDEN');
  }

  explorerUrl(tx: string): string | null {
    return this.config.network.cluster === 'devnet'
      ? `https://explorer.solana.com/tx/${encodeURIComponent(tx)}?cluster=devnet`
      : null;
  }

  async deposit(callId: string, quote: BuyerQuote, registerIntent: (signature: string, lastValidBlockHeight: string) => Promise<void>): Promise<string> {
    let tx: Signature | null = null;
    const recovery = { callId, escrow: quote.escrow };
    try {
      // Quote data is untrusted. Validate all spending terms before signing.
      const fund = this.parseAmount(quote.fundAmount, true);
      const fee = this.parseAmount(quote.feeAmount, false);
      if (fund + fee > this.config.totalBudget)
        throw new BuyerPaymentError('PAYMENT_SPEND_LIMIT_EXCEEDED');
      const parsedSession = sessionSummarySchema.safeParse(quote.sessionBudget);
      const session = parsedSession.success ? parsedSession.data : undefined;
      if (!session || !quote.sessionId || session.sessionId !== quote.sessionId || session.buyerWallet !== this.wallet ||
        session.status !== 'active' || Date.parse(session.waitUntil) <= Date.now() || typeof registerIntent !== 'function')
        throw new BuyerPaymentError('SESSION_AUTHORIZATION_REQUIRED');
      if (session.general.totalAmount !== this.totalBudget.toString()) throw new BuyerPaymentError('BUDGET_CONFIG_MISMATCH');
      if (session.general.overcommitted || session.general.reconciliationRequired ||
        BigInt(session.general.spentAmount)+BigInt(session.general.reservedAmount) > this.totalBudget ||
        BigInt(session.budgetAmount) > this.totalBudget ||
        BigInt(session.reservedAmount) < fund+fee || BigInt(session.spentAmount)+BigInt(session.reservedAmount) > BigInt(session.budgetAmount))
        throw new BuyerPaymentError('SESSION_BUDGET_EXCEEDED');
      if (quote.depositSignature) throw new BuyerPaymentError('DEPOSIT_INTENT_EXISTS', { ...recovery, depositSignature: quote.depositSignature });
      if (
        quote.status !== 'awaiting_deposit' ||
        !Number.isInteger(quote.round) || quote.round < 1 || quote.round > 2_147_483_647 ||
        quote.buyerWallet !== this.wallet
      )
        throw new BuyerPaymentError('PAYMENT_QUOTE_INVALID');
      const expert = address(quote.expertWallet);
      const deadlineMs = Date.parse(quote.deadlineAt);
      const expiresMs = Date.parse(quote.depositExpiresAt);
      if (
        !Number.isSafeInteger(deadlineMs) ||
        deadlineMs % 1000 !== 0 ||
        !Number.isSafeInteger(expiresMs) ||
        expiresMs <= Date.now() ||
        deadlineMs <= expiresMs
      )
        throw new BuyerPaymentError('PAYMENT_QUOTE_EXPIRED');
      const addresses = await roundAddresses(callIdBytes(callId), quote.round);
      if (quote.escrow !== addresses.escrow) throw new BuyerPaymentError('PAYMENT_ESCROW_MISMATCH');
      await assertSafeSolanaRpc(this.rpc, this.config.network);
      await this.verifyConfig();
      const now = await chainTime(this.rpc);
      const deadline = BigInt(deadlineMs / 1000);
      if (deadline <= now || deadline > now + 86_400n)
        throw new BuyerPaymentError('PAYMENT_DEADLINE_INVALID');
      const buyerToken = (
        await findAssociatedTokenPda({
          owner: this.wallet,
          mint: this.config.mint,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
        })
      )[0];
      await assertBuyerTokenFunding(this.rpc, buyerToken, this.wallet, this.config.mint, fund + fee);
      const [escrowRent, vaultRent] = await Promise.all([
        this.rpc.getMinimumBalanceForRentExemption(267n).send(),
        this.rpc.getMinimumBalanceForRentExemption(165n).send(),
      ]);
      await assertSolFunding(this.rpc, this.wallet, escrowRent + vaultRent + 5_000n, 'BUYER_SOL_INSUFFICIENT');
      const prepared = await prepareAndSimulateTransaction(this.rpc, this.signer, [
        getOpenCallInstruction({
          buyer: this.signer,
          config: await configAddress(),
          mint: this.config.mint,
          buyerToken,
          ...addresses,
          callId: callIdBytes(callId),
          round: quote.round,
          fund,
          fee,
          deadline,
          experts: [expert],
        }),
      ]);
      await assertSolFunding(this.rpc, this.wallet, escrowRent + vaultRent + BigInt(prepared.estimatedFeeLamports), 'BUYER_SOL_INSUFFICIENT');
      tx = prepared.signature;
      if (!tx) throw new BuyerPaymentError('DEPOSIT_SIGNATURE_MISSING');
      if (Date.now() >= expiresMs) throw new BuyerPaymentError('PAYMENT_QUOTE_EXPIRED');
      await registerIntent(tx, prepared.lastValidBlockHeight.toString());
      const submitted = await this.rpc
        .sendTransaction(prepared.wireTransaction, {
          encoding: 'base64',
          maxRetries: 3n,
          preflightCommitment: 'confirmed',
          skipPreflight: false,
        })
        .send();
      if (submitted !== tx) throw new BuyerPaymentError('DEPOSIT_SIGNATURE_MISMATCH');
      await waitForCommitment(this.rpc, tx, 'confirmed', 40_000);
      return tx;
    } catch (error) {
      throw new BuyerPaymentError(
        error instanceof BuyerPaymentError || error instanceof SolanaOperationError ? error.code : 'DEPOSIT_NOT_CONFIRMED',
        { ...recovery, ...(tx ? { depositSignature: tx } : {}) },
      );
    }
  }

  private parseAmount(value: string, positive: boolean): bigint {
    if (!/^\d+$/.test(value)) throw new BuyerPaymentError('PAYMENT_AMOUNT_INVALID');
    const parsed = BigInt(value);
    if (parsed > MAX_AMOUNT || parsed < (positive ? 1n : 0n))
      throw new BuyerPaymentError('PAYMENT_AMOUNT_INVALID');
    return parsed;
  }

  /** No API/database/authority dependency: the chain authorizes the buyer refund. */
  async prepareRefund(escrowAddress: Address) {
    await assertSafeSolanaRpc(this.rpc, this.config.network);
    await this.verifyConfig();
    const state = await readEscrow(this.rpc, escrowAddress);
    if (state.buyer !== this.wallet || state.mint !== this.config.mint)
      throw new BuyerPaymentError('REFUND_BUYER_MISMATCH');
    if (state.status !== EscrowStatus.Open) throw new BuyerPaymentError('REFUND_ESCROW_CLOSED');
    if ((await chainTime(this.rpc)) <= state.deadline + SETTLE_GRACE_SECONDS)
      throw new BuyerPaymentError('REFUND_TOO_EARLY');
    const { vault } = await roundAddresses(Uint8Array.from(state.callId), state.round);
    const buyerToken = (
      await findAssociatedTokenPda({
        owner: this.wallet,
        mint: this.config.mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      })
    )[0];
    const instruction = getRefundInstruction({
      signer: this.signer,
      config: await configAddress(),
      escrow: escrowAddress,
      vault,
      mint: this.config.mint,
      buyer: this.wallet,
      buyerToken,
    });
    const prepared = await prepareAndSimulateTransaction(this.rpc, this.signer, [instruction], {
      sign: false,
    });
    return { state, instruction, prepared };
  }

  async executeRefund(escrowAddress: Address) {
    const { instruction } = await this.prepareRefund(escrowAddress);
    const prepared = await prepareAndSimulateTransaction(this.rpc, this.signer, [instruction]);
    if (!prepared.signature) throw new BuyerPaymentError('REFUND_SIGNATURE_MISSING');
    const tx = prepared.signature;
    try {
      const submitted = await this.rpc
        .sendTransaction(prepared.wireTransaction, {
          encoding: 'base64',
          maxRetries: 3n,
          preflightCommitment: 'confirmed',
          skipPreflight: false,
        })
        .send();
      if (submitted !== tx) throw new BuyerPaymentError('REFUND_SIGNATURE_MISMATCH');
      await waitForCommitment(this.rpc, tx, 'finalized');
      const receipt = await readEscrow(this.rpc, escrowAddress);
      const { vault } = await roundAddresses(Uint8Array.from(receipt.callId), receipt.round);
      const account = await fetchEncodedAccount(this.rpc, vault, { commitment: 'finalized' });
      if (
        receipt.status !== EscrowStatus.Refunded ||
        account.exists ||
        receipt.buyer !== this.wallet ||
        receipt.mint !== this.config.mint ||
        receipt.feePaid !== 0n ||
        receipt.payouts.some((amount) => amount !== 0n) ||
        receipt.refundedAmount < receipt.fund + receipt.fee ||
        receipt.closedAt <= receipt.deadline + SETTLE_GRACE_SECONDS
      )
        throw new BuyerPaymentError('REFUND_NOT_VERIFIED');
      return {
        signature: tx,
        refundedAmount: receipt.refundedAmount.toString(),
        explorerUrl: this.explorerUrl(tx),
      };
    } catch (error) {
      throw new BuyerPaymentError(
        error instanceof BuyerPaymentError || error instanceof SolanaOperationError ? error.code : 'REFUND_NOT_CONFIRMED',
        { escrow: escrowAddress, refundSignature: tx },
      );
    }
  }
}
