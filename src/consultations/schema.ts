import { z } from 'zod';

export const amountSchema = z.string().regex(/^\d+$/).max(19).refine(v => BigInt(v) <= 9_223_372_036_854_775_807n, 'Amount exceeds the supported range');
export const generalBudgetSchema = z.object({
  totalAmount: amountSchema, spentAmount: z.string().regex(/^\d+$/).max(40), reservedAmount: z.string().regex(/^\d+$/).max(40),
  availableAmount: amountSchema, overcommitted: z.boolean(), reconciliationRequired: z.boolean(),
});
export const sessionSummarySchema = z.object({
  sessionId: z.string().uuid(), buyerWallet: z.string(), objective: z.string(),
  status: z.enum(['active', 'closed']), budgetAmount: amountSchema,
  spentAmount: amountSchema, reservedAmount: amountSchema, availableAmount: amountSchema,
  maxWaitSeconds: z.number().int().positive(), createdAt: z.string().datetime(), waitUntil: z.string().datetime(),
  general: generalBudgetSchema,
});
export const sessionDetailSchema = sessionSummarySchema.extend({
  calls: z.array(z.object({ callId: z.string().uuid(), round: z.number().int().positive(), status: z.string(), escrow: z.string() })),
});
export const startSessionSchema = z.object({
  buyerWallet: z.string().min(32).max(44), requestId: z.string().uuid(),
  objective: z.string().trim().min(1).max(2000), budgetAmount: amountSchema.refine(v => BigInt(v) > 0n),
  maxWaitSeconds: z.number().int().min(1).max(86400),
}).strict();
export const consultationContextSchema = z.object({
  paymentsEnabled: z.boolean(), buyerWallet: z.string().nullable(),
  budget: generalBudgetSchema.nullable(),
  sessions: z.array(z.object({ sessionId: z.string().uuid(), objective: z.string(), status: z.enum(['active','closed']), waitUntil: z.string() })),
  experts: z.array(z.object({ id: z.string().uuid(), name: z.string(), specialty: z.string(), available: z.boolean(), paymentReady: z.boolean() })),
  pricing: z.object({ fundAmount: amountSchema, feeAmount: amountSchema, totalAmount: amountSchema,
    decimals: z.literal(6), unit: z.literal('paid_round'), currency: z.literal('devnet_test_token'), fixed: z.literal(true),
  }).nullable(),
  timing: z.object({ responseWindowSeconds: z.number().int(), maxDispatchAttempts: z.number().int(), depositWindowSeconds: z.number().int(), settleGraceSeconds: z.number().int(),
    humanPollSeconds: z.literal(30), settlementPollSeconds: z.literal(5),
  }).nullable(),
  solCosts: z.object({ includedInTokenBudget: z.literal(false), description: z.string(),
    escrowRentLamports: z.string().regex(/^\d+$/).nullable(), vaultRentLamports: z.string().regex(/^\d+$/).nullable(),
    networkFeeLamports: z.null(),
  }),
});
export type GeneralBudget = z.infer<typeof generalBudgetSchema>;
export type SessionSummary = z.infer<typeof sessionSummarySchema>;
export type SessionDetail = z.infer<typeof sessionDetailSchema>;
export type ConsultationContext = z.infer<typeof consultationContextSchema>;
export type StartSessionInput = z.infer<typeof startSessionSchema>;
export interface ConsultationOptions { sessionId?: string; requestId?: string; expertId?: string }
export const depositIntentSchema = z.object({
  round: z.number().int().positive(), signature: z.string().regex(/^[1-9A-HJ-NP-Za-km-z]{64,88}$/),
  lastValidBlockHeight: z.string().regex(/^\d+$/).max(20),
}).strict();
