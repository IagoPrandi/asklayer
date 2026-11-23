import { isIdentityDisclosure } from '../preferences/domain.js';
import type { ExpertSettings, PreferenceCommand, PreferenceOutcome, PreferenceRejection,
  ResolvedPreferences } from '../preferences/service.js';

export type ParsedPreferenceCommand =
  | { kind: 'settings' }
  | { kind: 'change'; command: PreferenceCommand }
  | { kind: 'invalid'; guidance: string };

const usage = {
  settings: 'Use /settings without arguments. Reply to a call message to view its effective settings.',
  identity: 'Use /identity hidden, /identity name or /identity name_and_contact. Use /identity default only as a Reply to a call message.',
  charge: 'Use /charge on or /charge off. Use /charge default only as a Reply to a call message.',
  contact: 'Use /contact <email, https URL or @handle>, or /contact clear, without replying to a call. Contact must be one line, 3 to 200 characters.',
};

/** Parse raw text so trimming cannot silently erase invalid contact control characters. */
export function parsePreferenceCommand(text: string): ParsedPreferenceCommand {
  const match = /^\/(settings|identity|charge|contact)(?:@[A-Za-z0-9_]+)?(?=$|\s)([\s\S]*)$/.exec(text.trimStart());
  if (!match) return { kind: 'invalid', guidance: 'Unknown specialist command. Use /settings to view your preferences and available commands.' };
  const name = match[1] as keyof typeof usage;
  const raw = match[2]!;
  const value = raw.trim();
  if (name === 'settings' && !value) return { kind: 'settings' };
  if (name === 'identity' && (isIdentityDisclosure(value) || value === 'default'))
    return { kind: 'change', command: { setting: 'identity', value } };
  if (name === 'charge' && ['on', 'off', 'default'].includes(value))
    return { kind: 'change', command: { setting: 'charges', value: value as 'on' | 'off' | 'default' } };
  if (name === 'contact' && value) {
    // Spaces are command separators; newline/tab/control characters remain for validation.
    const contact = raw.replace(/^ +/, '').replace(/ +$/, '');
    return { kind: 'change', command: { setting: 'contact', value: contact === 'clear' ? null : contact } };
  }
  return { kind: 'invalid', guidance: usage[name] };
}

export function preferenceRejectionMessage(code: PreferenceRejection): string {
  const messages: Record<PreferenceRejection, string> = {
    IDENTITY_LOCKED: 'Identity controls are locked. Unlock them with /unlock.',
    DEFAULT_REQUIRES_CALL: 'Use default only as a Reply to a message from this bot for your call. Your global preference was not changed.',
    GLOBAL_ONLY: 'Contact settings are global. Send /contact without replying to a call.',
    CALL_NOT_FOUND: 'This Reply does not identify a call available to you. Use Reply on a call message from this bot. Your preferences were not changed.',
    CALL_CLOSED: 'This call is closed. Its preferences cannot be overridden. Send the command without Reply to change your global preference.',
    CONTACT_INVALID: 'Invalid contact. Use one email, https URL or @handle, 3 to 200 characters on a single line. Your contact was not changed.',
    WALLET_REQUIRED: 'Add your wallet with /wallet before turning charging on.',
  };
  return messages[code];
}

function identitySummary(settings: ResolvedPreferences, scope: 'global' | 'call'): string {
  const visibility = {
    hidden: 'alias and specialty only. Your name and contact stay hidden.',
    name: 'alias, specialty and name only. Your contact stays hidden.',
    name_and_contact: 'alias, specialty, name and registered contact.',
  }[settings.identity.identity];
  return [
    `Identity ${scope === 'call' ? 'for this call' : 'globally'}: ${visibility}`,
    `Identity source: ${settings.identity.source}.`,
    settings.windowExpiresAt ? `Your window ends at ${settings.windowExpiresAt.toISOString()} UTC.`
      : 'No active identity window. Identity controls are locked; use /unlock.',
    ...(scope === 'call' && settings.windowExpiresAt ? ['This call setting ends when the call closes or the window ends, whichever comes first.'] : []),
  ].join('\n');
}

function billingSummary(settings: ResolvedPreferences): string {
  const billing = settings.billing;
  if (billing.mode === 'blocked')
    return `Effective charging: blocked; add your wallet with /wallet. Charging source: ${billing.source}.`;
  if (billing.mode === 'paid') return `Effective charging: on (platform price). Charging source: ${billing.source}.`;
  return billing.reason === 'payments_disabled'
    ? 'Platform payments are disabled. Your charging preference is saved without effect; all new rounds are free. Charging source: platform.'
    : `Effective charging: off (free). Charging source: ${billing.source}.`;
}

export function formatPreferenceSettings(settings: ExpertSettings, scope: 'global' | 'call', closed = false): string {
  return [
    `Specialist settings (${scope === 'call' ? 'this call' : 'global'}).`,
    ...(closed ? ['This call is closed; overrides no longer apply.'] : []),
    identitySummary(settings, scope),
    `Contact: ${settings.contactSet ? '*** (registered; masked)' : 'not registered'}.`,
    `Global charging preference: ${settings.charges ? 'on' : 'off'}.`,
    ...(scope === 'call' ? [`Call charging preference: ${closed || settings.chargesOverride === null ? 'default (global)' : settings.chargesOverride ? 'on' : 'off'}.`] : []),
    billingSummary(settings),
    `Wallet: ${settings.walletAddress ?? 'not registered; use /wallet <address>'}.`,
    'Charging changes apply only to future quotes. Existing quotes keep their mode and price.',
    'Commands: /unlock, /identity hidden|name|name_and_contact, /charge on|off, /contact <contact>|clear, /wallet <address>. Reply to a call for its settings or overrides; default removes an override.',
    'Registration and your profile are managed only in the specialist portal at https://www.useaskhuman.com/expert.',
    'Public professional fields: /professional preview. Publishing and hiding fields is free and does not require an identity window.',
  ].join('\n');
}

export function formatPreferenceConfirmation(outcome: Extract<PreferenceOutcome, { status: 'applied' }>, command: PreferenceCommand): string {
  let confirmation: string;
  if (command.setting === 'contact') confirmation = command.value === null ? 'Contact cleared.' : 'Contact saved. It is shown only when the effective identity allows name and contact.';
  else if (command.value === 'default') confirmation = `${command.setting === 'identity' ? 'Identity' : 'Charging'} override removed. This call now uses your global preference.`;
  else confirmation = `${command.setting === 'identity' ? 'Identity' : 'Charging'} preference saved ${outcome.scope === 'call' ? 'for this call' : 'globally'}: ${command.value}.`;
  return [confirmation, identitySummary(outcome.settings, outcome.scope), billingSummary(outcome.settings),
    ...(command.setting === 'charges' ? ['Charging changes apply only to future quotes. Existing quotes keep their mode and price.'] : []),
    'Data already delivered to agents cannot be recalled.',
  ].join('\n');
}
