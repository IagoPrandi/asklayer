import { isAddress } from '@solana/kit';
import type { InteractionLanguage } from '../channels/interaction-language.js';

export const IDENTITY_DISCLOSURES = ['hidden', 'name', 'name_and_contact'] as const;
export type IdentityDisclosure = (typeof IDENTITY_DISCLOSURES)[number];

/** Where an effective value comes from: `locked` means no active identity window. */
export type SettingSource = 'global' | 'call' | 'locked' | 'platform';

/** Raw stored values. Anything unreadable resolves fail-closed (D13). */
export interface ExpertPreferenceState {
  identityDisclosure: unknown;
  identityWindowExpiresAt: Date | null;
  contact: string | null;
  charges: unknown;
  walletAddress: string | null;
}

export interface CallPreferenceState {
  status: string;
  identityOverride: unknown;
  chargesOverride: unknown;
}

export interface EffectiveIdentity {
  identity: IdentityDisclosure;
  source: SettingSource;
  windowActive: boolean;
}

export type EffectiveBilling =
  | { mode: 'free'; reason: 'payments_disabled' | 'expert_choice'; source: SettingSource }
  | { mode: 'paid'; expertWallet: string; source: SettingSource }
  | { mode: 'blocked'; code: 'EXPERT_WALLET_MISSING'; source: SettingSource };

export function isIdentityDisclosure(value: unknown): value is IdentityDisclosure {
  return typeof value === 'string' && (IDENTITY_DISCLOSURES as readonly string[]).includes(value);
}

export function isWindowActive(expiresAt: Date | null, now: Date): boolean {
  return (
    expiresAt instanceof Date &&
    !Number.isNaN(expiresAt.getTime()) &&
    !Number.isNaN(now.getTime()) &&
    now.getTime() < expiresAt.getTime()
  );
}

/** A call override ends with the call (closed) or with the window (checked first). */
function callOverride(call: CallPreferenceState | null, field: 'identityOverride' | 'chargesOverride'): unknown {
  if (!call || call.status === 'closed') return undefined;
  const value = call[field];
  return value === null || value === undefined ? undefined : value;
}

/** Evaluated on every read: without an active window the agent sees only the alias. */
export function resolveIdentity(
  expert: ExpertPreferenceState,
  call: CallPreferenceState | null,
  now: Date,
): EffectiveIdentity {
  if (!isWindowActive(expert.identityWindowExpiresAt, now))
    return { identity: 'hidden', source: 'locked', windowActive: false };
  const override = callOverride(call, 'identityOverride');
  const source = override === undefined ? 'global' : 'call';
  const chosen = override ?? expert.identityDisclosure;
  if (!isIdentityDisclosure(chosen)) return { identity: 'hidden', source, windowActive: true };
  // Contact is never exposed without a valid registered value.
  const identity = chosen === 'name_and_contact' && !parseContact(expert.contact).ok ? 'name' : chosen;
  return { identity, source, windowActive: true };
}

/** Platform-held profile. Only `presentExpert` turns it into anything an agent can read. */
export interface ExpertProfile {
  id: string;
  alias: string;
  name: string;
  specialty: string;
}

/** The expert object in every API and MCP output. Absent fields are omitted, never null. */
export interface PublicExpert {
  professional?: z.infer<typeof publicProfessionalSchema>;
  id: string;
  alias: string;
  specialty: string;
  interactionLanguage?: InteractionLanguage;
  organization?: string;
  identity: IdentityDisclosure;
  name?: string;
  contact?: string;
  /** Free path only (D-E24-11): registered e-mail and LinkedIn, present only with a name authorized at creation and now. */
  contactDetails?: { email?: string; linkedin?: string };
}

/**
 * The single redaction point (D1, D2): name and contact are added only as the effective
 * identity allows at `now`. The Telegram ID and wallet are never part of the result.
 */
export function presentExpert(
  profile: ExpertProfile,
  expert: ExpertPreferenceState,
  call: CallPreferenceState | null,
  now: Date,
): PublicExpert {
  const { identity } = resolveIdentity(expert, call, now);
  const contact = identity === 'name_and_contact' ? parseContact(expert.contact) : undefined;
  return {
    id: profile.id,
    alias: profile.alias,
    specialty: profile.specialty,
    identity,
    ...(identity === 'hidden' ? {} : { name: profile.name }),
    ...(contact?.ok ? { contact: contact.contact } : {}),
  };
}

