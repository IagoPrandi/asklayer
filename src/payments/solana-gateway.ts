import { readFile, realpath } from 'node:fs/promises';
import { LOADER_V3_PROGRAM_ADDRESS } from '@solana-program/loader-v3';
import {
  AccountRole,
  address,
  fetchEncodedAccount,
  getBase58Encoder,
  createKeyPairSignerFromBytes,
  isNone,
  signature,
  type Address,
  type KeyPairSigner,
  type Signature,
  type Base64EncodedWireTransaction,
  type Instruction,
} from '@solana/kit';
import {
  AccountState,
  TOKEN_PROGRAM_ADDRESS,
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  getMintDecoder,
  getTokenDecoder,
} from '@solana-program/token';
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS as PROGRAM,
  ESCROW_DISCRIMINATOR,
  EscrowStatus,
  getEscrowDecoder,
  getRefundInstruction,
  getSettleInstruction,
  OPEN_CALL_DISCRIMINATOR,
  SETTLE_DISCRIMINATOR,
  REFUND_DISCRIMINATOR,
} from '../solana/generated/index.js';
import {
  configAddress,
  readConfig,
  roundAddresses,
} from '../solana/escrow-client.js';
import {
  assertSafeSolanaRpc,
  assertPathOutsideRepository,
  createSafeRpc,
  loadSolanaScriptConfig,
  type SafeSolanaRpc,
  type SolanaScriptConfig,
} from '../solana/network.js';
import { prepareAndSimulateTransaction } from '../solana/transactions.js';
import { SolanaOperationError } from '../solana/errors.js';
import { assertSolFunding } from '../solana/funding.js';
import type { DatabasePool } from '../db/pool.js';
import type {
  PaymentGateway,
  PaymentObservation,
  PaymentQuote,
} from './gateway.js';
import type { PaymentTelemetry } from './telemetry.js';
import { loadPaymentConfig } from './config.js';

export class PaymentGatewayError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
interface Submission {
  kind: 'settle' | 'refund';
  signature: string;
  wire_transaction: string;
  last_valid_block_height: string;
}
const bytesMatch = (data: ArrayLike<number>, expected: ArrayLike<number>) =>
  Array.from(expected).every((b, i) => data[i] === b);

export function callIdBytes(callId: string): Uint8Array {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      callId,
    )
  )
    throw new PaymentGatewayError('CALL_ID_INVALID');
  return Buffer.from(callId.replaceAll('-', ''), 'hex');
}

/** The backend holds only the authority. It cannot construct or sign deposits. */
export class SolanaEscrowGateway implements PaymentGateway {
  get cluster(): 'devnet' | 'localnet' {
    return this.network.cluster;
  }

  constructor(
    readonly rpc: SafeSolanaRpc,
    private readonly network: SolanaScriptConfig,
    private readonly authority: KeyPairSigner,
    readonly mint: Address,
    readonly feeRecipient: Address,
    private readonly pool: DatabasePool,
    private readonly telemetry?: PaymentTelemetry,
  ) {}

  static async create(
    pool: DatabasePool,
    env: NodeJS.ProcessEnv,
    telemetry?: PaymentTelemetry,
  ) {
    try {
      if (!loadPaymentConfig(env))
        throw new PaymentGatewayError('PAYMENTS_DISABLED');
      if (env.SOLANA_PROGRAM_ID !== PROGRAM)
        throw new PaymentGatewayError('PROGRAM_ID_MISMATCH');
      const keyPath = assertPathOutsideRepository(
        await realpath(env.SOLANA_AUTHORITY_KEYPAIR!),
        'SOLANA_AUTHORITY_KEYPAIR',
      );
      const raw: unknown = JSON.parse(await readFile(keyPath, 'utf8'));
      if (
        !Array.isArray(raw) ||
        raw.length !== 64 ||
        raw.some((v) => !Number.isInteger(v) || v < 0 || v > 255)
      )
        throw new PaymentGatewayError('AUTHORITY_KEYPAIR_INVALID');
      const authority = await createKeyPairSignerFromBytes(
        Uint8Array.from(raw as number[]),
      );
      const network = loadSolanaScriptConfig(env);
      const gateway = new SolanaEscrowGateway(
        createSafeRpc(network),
        network,
        authority,
        address(env.SOLANA_TEST_MINT!),
        address(env.SOLANA_FEE_RECIPIENT!),
        pool,
        telemetry,
      );
      await gateway.initialize();
      return gateway;
    } catch (error) {
      throw error instanceof PaymentGatewayError
        ? error
        : new PaymentGatewayError(error instanceof SolanaOperationError ? error.code : 'PAYMENT_STARTUP_FAILED');
    }
  }

