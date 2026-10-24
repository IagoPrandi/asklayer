import type { Command, FinancialReceipt, Operation } from './schema.js';

export type FinancialErrorCode = 'INVALID_PAYLOAD' | 'NETWORK_MISMATCH' | 'ASSET_MISMATCH'
  | 'QUOTE_EXPIRED' | 'DIGEST_MISMATCH' | 'IDEMPOTENCY_CONFLICT' | 'TIMEOUT'
  | 'PROVIDER_UNAVAILABLE' | 'INVALID_PROVIDER_RESPONSE' | 'AUTHORIZATION_DENIED'
  | 'RECONCILIATION_REQUIRED';

export class FinancialError extends Error {
  constructor(readonly code: FinancialErrorCode) {
    // Never include provider bodies, URLs, credentials or personal information.
    super(code);
    this.name = 'FinancialError';
  }
}

export type ProviderOperation<K extends Operation> =
  (command: Command<K>, signal: AbortSignal) => Promise<FinancialReceipt>;

export interface WalletProvider {
  create: ProviderOperation<'wallet.create'>;
  sign: ProviderOperation<'wallet.sign'>;
}
export interface FiatRailProvider {
  payin: ProviderOperation<'payin'>;
  payout: ProviderOperation<'payout'>;
  reconcile: ProviderOperation<'reconcile'>;
}
export interface FeeSponsor { sponsor: ProviderOperation<'sponsor'> }
export interface PaymentAuthorizer { authorize: ProviderOperation<'authorize'> }
export interface ChainEscrow {
  escrow: ProviderOperation<'escrow'>;
  settle: ProviderOperation<'settle'>;
  refund: ProviderOperation<'refund'>;
  reconcile: ProviderOperation<'reconcile'>;
}
