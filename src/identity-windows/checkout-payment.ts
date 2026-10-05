import {
  address, getBase64Encoder, getCompiledTransactionMessageDecoder, getPublicKeyFromAddress,
  getSignatureFromTransaction, getTransactionDecoder, verifySignature,
} from '@solana/kit';
import { findAssociatedTokenPda, getTransferCheckedInstructionDataDecoder, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import type { CheckoutDetails } from './checkout-types.js';
import { identityComputeBudget } from './transaction-policy.js';

export class CheckoutError extends Error {}

export interface CheckoutPaymentDependencies {
  assertDevnet(): Promise<void>;
  issue(account: string): Promise<string>;
  sign(transaction: Uint8Array): Promise<Uint8Array>;
  assertBlockhash(blockhash: string): Promise<void>;
  beforeSend(signature: string): void;
  send(transaction: Uint8Array): Promise<string>;
}

/** Check the transfer against the displayed snapshot before opening the wallet. */
export async function validateCheckoutTransaction(wire: Uint8Array, details: CheckoutDetails) {
  const transaction = getTransactionDecoder().decode(wire);
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes);
  const mismatch = () => new CheckoutError('The transaction does not match this payment request. Nothing was sent.');
  if (message.version !== 'legacy') throw mismatch();
  // Accept the original one-transfer profile only for previously issued requests.
  // New requests have exactly two fixed Compute Budget instructions and one transfer.
  if (message.instructions.length !== 1 && message.instructions.length !== 3) throw mismatch();
  if (message.instructions.length === 3) {
    for (const [index, expected] of identityComputeBudget().entries()) {
      const actual = message.instructions[index]!;
      if (message.staticAccounts[actual.programAddressIndex] !== expected.programAddress ||
          (actual.accountIndices?.length ?? 0) !== 0 || !actual.data ||
          actual.data.length !== expected.data.length ||
          !actual.data.every((value, offset) => value === expected.data[offset])) throw mismatch();
    }
  }
  const instruction = message.instructions.at(-1);
  if (message.header.numSignerAccounts !== 1 || message.header.numReadonlySignerAccounts !== 0 ||
      message.staticAccounts[0] !== details.payerWallet || !instruction ||
      message.staticAccounts[instruction.programAddressIndex] !== TOKEN_PROGRAM_ADDRESS ||
      !instruction.data || instruction.data.length !== 10 || instruction.accountIndices?.length !== 5)
    throw mismatch();
  const transfer = getTransferCheckedInstructionDataDecoder().decode(instruction.data);
  if (transfer.discriminator !== 12 || transfer.decimals !== 6 || transfer.amount !== BigInt(details.amount)) throw mismatch();
  const [source] = await findAssociatedTokenPda({ owner: address(details.payerWallet), mint: address(details.mint), tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const [destination] = await findAssociatedTokenPda({ owner: address(details.destinationOwner), mint: address(details.mint), tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const accounts = instruction.accountIndices.map(index => message.staticAccounts[index]);
  if ([source, details.mint, destination, details.payerWallet, details.reference].some((key, index) => accounts[index] !== key))
    throw mismatch();
  const readonlyStart = message.staticAccounts.length - message.header.numReadonlyNonSignerAccounts;
  if (instruction.accountIndices[4]! < readonlyStart || instruction.accountIndices[0]! >= readonlyStart ||
      instruction.accountIndices[2]! >= readonlyStart) throw mismatch();
  return { transaction, blockhash: message.lifetimeToken };
}

/** Only the browser submits, after the user signs and the original message is verified. */
export async function payForCheckout(details: CheckoutDetails, account: string, deps: CheckoutPaymentDependencies): Promise<string> {
  if (account !== details.payerWallet) throw new CheckoutError('Select the registered wallet in Phantom, then connect again.');
  if (details.cluster !== 'devnet' || details.status !== 'pending' || !details.canPay)
    throw new CheckoutError('This request cannot be paid. Send /unlock to the bot for a current request.');
  await deps.assertDevnet();
  const wire = new Uint8Array(getBase64Encoder().encode(await deps.issue(account)));
  const issued = await validateCheckoutTransaction(wire, details);
  await deps.assertBlockhash(issued.blockhash);
  // Wallet code must not mutate the bytes used for the post-signature comparison.
  const signedWire = await deps.sign(wire.slice());
  const signed = getTransactionDecoder().decode(signedWire);
  if (signed.messageBytes.length !== issued.transaction.messageBytes.length ||
      !signed.messageBytes.every((value, index) => value === issued.transaction.messageBytes[index]))
    {
      const before = getCompiledTransactionMessageDecoder().decode(issued.transaction.messageBytes);
      const after = getCompiledTransactionMessageDecoder().decode(signed.messageBytes);
      const count = (value: typeof before) => 'instructions' in value ? value.instructions.length : 'unknown';
      throw new CheckoutError(`Phantom changed the payment transaction. Nothing was sent. Send /unlock for a new request. If this repeats, report: instructions ${count(before)} to ${count(after)}; blockhash ${before.lifetimeToken === after.lifetimeToken ? 'unchanged' : 'changed'}; version ${before.version} to ${after.version}.`);
    }
  const signatureBytes = signed.signatures[address(account)];
  if (!signatureBytes || !await verifySignature(await getPublicKeyFromAddress(address(account)), signatureBytes, signed.messageBytes))
    throw new CheckoutError('The wallet did not return a valid signature. Nothing was sent.');
  // A slow signing prompt must not cause submission of an expired transaction.
  await deps.assertBlockhash(issued.blockhash);
  const signature = getSignatureFromTransaction(signed);
  // Preserve a public recovery identifier BEFORE any possible network submission.
  deps.beforeSend(signature);
  const received = await deps.send(signedWire);
  if (received !== signature) throw new CheckoutError('The network response did not match your transaction. Check the displayed signature before trying another payment.');
  return signature;
}