  async initialize(): Promise<void> {
    await this.safe('PAYMENT_STARTUP_FAILED', async () => {
      await assertSafeSolanaRpc(this.rpc, this.network);
      const program = await fetchEncodedAccount(this.rpc, PROGRAM, {
        commitment: 'finalized',
      });
      if (
        !program.exists ||
        !program.executable ||
        program.programAddress !== LOADER_V3_PROGRAM_ADDRESS
      )
        throw new PaymentGatewayError('PROGRAM_UNAVAILABLE');
      const config = await readConfig(this.rpc, await configAddress());
      if (
        config.authority !== this.authority.address ||
        config.mint !== this.mint ||
        config.feeRecipient !== this.feeRecipient
      )
        throw new PaymentGatewayError('CONFIG_MISMATCH');
      const mint = await fetchEncodedAccount(this.rpc, this.mint, {
        commitment: 'finalized',
      });
      if (
        !mint.exists ||
        mint.programAddress !== TOKEN_PROGRAM_ADDRESS ||
        mint.data.length !== 82
      )
        throw new PaymentGatewayError('MINT_INVALID');
      const state = getMintDecoder().decode(mint.data);
      if (
        !state.isInitialized ||
        state.decimals !== 6 ||
        !isNone(state.freezeAuthority)
      )
        throw new PaymentGatewayError('MINT_INVALID');
    });
  }

  async deriveEscrow(quote: PaymentQuote): Promise<string> {
    return (await roundAddresses(callIdBytes(quote.callId), quote.round))
      .escrow;
  }

  async verifyDeposit(
    quote: PaymentQuote,
    escrowAddress: string,
    tx: string,
  ): Promise<void> {
    await this.safe('DEPOSIT_NOT_VERIFIED', async () => {
      const transaction = await this.rpc
        .getTransaction(signature(tx), {
          commitment: 'confirmed',
          encoding: 'json',
          maxSupportedTransactionVersion: 0,
        })
        .send();
      if (
        !transaction?.meta ||
        transaction.meta.err !== null ||
        !this.hasInstruction(
          transaction.transaction.message,
          escrowAddress,
          OPEN_CALL_DISCRIMINATOR,
        ) ||
        !transaction.transaction.message.accountKeys
          .slice(
            0,
            transaction.transaction.message.header.numRequiredSignatures,
          )
          .includes(address(quote.buyerWallet))
      )
        throw new PaymentGatewayError('DEPOSIT_NOT_VERIFIED');
    });
  }

  async depositSignature(escrowAddress: string): Promise<string> {
    return this.safe('DEPOSIT_NOT_VERIFIED', () =>
      this.findReceipt(escrowAddress, 'open', false),
    );
  }

  async depositCannotLand(quote: PaymentQuote, escrowAddress: string): Promise<boolean> {
    return this.safe('DEPOSIT_RECONCILIATION_FAILED', async () => {
      const slot = await this.rpc.getSlot({ commitment: 'finalized' }).send();
      const time = await this.rpc.getBlockTime(slot).send();
      if (time === null || time <= BigInt(Math.floor(quote.deadline.getTime()/1000))) return false;
      // Do not trust a client-supplied block height to release money. After the
      // finalized program deadline, no open_call for these terms can succeed.
      return await this.readAccounts(quote, escrowAddress, 'finalized') === null &&
        await this.readAccounts(quote, escrowAddress, 'confirmed') === null;
    });
  }

  async depositRent(): Promise<{ escrowRentLamports: string; vaultRentLamports: string }> {
    return this.safe('PAYMENT_COST_QUERY_FAILED', async () => {
      const [escrow, vault] = await Promise.all([
        this.rpc.getMinimumBalanceForRentExemption(267n).send(), this.rpc.getMinimumBalanceForRentExemption(165n).send(),
      ]);
      return { escrowRentLamports: escrow.toString(), vaultRentLamports: vault.toString() };
    });
  }

