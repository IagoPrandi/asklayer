/** Public purchase details only; never includes an expert name or contact. */
export interface CheckoutDetails {
  id: string;
  cluster: 'devnet';
  payerWallet: string;
  mint: string;
  destinationOwner: string;
  reference: string;
  amount: string;
  periodSeconds: number;
  requestExpiresAt: string;
  status: 'pending' | 'credited' | 'expired';
  canPay: boolean;
  signature: string | null;
  windowExpiresAt: string | null;
}
