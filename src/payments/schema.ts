import { z } from 'zod';
export const paymentSummarySchema = z.object({
  status: z.enum([
    'awaiting_deposit',
    'funded',
    'settling',
    'settled',
    'unfunded_expired',
    'refunding',
    'refunded',
    'settle_failed',
  ]),
  fundAmount: z.string(),
  feeAmount: z.string(),
  escrow: z.string(),
  deadlineAt: z.string(),
  depositExpiresAt: z.string(),
  dispatchAttempt: z.number().int(),
  maxDispatchAttempts: z.number().int(),
  responseDeadlineAt: z.string().nullable(),
  settleSignature: z.string().nullable(),
});
