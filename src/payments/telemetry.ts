export interface PaymentEvent {
  stage: string;
  callId?: string;
  escrow?: string;
  signature?: string;
  durationMs?: number;
  code?: string;
  feeLamports?: number;
  occurredAt?: string;
}
/** Only allowlisted public fields reach logs. Never pass RPC exceptions or content. */
export type PaymentTelemetry = (event: PaymentEvent) => void;
