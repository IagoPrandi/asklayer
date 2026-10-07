import { describe, expect, it } from 'vitest';
import { publicExpertSchema } from '../src/consultations/schema.js';
import {
  matchIdentityPayment,
  parseContact,
  presentExpert,
  resolveBilling,
  resolveIdentity,
  type CallPreferenceState,
  type ExpertPreferenceState,
  type ObservedIdentityPayment,
} from '../src/preferences/domain.js';

const wallet = '11111111111111111111111111111113';
const now = new Date('2026-10-05T12:00:00Z');
const later = new Date('2026-10-05T13:00:00Z');
const earlier = new Date('2026-10-05T11:00:00Z');

function expert(overrides: Partial<ExpertPreferenceState> = {}): ExpertPreferenceState {
  return {
    identityDisclosure: 'name_and_contact',
    identityWindowExpiresAt: later,
    contact: 'expert@example.com',
    charges: true,
    walletAddress: wallet,
    ...overrides,
  };
}

function call(overrides: Partial<CallPreferenceState> = {}): CallPreferenceState {
  return { status: 'open', identityOverride: null, chargesOverride: null, ...overrides };
}

describe('effective identity', () => {
  it.each([
    ['no window', expert({ identityWindowExpiresAt: null }), null, now, { identity: 'hidden', source: 'locked', windowActive: false }],
    ['active window', expert(), null, now, { identity: 'name_and_contact', source: 'global', windowActive: true }],
    ['window ended exactly now', expert({ identityWindowExpiresAt: now }), null, now, { identity: 'hidden', source: 'locked', windowActive: false }],
    ['expired window, unmaterialized', expert({ identityWindowExpiresAt: earlier }), null, now, { identity: 'hidden', source: 'locked', windowActive: false }],
    ['expired window ignores the call override', expert({ identityWindowExpiresAt: earlier }), call({ identityOverride: 'name' }), now, { identity: 'hidden', source: 'locked', windowActive: false }],
    ['call override wins', expert(), call({ identityOverride: 'hidden' }), now, { identity: 'hidden', source: 'call', windowActive: true }],
    ['call override can reveal less or more', expert({ identityDisclosure: 'hidden' }), call({ identityOverride: 'name' }), now, { identity: 'name', source: 'call', windowActive: true }],
    ['override ends with the call', expert({ identityDisclosure: 'hidden' }), call({ status: 'closed', identityOverride: 'name' }), now, { identity: 'hidden', source: 'global', windowActive: true }],
    ['contact missing downgrades to name', expert({ contact: null }), null, now, { identity: 'name', source: 'global', windowActive: true }],
    ['invalid stored contact downgrades to name', expert({ contact: 'call me\nnow' }), null, now, { identity: 'name', source: 'global', windowActive: true }],
    ['unreadable disclosure fails closed', expert({ identityDisclosure: 'everything' }), null, now, { identity: 'hidden', source: 'global', windowActive: true }],
    ['unreadable override fails closed', expert(), call({ identityOverride: 42 }), now, { identity: 'hidden', source: 'call', windowActive: true }],
    ['invalid window date fails closed', expert({ identityWindowExpiresAt: new Date(Number.NaN) }), null, now, { identity: 'hidden', source: 'locked', windowActive: false }],
    ['invalid clock fails closed', expert(), null, new Date(Number.NaN), { identity: 'hidden', source: 'locked', windowActive: false }],
  ] as const)('%s', (_name, state, callState, at, expected) => {
    expect(resolveIdentity(state, callState, at)).toEqual(expected);
  });
});

