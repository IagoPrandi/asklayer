import { fetchEncodedAccount, type Address } from '@solana/kit';
import { AccountState, TOKEN_PROGRAM_ADDRESS, getTokenDecoder } from '@solana-program/token';
import type { SafeSolanaRpc } from './network.js';
import { SolanaOperationError } from './errors.js';

/** This is a preflight check, not a reservation; simulation still decides. */
export async function assertSolFunding(
  rpc: SafeSolanaRpc, payer: Address, required: bigint, code: string,
): Promise<void> {
  if ((await rpc.getBalance(payer, { commitment: 'confirmed' }).send()).value < required)
    throw new SolanaOperationError(code);
}

export async function assertBuyerTokenFunding(
  rpc: SafeSolanaRpc, token: Address, buyer: Address, mint: Address, required: bigint,
): Promise<void> {
  const account = await fetchEncodedAccount(rpc, token, { commitment: 'confirmed' });
  if (!account.exists) throw new SolanaOperationError('BUYER_TEST_TOKENS_INSUFFICIENT');
  if (account.programAddress !== TOKEN_PROGRAM_ADDRESS || account.data.length !== 165)
    throw new SolanaOperationError('BUYER_TOKEN_ACCOUNT_INVALID');
  const state = getTokenDecoder().decode(account.data);
  if (state.owner !== buyer || state.mint !== mint || state.state !== AccountState.Initialized)
    throw new SolanaOperationError('BUYER_TOKEN_ACCOUNT_INVALID');
  if (state.amount < required) throw new SolanaOperationError('BUYER_TEST_TOKENS_INSUFFICIENT');
}
