import { createHash } from 'node:crypto';
import { isAddress } from '@solana/kit';
import { z } from 'zod';

export const CONTRACT_VERSION = 'financial.v1' as const;
const id = z.string().uuid();
const address = z.string().refine(isAddress);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const units = z.string().regex(/^(0|[1-9][0-9]{0,18})$/)
  .refine(value => /^[0-9]{1,19}$/.test(value) && BigInt(value) <= 9_223_372_036_854_775_807n);
const positiveUnits = units.refine(value => /^[0-9]{1,19}$/.test(value) && BigInt(value) > 0n);
// Third-party IDs stay in private adapter storage, mapped to these internal UUIDs.
const reference = id;
const token = z.strictObject({ mint: address, decimals: z.literal(6), amount: positiveUnits });
const fiat = z.strictObject({ currency: z.literal('BRL'), minor: positiveUnits });
const common = {
  version: z.literal(CONTRACT_VERSION), request_id: id, wallet_owner_id: id,
  network: z.enum(['devnet', 'mainnet-beta']), genesis_hash: address,
  quote_digest: digest, expires_at: z.iso.datetime(),
};
const round = { call_id: id, round: z.number().int().min(1).max(2_147_483_647) };
const quoted = {
  ...round, buyer_wallet: address, expert_wallet: address, fee_wallet: address,
  token, fee_amount: units, program: address, deadline: z.iso.datetime(),
  privacy_inspection_id: id, policy_version: z.literal('per-operation.v1'),
};

export const commandSchema = z.discriminatedUnion('operation', [
  z.strictObject({ ...common, operation: z.literal('wallet.create'), account_ref: reference,
    control_model: z.literal('user_owned') }),
  z.strictObject({ ...common, operation: z.literal('wallet.sign'), ...quoted,
    wallet_ref: reference, authorization_ref: reference, transaction_digest: digest }),
  z.strictObject({ ...common, operation: z.literal('payin'), fiat, token,
    owner_wallet: address, account_ref: reference, provider_quote_ref: reference }),
  z.strictObject({ ...common, operation: z.literal('payout'), fiat, token,
    owner_wallet: address, beneficiary_ref: reference, refund_wallet: address,
    provider_quote_ref: reference, authorization_ref: reference }),
  z.strictObject({ ...common, operation: z.literal('authorize'), ...quoted,
    approval_ref: reference, transaction_digest: digest }),
  z.strictObject({ ...common, operation: z.literal('sponsor'), ...quoted,
    transaction_digest: digest, authorization_ref: reference,
    max_fee_lamports: positiveUnits, max_rent_lamports: units }),
  z.strictObject({ ...common, operation: z.literal('escrow'), ...quoted,
    authorization_ref: reference, escrow_ref: reference }),
  z.strictObject({ ...common, operation: z.literal('settle'), ...quoted,
    escrow_ref: reference, answer_ref: reference }),
  z.strictObject({ ...common, operation: z.literal('refund'), ...quoted,
    escrow_ref: reference, refund_wallet: address, refund_amount: positiveUnits }),
  z.strictObject({ ...common, operation: z.literal('reconcile'),
    target_request_id: id, target_operation: z.enum(['payin', 'payout', 'escrow', 'settle', 'refund']),
    provider_ref: reference }),
]);

export type FinancialCommand = z.infer<typeof commandSchema>;
export type Operation = FinancialCommand['operation'];
export type Command<K extends Operation> = Extract<FinancialCommand, { operation: K }>;
type WithoutDigest<T> = T extends unknown ? Omit<T, 'quote_digest'> : never;
export type UnsignedCommand = WithoutDigest<FinancialCommand>;

export const receiptSchema = z.strictObject({
  version: z.literal(CONTRACT_VERSION), request_id: id,
  operation: z.enum(['wallet.create', 'wallet.sign', 'payin', 'payout', 'authorize', 'sponsor', 'escrow', 'settle', 'refund', 'reconcile']),
  status: z.enum(['pending', 'unknown', 'confirmed', 'failed']),
  provider_ref: reference,
  // This is a locator for private evidence, not proof of finality by itself.
  evidence_ref: reference.optional(),
}).superRefine((value, context) => {
  if (value.status === 'confirmed' && !value.evidence_ref)
    context.addIssue({ code: 'custom', message: 'Confirmed results require verified evidence' });
});
export type FinancialReceipt = z.infer<typeof receiptSchema>;

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object')
    return `{${Object.entries(value).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
  return JSON.stringify(value);
}

/** Hash every term, including owner, operation, correlation and expiry; never hash PII. */
export function quoteDigest(command: UnsignedCommand): string {
  return createHash('sha256').update(canonical(command)).digest('hex');
}

/** Explicit allowlist for a future MCP projection. Internal references never pass through. */
export function publicReceipt(receipt: FinancialReceipt) {
  const parsed = receiptSchema.parse(receipt);
  return { version: parsed.version, request_id: parsed.request_id,
    operation: parsed.operation, status: parsed.status };
}