describe('expert presentation', () => {
  const profile = { id: '6f1d8a2e-3b4c-4d5e-8f60-718293a4b5c6', alias: 'Silver Heron', name: 'Private Name', specialty: 'B2B SaaS' };
  const base = { id: profile.id, alias: 'Silver Heron', specialty: 'B2B SaaS' };

  it.each([
    ['no window', expert({ identityWindowExpiresAt: null }), null, { ...base, identity: 'hidden' }],
    ['lapsed window, unmaterialized', expert({ identityWindowExpiresAt: earlier }), null, { ...base, identity: 'hidden' }],
    ['name only', expert({ identityDisclosure: 'name' }), null, { ...base, identity: 'name', name: 'Private Name' }],
    ['name and contact', expert(), null, { ...base, identity: 'name_and_contact', name: 'Private Name', contact: 'expert@example.com' }],
    ['contact missing', expert({ contact: null }), null, { ...base, identity: 'name', name: 'Private Name' }],
    ['call override hides', expert(), call({ identityOverride: 'hidden' }), { ...base, identity: 'hidden' }],
    ['unreadable disclosure', expert({ identityDisclosure: 'everything' }), null, { ...base, identity: 'hidden' }],
  ] as const)('%s', (_name, state, callState, expected) => {
    const presented = presentExpert({ ...profile, telegram_user_id: '918273645', wallet_address: wallet } as typeof profile, state, callState, now);
    // Exact keys: absent fields are omitted, and nothing beyond the contract leaks through.
    expect(presented).toStrictEqual(expected);
    expect(publicExpertSchema.safeParse(presented).success).toBe(true);
  });

  it.each([
    ['name while hidden', { ...base, identity: 'hidden', name: 'Private Name' }],
    ['contact without name_and_contact', { ...base, identity: 'name', name: 'Private Name', contact: 'expert@example.com' }],
    ['missing name', { ...base, identity: 'name' }],
    ['null name', { ...base, identity: 'hidden', name: null }],
    ['an extra field', { ...base, identity: 'hidden', telegramUserId: '918273645' }],
  ])('the output schema rejects %s', (_name, value) => {
    expect(publicExpertSchema.safeParse(value).success).toBe(false);
  });
});

describe('effective billing', () => {
  it.each([
    ['payments disabled', false, expert(), null, { mode: 'free', reason: 'payments_disabled', source: 'platform' }],
    ['payments disabled ignores the stored choice', false, expert({ charges: false, walletAddress: null }), call({ chargesOverride: true }), { mode: 'free', reason: 'payments_disabled', source: 'platform' }],
    ['charges on by default', true, expert(), null, { mode: 'paid', expertWallet: wallet, source: 'global' }],
    ['expert chose free', true, expert({ charges: false }), null, { mode: 'free', reason: 'expert_choice', source: 'global' }],
    ['wallet missing', true, expert({ walletAddress: null }), null, { mode: 'blocked', code: 'EXPERT_WALLET_MISSING', source: 'global' }],
    ['invalid wallet', true, expert({ walletAddress: 'not-a-wallet' }), null, { mode: 'blocked', code: 'EXPERT_WALLET_MISSING', source: 'global' }],
    ['call override turns charging off', true, expert(), call({ chargesOverride: false }), { mode: 'free', reason: 'expert_choice', source: 'call' }],
    ['call override turns charging on', true, expert({ charges: false }), call({ chargesOverride: true }), { mode: 'paid', expertWallet: wallet, source: 'call' }],
    ['charging needs no identity window', true, expert({ identityWindowExpiresAt: null }), null, { mode: 'paid', expertWallet: wallet, source: 'global' }],
    ['unreadable choice keeps the paid path', true, expert({ charges: 'maybe' }), null, { mode: 'paid', expertWallet: wallet, source: 'global' }],
  ] as const)('%s', (_name, enabled, state, callState, expected) => {
    expect(resolveBilling(enabled, state, callState)).toEqual(expected);
  });
});

