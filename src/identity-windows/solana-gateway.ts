import {
  AccountRole, address, appendTransactionMessageInstructions, compileTransaction,
  createTransactionMessage, fetchEncodedAccount, generateKeyPairSigner,
  getBase64EncodedWireTransaction, getCompiledTransactionMessageDecoder, getTransactionDecoder, setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash, blockhash,
  type ReadonlyUint8Array, type Signature,
} from '@solana/kit';
import {
  AccountState, findAssociatedTokenPda, getTokenDecoder,
  getTransferCheckedInstruction, TOKEN_PROGRAM_ADDRESS,
} from '@solana-program/token';
import { configAddress, readConfig } from '../solana/escrow-client.js';
import type { SafeSolanaRpc } from '../solana/network.js';
import type { IdentityWindowGateway, IdentityRequest, IdentityTransaction } from './gateway.js';
import type { ObservedIdentityPayment } from '../preferences/domain.js';
import { identityComputeBudget } from './transaction-policy.js';

/** No signer or authority key is held here. Only the specialist's wallet signs. */
export class SolanaIdentityWindowGateway implements IdentityWindowGateway {
  constructor(private readonly rpc: SafeSolanaRpc) {}

  async terms() {
    const config = await readConfig(this.rpc, await configAddress());
    return { mint: config.mint, destinationOwner: config.feeRecipient };
  }

  private async transaction(request: IdentityRequest, lifetime: { blockhash: ReturnType<typeof blockhash>; lastValidBlockHeight: bigint }) {
    const payer = address(request.payerWallet);
    const mint = address(request.mint);
    const [source] = await findAssociatedTokenPda({ owner: payer, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    const [destination] = await findAssociatedTokenPda({ owner: address(request.destinationOwner), mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    const transfer = getTransferCheckedInstruction({ source, mint, destination, authority: payer, amount: request.amount, decimals: 6 });
    const instruction = { ...transfer, accounts: [...transfer.accounts, { address: address(request.reference), role: AccountRole.READONLY }] };
    // Already issued requests keep their original message and verification policy.
    // Never replace a live transaction with another payable signature.
    const stored = request.txMessage === null ? null :
      getCompiledTransactionMessageDecoder().decode(getTransactionDecoder().decode(Buffer.from(request.txMessage, 'base64')).messageBytes);
    const previouslyIssuedWithoutBudget = stored?.version === 'legacy' && stored.instructions.length === 1;
    const instructions = previouslyIssuedWithoutBudget ? [instruction] : [...identityComputeBudget(), instruction];
    const message = appendTransactionMessageInstructions(instructions,
      setTransactionMessageLifetimeUsingBlockhash(lifetime,
        setTransactionMessageFeePayer(payer, createTransactionMessage({ version: 'legacy' }))));
    return { transaction: compileTransaction(message), source, destination };
  }

  async build(request: IdentityRequest): Promise<IdentityTransaction> {
    const lifetime = (await this.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()).value;
    const { transaction, source, destination } = await this.transaction(request, lifetime);
    for (const [key, owner] of [[source, request.payerWallet], [destination, request.destinationOwner]] as const) {
      const account = await fetchEncodedAccount(this.rpc, key, { commitment: 'confirmed' });
      if (!account.exists || account.programAddress !== TOKEN_PROGRAM_ADDRESS || account.data.length !== 165)
        throw new Error('IDENTITY_TOKEN_ACCOUNT_MISSING');
      const state = getTokenDecoder().decode(account.data);
      if (state.mint !== request.mint || state.owner !== owner || state.state !== AccountState.Initialized)
        throw new Error('IDENTITY_TOKEN_ACCOUNT_INVALID');
    }
    const wire = getBase64EncodedWireTransaction(transaction);
    const simulation = await this.rpc.simulateTransaction(wire, { commitment: 'confirmed', encoding: 'base64', sigVerify: false }).send();
    if (simulation.value.err !== null) throw new Error('IDENTITY_SIMULATION_FAILED');
    return { transaction: wire, blockhash: lifetime.blockhash, lastValidBlockHeight: String(lifetime.lastValidBlockHeight) };
  }

  async isBlockhashExpired(height: string): Promise<boolean> {
    return await this.rpc.getBlockHeight({ commitment: 'finalized' }).send() > BigInt(height);
  }

  async findByReference(reference: string, request?: IdentityRequest) {
    if (!request) throw new Error('IDENTITY_REQUEST_TERMS_REQUIRED');
    // Reference spam or a degraded RPC must not stall paid-round recovery.
    const abortSignal = AbortSignal.timeout(10000);
    // Read the finalized bank beyond the lifetime BEFORE searching. A payment landing
    // just before expiry must be visible before absence can expire its request.
    const slot = await this.rpc.getSlot({ commitment: 'finalized' }).send({ abortSignal });
    const height = await this.rpc.getBlockHeight({ commitment: 'finalized', minContextSlot: slot }).send({ abortSignal });
    let before: Signature | undefined;
    for (let page = 0; page < 10; page++) {
      const signatures = await this.rpc.getSignaturesForAddress(address(reference), {
        commitment: 'finalized', minContextSlot: slot, limit: 100,
        ...(before ? { before } : {}),
      }).send({ abortSignal });
      for (const candidate of signatures) {
        const result = await this.rpc.getTransaction(candidate.signature, {
          commitment: 'finalized', encoding: 'base64', maxSupportedTransactionVersion: 0,
        }).send({ abortSignal });
        if (!result?.meta) throw new Error('IDENTITY_TRANSACTION_UNAVAILABLE');
        if (!request.txMessage || !request.txBlockhash || !request.txLastValidBlockHeight) continue;
        const expected = await this.transaction(request, {
          blockhash: blockhash(request.txBlockhash), lastValidBlockHeight: BigInt(request.txLastValidBlockHeight),
        });
        const decode = (wire: string) => getTransactionDecoder().decode(Buffer.from(wire, 'base64'));
        const received = decode(result.transaction[0]);
        const stored = decode(request.txMessage);
        const same = (a: ReadonlyUint8Array, b: ReadonlyUint8Array) => Buffer.from(a).equals(Buffer.from(b));
        // Full message equality binds fee payer, blockhash, reference, accounts, value,
        // mint, destination and ALL instructions. Manual/altered transfers never qualify.
        if (!same(received.messageBytes, expected.transaction.messageBytes) ||
            !same(stored.messageBytes, expected.transaction.messageBytes)) continue;
        const payment: ObservedIdentityPayment = {
          signature: candidate.signature, finalized: true, succeeded: result.meta.err === null,
          feePayer: request.payerWallet,
          unexpectedInstructions: result.meta.innerInstructions?.reduce((n, item) => n + item.instructions.length, 0) ?? 0,
          transfers: [{ sourceOwner: request.payerWallet, destinationOwner: request.destinationOwner, mint: request.mint, amount: request.amount }],
        };
        return { status: 'found' as const, payment,
          blockhashExpired: height > BigInt(request.txLastValidBlockHeight) };
      }
      if (signatures.length < 100) return { status: 'absent' as const,
        blockhashExpired: request.txLastValidBlockHeight !== null && height > BigInt(request.txLastValidBlockHeight) };
      before = signatures.at(-1)!.signature;
    }
    throw new Error('IDENTITY_REFERENCE_HISTORY_INCONCLUSIVE');
  }
}

export async function identityReference(): Promise<string> {
  return (await generateKeyPairSigner()).address;
}