  async read(
    quote: PaymentQuote,
    escrowAddress: string,
  ): Promise<PaymentObservation> {
    return this.safe('PAYMENT_READ_FAILED', async () => {
      // One RPC response gives a coherent escrow/vault view at each commitment.
      let result = await this.readAccounts(quote, escrowAddress, 'finalized');
      if (!result || result.state.status === EscrowStatus.Open) {
        const confirmed = await this.readAccounts(
          quote,
          escrowAddress,
          'confirmed',
        );
        if (result && !confirmed)
          throw new PaymentGatewayError('CHAIN_RECONCILIATION_PENDING');
        result = confirmed;
      }
      if (!result) return { status: 'absent' };
      const { state, termsMatch, finalized } = result;
      if (state.status === EscrowStatus.Open)
        return { status: termsMatch ? 'open' : 'divergent' };
      const kind = state.status === EscrowStatus.Settled ? 'settle' : 'refund';
      if (kind === 'settle' && !termsMatch)
        throw new PaymentGatewayError('SETTLEMENT_MISMATCH');
      const tx = await this.findReceipt(escrowAddress, kind, finalized);
      if (kind === 'refund')
        return { status: 'refunded', finalized, signature: tx };
      if (
        state.feePaid !== quote.feeAmount ||
        state.payouts[0] !== quote.fundAmount ||
        state.payouts.slice(1).some((v) => v !== 0n) ||
        state.closedAt > state.deadline + 300n
      )
        throw new PaymentGatewayError('SETTLEMENT_MISMATCH');
      return {
        status: 'settled',
        finalized,
        signature: tx,
        payouts: [{ wallet: quote.expertWallet, amount: state.payouts[0] }],
      };
    });
  }

  private async readAccounts(
    quote: PaymentQuote,
    escrowAddress: string,
    commitment: 'confirmed' | 'finalized',
  ) {
    const expected = await roundAddresses(
      callIdBytes(quote.callId),
      quote.round,
    );
    if (expected.escrow !== escrowAddress)
      throw new PaymentGatewayError('ESCROW_IDENTITY_MISMATCH');
    const response = await this.rpc
      .getMultipleAccounts([expected.escrow, expected.vault], {
        encoding: 'base64',
        commitment,
      })
      .send();
    const [escrow, vault] = response.value;
    if (!escrow) return null;
    const data = Buffer.from(escrow.data[0], 'base64');
    if (
      escrow.owner !== PROGRAM ||
      escrow.executable ||
      data.length !== 267 ||
      !bytesMatch(data, ESCROW_DISCRIMINATOR)
    )
      throw new PaymentGatewayError('ESCROW_ACCOUNT_INVALID');
    const state = getEscrowDecoder().decode(data);
    if (
      state.buyer !== quote.buyerWallet ||
      state.mint !== this.mint ||
      state.round !== quote.round ||
      !bytesMatch(state.callId, callIdBytes(quote.callId)) ||
      state.experts.length < 1 ||
      state.experts.length > 3 ||
      new Set(state.experts).size !== state.experts.length
    )
      throw new PaymentGatewayError('ESCROW_IDENTITY_MISMATCH');
    let termsMatch =
      state.fund === quote.fundAmount &&
      state.fee === quote.feeAmount &&
      state.deadline === BigInt(quote.deadline.getTime() / 1000) &&
      state.experts.length === 1 &&
      state.experts[0] === quote.expertWallet;
    if (state.status === EscrowStatus.Open) {
      if (!vault || vault.owner !== TOKEN_PROGRAM_ADDRESS || vault.executable)
        throw new PaymentGatewayError('VAULT_INVALID');
      const vaultData = Buffer.from(vault.data[0], 'base64');
      if (vaultData.length !== 165)
        throw new PaymentGatewayError('VAULT_INVALID');
      const token = getTokenDecoder().decode(vaultData);
      if (
        token.owner !== expected.escrow ||
        token.mint !== this.mint ||
        token.state !== AccountState.Initialized ||
        !isNone(token.delegate) ||
        !isNone(token.closeAuthority)
      )
        throw new PaymentGatewayError('VAULT_INVALID');
      termsMatch &&= token.amount >= state.fund + state.fee;
      if (
        state.closedAt !== 0n ||
        state.feePaid !== 0n ||
        state.refundedAmount !== 0n ||
        state.payouts.some((v) => v !== 0n)
      )
        throw new PaymentGatewayError('ESCROW_ACCOUNT_INVALID');
    } else if (
      state.status === EscrowStatus.Settled ||
      state.status === EscrowStatus.Refunded
    ) {
      if (vault || state.closedAt <= 0n)
        throw new PaymentGatewayError('RECEIPT_INVALID');
      if (
        state.status === EscrowStatus.Refunded &&
        (state.feePaid !== 0n ||
          state.payouts.some((v) => v !== 0n) ||
          state.refundedAmount < state.fund + state.fee)
      )
        throw new PaymentGatewayError('RECEIPT_INVALID');
    } else throw new PaymentGatewayError('ESCROW_ACCOUNT_INVALID');
    return { state, termsMatch, finalized: commitment === 'finalized' };
  }

