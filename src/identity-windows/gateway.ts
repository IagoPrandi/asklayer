import type { IdentityPaymentTerms } from '../preferences/domain.js';
import type { IdentityPaymentVerifier } from '../preferences/service.js';

export interface IdentityRequest extends IdentityPaymentTerms {
  reference: string;
  txMessage: string | null;
  txBlockhash: string | null;
  txLastValidBlockHeight: string | null;
}
export interface IdentityTransaction {
  transaction: string;
  blockhash: string;
  lastValidBlockHeight: string;
}
export interface IdentityWindowGateway extends IdentityPaymentVerifier {
  terms(): Promise<{ mint: string; destinationOwner: string }>;
  build(request: IdentityRequest): Promise<IdentityTransaction>;
  isBlockhashExpired(lastValidBlockHeight: string): Promise<boolean>;
}