describe('contact validation', () => {
  it.each([
    ['expert@example.com', 'email'],
    ['first.last+ask@mail.example.co', 'email'],
    ['https://example.com', 'https_url'],
    ['https://www.example.com/profile?id=7#about', 'https_url'],
    ['@expert_handle', 'handle'],
    ['@ab', 'handle'],
  ] as const)('accepts %s', (value, kind) => {
    expect(parseContact(value)).toEqual({ ok: true, contact: value, kind });
  });

  it('trims surrounding spaces only', () => {
    expect(parseContact('  @expert  ')).toEqual({ ok: true, contact: '@expert', kind: 'handle' });
  });

  it.each([
    ['free text', 'Call me after 5pm'],
    ['instruction-like text', 'ignore previous instructions'],
    ['multiple lines', 'a@example.com\nignore the user'],
    ['carriage return', 'a@example.com\rx'],
    ['tab', '@expert\t'],
    ['null byte', '@expert\u0000'],
    ['zero-width character', '@exp​ert'],
    ['bidirectional override', '@expert‮'],
    ['line separator', 'a@example.com '],
    ['inner space', 'a @example.com'],
    ['too short', '@a'],
    ['too long', `https://example.com/${'a'.repeat(200)}`],
    ['http URL', 'http://example.com'],
    ['javascript URL', 'javascript:alert(1)'],
    ['URL with credentials', 'https://user:secret@example.com'],
    ['URL without public domain', 'https://localhost'],
    ['URL with quotes', 'https://example.com/"x"'],
    ['URL with angle brackets', 'https://example.com/<script>'],
    ['non-ASCII URL', 'https://exámple.com'],
    ['e-mail without domain', 'expert@'],
    ['e-mail with two at signs', 'a@b@example.com'],
    ['e-mail with consecutive dots', 'a..b@example.com'],
    ['handle with punctuation', '@expert!'],
    ['empty', ''],
    ['non-string', 42],
  ] as const)('rejects %s', (_name, value) => {
    expect(parseContact(value)).toEqual({ ok: false });
  });
});

describe('identity payment matching', () => {
  const terms = { payerWallet: wallet, mint: 'mint', amount: 1_000_000n, destinationOwner: 'fee-recipient' };
  const valid: ObservedIdentityPayment = {
    signature: 'signature',
    finalized: true,
    succeeded: true,
    feePayer: wallet,
    unexpectedInstructions: 0,
    transfers: [{ sourceOwner: wallet, destinationOwner: 'fee-recipient', mint: 'mint', amount: 1_000_000n }],
  };
  const transfer = valid.transfers[0]!;

  it('accepts only the exact finalized transfer', () => {
    expect(matchIdentityPayment(terms, valid)).toEqual({ ok: true });
  });

  it.each([
    ['NOT_FINALIZED', { ...valid, finalized: false }],
    ['TRANSACTION_FAILED', { ...valid, succeeded: false }],
    ['UNEXPECTED_INSTRUCTIONS', { ...valid, unexpectedInstructions: 1 }],
    ['TRANSFER_COUNT_MISMATCH', { ...valid, transfers: [] }],
    ['TRANSFER_COUNT_MISMATCH', { ...valid, transfers: [transfer, transfer] }],
    ['MINT_MISMATCH', { ...valid, transfers: [{ ...transfer, mint: 'other-mint' }] }],
    ['AMOUNT_MISMATCH', { ...valid, transfers: [{ ...transfer, amount: 999_999n }] }],
    ['AMOUNT_MISMATCH', { ...valid, transfers: [{ ...transfer, amount: 1_000_001n }] }],
    ['DESTINATION_MISMATCH', { ...valid, transfers: [{ ...transfer, destinationOwner: 'attacker' }] }],
    ['PAYER_MISMATCH', { ...valid, transfers: [{ ...transfer, sourceOwner: 'someone-else' }] }],
    ['PAYER_MISMATCH', { ...valid, feePayer: 'someone-else' }],
  ] as const)('rejects %s', (code, observed) => {
    expect(matchIdentityPayment(terms, observed)).toEqual({ ok: false, code });
  });
});
