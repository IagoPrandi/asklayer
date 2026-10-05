import { describe, expect, it, vi } from 'vitest';
import {
  AccountRole, address, appendTransactionMessageInstructions, blockhash, compileTransaction,
  createTransactionMessage, generateKeyPairSigner, getBase64EncodedWireTransaction, getSignatureFromTransaction,
  getTransactionDecoder, getTransactionEncoder, partiallySignTransaction,
  setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
} from '@solana/kit';
import { findAssociatedTokenPda, getTransferCheckedInstruction, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { payForCheckout, type CheckoutPaymentDependencies } from '../src/identity-windows/checkout-payment.js';
import type { CheckoutDetails } from '../src/identity-windows/checkout-types.js';
import { identityComputeBudget } from '../src/identity-windows/transaction-policy.js';
import { getSetComputeUnitLimitInstruction, getSetComputeUnitPriceInstruction } from '@solana-program/compute-budget';

async function fixture(budget: Instruction[] = [...identityComputeBudget()]) {
  const signer = await generateKeyPairSigner();
  const details: CheckoutDetails = {
    id: '12345678-1234-1234-1234-123456789abc', cluster: 'devnet', payerWallet: signer.address,
    mint: '11111111111111111111111111111113', destinationOwner: '11111111111111111111111111111114',
    reference: '11111111111111111111111111111115', amount: '1000000', periodSeconds: 86400,
    requestExpiresAt: '2030-01-01T00:00:00Z', status: 'pending', canPay: true, signature: null, windowExpiresAt: null,
  };
  const mint = address(details.mint);
  const [source] = await findAssociatedTokenPda({ owner: signer.address, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const [destination] = await findAssociatedTokenPda({ owner: address(details.destinationOwner), mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
  const transfer = getTransferCheckedInstruction({ source, destination, mint, authority: signer.address, amount: 1000000n, decimals: 6 });
  const instruction = { ...transfer, accounts: [...transfer.accounts, { address: address(details.reference), role: AccountRole.READONLY }] };
  const transaction = compileTransaction(appendTransactionMessageInstructions([...budget, instruction],
    setTransactionMessageLifetimeUsingBlockhash({ blockhash: blockhash('11111111111111111111111111111111'), lastValidBlockHeight: 100n },
      setTransactionMessageFeePayer(signer.address, createTransactionMessage({ version: 'legacy' })))));
  const sign = async (wire: Uint8Array) => new Uint8Array(getTransactionEncoder().encode(await partiallySignTransaction([signer.keyPair], getTransactionDecoder().decode(wire))));
  const order: string[] = [];
  const deps = {
    assertDevnet: vi.fn(() => Promise.resolve()),
    issue: vi.fn(() => Promise.resolve(getBase64EncodedWireTransaction(transaction))),
    sign: vi.fn(sign), assertBlockhash: vi.fn(() => Promise.resolve()),
    beforeSend: vi.fn(() => { order.push('journal'); }),
    send: vi.fn((wire: Uint8Array) => { order.push('send'); return Promise.resolve(getSignatureFromTransaction(getTransactionDecoder().decode(wire))); }),
  } satisfies CheckoutPaymentDependencies;
  return { details, deps, order, transaction };
}

describe('browser identity purchase safety', () => {
  it('verifies a real signature, journals it before sending and preserves the exact issued message', async () => {
    const f = await fixture();
    const signature = await payForCheckout(f.details, f.details.payerWallet, f.deps);
    expect(f.deps.beforeSend).toHaveBeenCalledWith(signature);
    expect(f.order).toEqual(['journal', 'send']);
    expect(f.deps.assertBlockhash).toHaveBeenCalledTimes(2);
    expect(getTransactionDecoder().decode(f.deps.send.mock.calls[0]![0]).messageBytes).toEqual(f.transaction.messageBytes);
  });
  it('still verifies an unchanged transaction issued before explicit budgets were introduced', async () => {
    const f = await fixture([]);
    await payForCheckout(f.details, f.details.payerWallet, f.deps);
    expect(f.deps.send).toHaveBeenCalledTimes(1);
  });
  it('rejects altered budgets and priority fees before opening the wallet', async () => {
    for (const budget of [
      [getSetComputeUnitLimitInstruction({ units: 300_000 }), identityComputeBudget()[1]],
      [identityComputeBudget()[0], getSetComputeUnitPriceInstruction({ microLamports: 1n })],
      [identityComputeBudget()[0]],
      [...identityComputeBudget(), identityComputeBudget()[1]],
    ]) {
      const f = await fixture(budget);
      await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('does not match');
      expect(f.deps.sign).not.toHaveBeenCalled(); expect(f.deps.send).not.toHaveBeenCalled();
    }
  });
  it('blocks an in-place mutation by wallet code and exposes only a safe change summary', async () => {
    const f = await fixture();
    f.deps.sign.mockImplementation(wire => {
      wire[wire.length - 1] = 7;
      return Promise.resolve(new Uint8Array(wire));
    });
    await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('instructions 3 to 3; blockhash unchanged; version legacy to legacy');
    expect(f.deps.beforeSend).not.toHaveBeenCalled(); expect(f.deps.send).not.toHaveBeenCalled();
  });
  it('blocks wrong wallets and unavailable requests before issuing or signing', async () => {
    const f = await fixture();
    await expect(payForCheckout(f.details, f.details.mint, f.deps)).rejects.toThrow('registered wallet');
    await expect(payForCheckout({ ...f.details, canPay: false }, f.details.payerWallet, f.deps)).rejects.toThrow('cannot be paid');
    expect(f.deps.issue).not.toHaveBeenCalled(); expect(f.deps.sign).not.toHaveBeenCalled();
  });
  it('refuses another network before requesting a transaction', async () => {
    const f = await fixture(); f.deps.assertDevnet.mockRejectedValue(new Error('Not devnet'));
    await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('Not devnet');
    expect(f.deps.issue).not.toHaveBeenCalled();
  });
  it.each(['amount', 'mint', 'destinationOwner', 'reference'] as const)('refuses mismatched %s before signing', async key => {
    const f = await fixture();
    const details = { ...f.details, [key]: key === 'amount' ? '2000000' : f.details.payerWallet };
    await expect(payForCheckout(details, details.payerWallet, f.deps)).rejects.toThrow('does not match');
    expect(f.deps.sign).not.toHaveBeenCalled(); expect(f.deps.send).not.toHaveBeenCalled();
  });
  it('never sends a transaction after wallet rejection', async () => {
    const f = await fixture(); f.deps.sign.mockRejectedValue(Object.assign(new Error('Rejected'), { code: 4001 }));
    await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('Rejected');
    expect(f.deps.beforeSend).not.toHaveBeenCalled(); expect(f.deps.send).not.toHaveBeenCalled();
  });
  it('blocks a wallet that changes the message before network submission', async () => {
    const f = await fixture();
    const changed = new Uint8Array(getTransactionEncoder().encode(f.transaction)); changed[changed.length - 1] = 7;
    f.deps.sign.mockResolvedValue(changed);
    await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('changed');
    expect(f.deps.send).not.toHaveBeenCalled();
  });
  it('blocks invalid signatures and expiry during the signing prompt', async () => {
    const f = await fixture(); f.deps.sign.mockResolvedValue(new Uint8Array(getTransactionEncoder().encode(f.transaction)));
    await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('valid signature');
    expect(f.deps.send).not.toHaveBeenCalled();
    const expired = await fixture(); expired.deps.assertBlockhash.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Expired'));
    await expect(payForCheckout(expired.details, expired.details.payerWallet, expired.deps)).rejects.toThrow('Expired');
    expect(expired.deps.beforeSend).not.toHaveBeenCalled(); expect(expired.deps.send).not.toHaveBeenCalled();
  });
  it('retains the recovery signature on uncertain submission and fails closed if journaling fails', async () => {
    const f = await fixture(); f.deps.send.mockRejectedValue(new Error('Network timeout'));
    await expect(payForCheckout(f.details, f.details.payerWallet, f.deps)).rejects.toThrow('Network timeout');
    expect(f.deps.beforeSend).toHaveBeenCalledTimes(1);
    const failed = await fixture(); failed.deps.beforeSend.mockImplementation(() => { throw new Error('Storage denied'); });
    await expect(payForCheckout(failed.details, failed.details.payerWallet, failed.deps)).rejects.toThrow('Storage denied');
    expect(failed.deps.send).not.toHaveBeenCalled();
  });
});