  private hasInstruction(
    message: {
      accountKeys: readonly Address[];
      instructions: readonly {
        programIdIndex: number;
        accounts: readonly number[];
        data: string;
      }[];
    },
    escrow: string,
    discriminator: ArrayLike<number>,
  ) {
    return message.instructions.some(
      (i) =>
        message.accountKeys[i.programIdIndex] === PROGRAM &&
        message.accountKeys[i.accounts[2]!] === escrow &&
        bytesMatch(getBase58Encoder().encode(i.data), discriminator),
    );
  }

  private async findReceipt(
    escrow: string,
    kind: 'open' | 'settle' | 'refund',
    finalized: boolean,
  ): Promise<string> {
    const commitment = finalized ? 'finalized' : 'confirmed';
    const history = await this.rpc
      .getSignaturesForAddress(address(escrow), { commitment, limit: 100 })
      .send();
    for (const item of history) {
      if (item.err !== null) continue;
      const tx = await this.rpc
        .getTransaction(item.signature, {
          commitment,
          encoding: 'json',
          maxSupportedTransactionVersion: 0,
        })
        .send();
      if (
        tx?.meta &&
        tx.meta.err === null &&
        this.hasInstruction(
          tx.transaction.message,
          escrow,
          kind === 'open'
            ? OPEN_CALL_DISCRIMINATOR
            : kind === 'settle'
              ? SETTLE_DISCRIMINATOR
              : REFUND_DISCRIMINATOR,
        )
      )
        return item.signature;
    }
    throw new PaymentGatewayError('RECEIPT_TRANSACTION_MISSING');
  }

  async settle(quote: PaymentQuote, escrow: string): Promise<void> {
    await this.submit(quote, escrow, 'settle');
  }
  async refund(quote: PaymentQuote, escrow: string): Promise<void> {
    await this.submit(quote, escrow, 'refund');
  }