/** Evaluated at quote time only. Round 1 has no call yet, so callers pass `null`. */
export function resolveBilling(
  paymentsEnabled: boolean,
  expert: ExpertPreferenceState,
  call: CallPreferenceState | null,
): EffectiveBilling {
  if (!paymentsEnabled) return { mode: 'free', reason: 'payments_disabled', source: 'platform' };
  const override = callOverride(call, 'chargesOverride');
  const source = override === undefined ? 'global' : 'call';
  const chosen = override ?? expert.charges;
  // An unreadable choice keeps the existing paid path, never a silent free answer.
  const charges = typeof chosen === 'boolean' ? chosen : true;
  if (!charges) return { mode: 'free', reason: 'expert_choice', source };
  if (!expert.walletAddress || !isAddress(expert.walletAddress))
    return { mode: 'blocked', code: 'EXPERT_WALLET_MISSING', source };
  return { mode: 'paid', expertWallet: expert.walletAddress, source };
}

export type ContactKind = 'email' | 'https_url' | 'handle';
export type ContactParseResult = { ok: true; contact: string; kind: ContactKind } | { ok: false };

// Control, format (bidi, zero-width) and line/paragraph separators are never accepted.
const FORBIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;
// Printable ASCII without quotes, angle brackets, backticks, braces, pipes or backslashes.
const SAFE_CHARACTERS = /^[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+$/;
const EMAIL_LOCAL = /^[A-Za-z0-9](?:[A-Za-z0-9._%+-]{0,62}[A-Za-z0-9])?$/;
const DOMAIN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const HANDLE = /^@[A-Za-z][A-Za-z0-9_]{1,31}$/;

/** Restricted, single-line contact: e-mail, https URL or @handle (3-200 characters). */
export function parseContact(raw: unknown): ContactParseResult {
  if (typeof raw !== 'string' || FORBIDDEN_CHARACTERS.test(raw)) return { ok: false };
  const value = raw.trim();
  if (value.length < 3 || value.length > 200 || !SAFE_CHARACTERS.test(value)) return { ok: false };
  if (HANDLE.test(value)) return { ok: true, contact: value, kind: 'handle' };
  if (value.startsWith('https://')) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return { ok: false };
    }
    if (url.protocol !== 'https:' || url.username || url.password || !DOMAIN.test(url.hostname))
      return { ok: false };
    return { ok: true, contact: value, kind: 'https_url' };
  }
  const parts = value.split('@');
  if (parts.length === 2) {
    const [local, domain] = parts as [string, string];
    if (EMAIL_LOCAL.test(local) && !local.includes('..') && DOMAIN.test(domain.toLowerCase()))
      return { ok: true, contact: value, kind: 'email' };
  }
  return { ok: false };
}

/** Payment terms copied into the request; never taken from the expert or the HTTP request. */
export interface IdentityPaymentTerms {
  payerWallet: string;
  mint: string;
  amount: bigint;
  destinationOwner: string;
}

/** Facts read from the chain for the transaction that carries the request reference. */
export interface ObservedIdentityPayment {
  signature: string;
  finalized: boolean;
  succeeded: boolean;
  feePayer: string;
  /** Instructions other than the token transfer (compute budget excluded by the reader). */
  unexpectedInstructions: number;
  transfers: readonly { sourceOwner: string; destinationOwner: string; mint: string; amount: bigint }[];
}

export type IdentityPaymentMismatch =
  | 'NOT_FINALIZED'
  | 'TRANSACTION_FAILED'
  | 'UNEXPECTED_INSTRUCTIONS'
  | 'TRANSFER_COUNT_MISMATCH'
  | 'MINT_MISMATCH'
  | 'AMOUNT_MISMATCH'
  | 'DESTINATION_MISMATCH'
  | 'PAYER_MISMATCH';

/** Only a finalized, successful, single exact transfer from the request's payer is creditable. */
export function matchIdentityPayment(
  terms: IdentityPaymentTerms,
  observed: ObservedIdentityPayment,
): { ok: true } | { ok: false; code: IdentityPaymentMismatch } {
  if (!observed.finalized) return { ok: false, code: 'NOT_FINALIZED' };
  if (!observed.succeeded) return { ok: false, code: 'TRANSACTION_FAILED' };
  if (observed.unexpectedInstructions !== 0) return { ok: false, code: 'UNEXPECTED_INSTRUCTIONS' };
  if (observed.transfers.length !== 1) return { ok: false, code: 'TRANSFER_COUNT_MISMATCH' };
  const transfer = observed.transfers[0]!;
  if (transfer.mint !== terms.mint) return { ok: false, code: 'MINT_MISMATCH' };
  if (transfer.amount !== terms.amount) return { ok: false, code: 'AMOUNT_MISMATCH' };
  if (transfer.destinationOwner !== terms.destinationOwner) return { ok: false, code: 'DESTINATION_MISMATCH' };
  if (transfer.sourceOwner !== terms.payerWallet || observed.feePayer !== terms.payerWallet)
    return { ok: false, code: 'PAYER_MISMATCH' };
  return { ok: true };
}
import type { z } from 'zod';
import type { publicProfessionalSchema } from '../interactions/schema.js';
