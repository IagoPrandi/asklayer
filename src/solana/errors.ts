/** Stable, public codes only. Never retain an RPC exception or credential. */
export class SolanaOperationError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

export function paymentErrorMessage(code: string): string | undefined {
  const messages: Record<string, string> = {
    RESPONSE_PERIOD_STOPPED: 'The response period was ended early. New answers and reminders are blocked. Deposits remain reserved until a verified refund or unused expiry; on-chain refund deadlines still apply.',
    BUYER_BUDGET_CONFIG_MIGRATION_REQUIRED: 'Replace ASKHUMAN_MAX_SPEND_PER_CALL with ASKHUMAN_TOTAL_BUDGET in buyer and backend configuration. The new authorization is cumulative across sessions.',
    BUDGET_CONFIG_MISMATCH: 'Buyer and backend must use the same ASKHUMAN_TOTAL_BUDGET. Update local configuration without resetting spending history.',
    SESSION_AUTHORIZATION_REQUIRED: 'Authorize an active consultation session before depositing. The quote must include its budget reservation.',
    SESSION_BUDGET_EXCEEDED: 'The session cannot fund another round. Review spending and authorize a new session within the remaining general budget.',
    GENERAL_BUDGET_EXCEEDED: 'The requested session exceeds the remaining general authorization. Reduce its budget or update the ceiling locally.',
    GENERAL_BUDGET_UNAVAILABLE: 'New spending is blocked while general commitments exceed the configured ceiling or history requires reconciliation. Existing payment recovery continues.',
    DEPOSIT_INTENT_EXISTS: 'A deposit signature is already recorded. Reconcile that round before attempting another deposit; do not create a replacement call.',
    BUDGET_RECONCILIATION_REQUIRED: 'Historical deposits require verified chain reconciliation before new spending. Keep existing escrow and transaction identifiers.',
    PAYMENT_SPEND_LIMIT_EXCEEDED: 'This round exceeds the configured total authorization. Review the general budget before retrying.',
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