  private async submit(
    quote: PaymentQuote,
    escrow: string,
    kind: 'settle' | 'refund',
  ): Promise<void> {
    await this.safe(
      kind === 'settle' ? 'SETTLEMENT_FAILED' : 'REFUND_FAILED',
      async () => {
        const observation = await this.read(quote, escrow);
        if (
          observation.status === 'settled' ||
          observation.status === 'refunded'
        )
          return;
        if (
          observation.status !== 'open' &&
          !(kind === 'refund' && observation.status === 'divergent')
        )
          throw new PaymentGatewayError('DEPOSIT_MISMATCH');
        // Persist the signed wire bytes BEFORE sending. A retry reuses the same
        // signature until finalized failure or finalized blockhash expiry.
        const previous = (
          await this.pool.query<Submission>(
            'SELECT * FROM payment_submissions WHERE escrow_address = $1',
            [escrow],
          )
        ).rows;
        for (const pending of previous) {
          const status = (
            await this.rpc
              .getSignatureStatuses([signature(pending.signature)], {
                searchTransactionHistory: true,
              })
              .send()
          ).value[0];
          if (status?.confirmationStatus === 'finalized') {
            if (status.err === null)
              throw new PaymentGatewayError('CHAIN_RECONCILIATION_PENDING');
          } else if (
            status ||
            (await this.rpc
              .getBlockHeight({ commitment: 'finalized' })
              .send()) <= BigInt(pending.last_valid_block_height)
          ) {
            if (pending.kind !== kind)
              throw new PaymentGatewayError('CHAIN_RECONCILIATION_PENDING');
            await this.send(
              signature(pending.signature),
              pending.wire_transaction,
              quote,
              escrow,
              kind,
            );
            return;
          }
          await this.pool.query(
            'DELETE FROM payment_submissions WHERE signature = $1',
            [pending.signature],
          );
        }
        const ata = async (owner: Address) =>
          (
            await findAssociatedTokenPda({
              owner,
              mint: this.mint,
              tokenProgram: TOKEN_PROGRAM_ADDRESS,
            })
          )[0];
        if (
          (
            await this.rpc
              .getBalance(this.authority.address, { commitment: 'confirmed' })
              .send()
          ).value < 5_000n
        )
          throw new PaymentGatewayError('AUTHORITY_SOL_INSUFFICIENT');
        const buyer = address(quote.buyerWallet);
        const buyerToken = await ata(buyer);
        const config = await configAddress();
        const { vault } = await roundAddresses(
          callIdBytes(quote.callId),
          quote.round,
        );
        const owners =
          kind === 'settle'
            ? [buyer, this.feeRecipient, address(quote.expertWallet)]
            : [buyer];
        const uniqueOwners = [...new Set(owners)];
        const accounts = await Promise.all(uniqueOwners.map(async (owner) =>
          fetchEncodedAccount(this.rpc, await ata(owner), { commitment: 'confirmed' })));
        const rent = await this.rpc.getMinimumBalanceForRentExemption(165n).send();
        const requiredRent = BigInt(accounts.filter((account) => !account.exists).length) * rent;
        await assertSolFunding(this.rpc, this.authority.address, requiredRent + 5_000n, 'AUTHORITY_SOL_INSUFFICIENT');
        const instructions: Instruction[] = await Promise.all(
          uniqueOwners.map(async (owner) =>
            getCreateAssociatedTokenIdempotentInstruction({
              payer: this.authority,
              ata: await ata(owner),
              owner,
              mint: this.mint,
            }),
          ),
        );
        if (kind === 'settle') {
          const instruction = getSettleInstruction({
            authority: this.authority,
            config,
            escrow: address(escrow),
            mint: this.mint,
            vault,
            buyer,
            buyerToken,
            feeToken: await ata(this.feeRecipient),
            validExperts: [address(quote.expertWallet)],
          });
          instructions.push({
            ...instruction,
            accounts: [
              ...instruction.accounts,
              {
                address: await ata(address(quote.expertWallet)),
                role: AccountRole.WRITABLE,
              },
            ],
          });
        } else
          instructions.push(
            getRefundInstruction({
              signer: this.authority,
              config,
              escrow: address(escrow),
              mint: this.mint,
              vault,
              buyer,
              buyerToken,
            }),
          );
        const prepared = await prepareAndSimulateTransaction(
          this.rpc,
          this.authority,
          instructions,
        );
        await assertSolFunding(this.rpc, this.authority.address, requiredRent + BigInt(prepared.estimatedFeeLamports), 'AUTHORITY_SOL_INSUFFICIENT');
        if (!prepared.signature)
          throw new PaymentGatewayError('SIGNATURE_MISSING');
        await this.pool.query(
          `INSERT INTO payment_submissions (escrow_address,kind,signature,wire_transaction,last_valid_block_height) VALUES ($1,$2,$3,$4,$5)`,
          [
            escrow,
            kind,
            prepared.signature,
            prepared.wireTransaction,
            prepared.lastValidBlockHeight.toString(),
          ],
        );
        await this.send(
          prepared.signature,
          prepared.wireTransaction,
          quote,
          escrow,
          kind,
        );
      },
    );
  }

  private async send(
    tx: Signature,
    wire: string,
    quote: PaymentQuote,
    escrow: string,
    kind: string,
  ) {
    const start = Date.now();
    const returned = await this.rpc
      .sendTransaction(wire as Base64EncodedWireTransaction, {
        encoding: 'base64',
        skipPreflight: false,
        preflightCommitment: 'confirmed',
        maxRetries: 3n,
      })
      .send();
    if (returned !== tx) throw new PaymentGatewayError('SIGNATURE_MISMATCH');
    this.telemetry?.({
      stage: `${kind}_sent`,
      callId: quote.callId,
      escrow,
      signature: tx,
      durationMs: Date.now() - start,
    });
  }

  private async safe<T>(code: string, action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      throw error instanceof PaymentGatewayError
        ? error
        : new PaymentGatewayError(error instanceof SolanaOperationError ? error.code : code);
    }
  }
}
