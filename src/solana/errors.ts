/** Stable, public codes only. Never retain an RPC exception or credential. */
export class SolanaOperationError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function paymentErrorMessage(code: string): string | undefined {
  const messages: Record<string, string> = {
    BUYER_SOL_INSUFFICIENT: 'The buyer needs more devnet SOL for network fees and escrow account rent. Fund the wallet before retrying.',
    AUTHORITY_SOL_INSUFFICIENT: 'The platform needs more devnet SOL for network fees and recipient token accounts. The answer remains held until payment is finalized.',
    BUYER_TEST_TOKENS_INSUFFICIENT: 'The buyer has insufficient test tokens for the quoted fund plus fee. Fund the configured mint before retrying.',
    RPC_UNAVAILABLE: 'The Solana RPC is unavailable. Check the provider and reconcile any returned transaction signature before retrying.',
    EXPERT_WALLET_MISSING: 'The expert must register a wallet with /wallet <address> before receiving a paid call.',
    PAYMENT_QUOTE_EXPIRED: 'The deposit quote expired. Check the call status before requesting a new paid round.',
    DEPOSIT_EXPIRED: 'The deposit window expired. Reconcile any deposit signature before requesting a new paid round.',
  };
  return Object.hasOwn(messages, code) ? messages[code] : undefined;
}
