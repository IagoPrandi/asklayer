/** Production adapters must verify identity, mint, amounts, beneficiaries and deadlines.
 * A pending submission is never evidence of a finalized settlement. */
export interface PaymentQuote {
  callId: string;
  round: number;
  buyerWallet: string;
  expertWallet: string;
  fundAmount: bigint;
  feeAmount: bigint;
  deadline: Date;
}
export type PaymentObservation =
  | { status: 'absent' | 'open' }
  | {
      status: 'settled';
      finalized: boolean;
      signature: string;
      payouts: { wallet: string; amount: bigint }[];
    }
  | { status: 'refunded'; finalized: boolean; signature: string };
export interface PaymentGateway {
  deriveEscrow(quote: PaymentQuote): Promise<string>;
  read(quote: PaymentQuote, escrowAddress: string): Promise<PaymentObservation>;
  settle(quote: PaymentQuote, escrowAddress: string): Promise<void>;
  refund(quote: PaymentQuote, escrowAddress: string): Promise<void>;
}
