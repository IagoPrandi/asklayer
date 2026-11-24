import { randomBytes } from 'node:crypto';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { AppError, ConflictError, InputError } from '../domain/errors.js';
import { isInteractionLanguage, type InteractionLanguage } from '../channels/interaction-language.js';
import { checkRegistrationField, profileFields, type FieldIssue, type ProfileField } from '../channels/registration-profile.js';
import { additionalInformationSchema, professionalFields, professionalProfileSchema, type ProfessionalProfile } from '../interactions/schema.js';
import { confirmsEmail, revokeAccountAccess } from '../accounts/deactivation.js';
import { digest } from '../runtime/public-identity.js';
import { WHATSAPP_CONSENT_VERSION } from '../whatsapp/participation-notice.js';
import { completeLinkedinAddress, countryCode, formatContactPhone, whatsappCountry } from './profile-format.js';
import { historyCounts, historySummary, listHistory, normalizeHistoryQuery, readHistorySession, type HistoryCounts, type HistoryPage, type HistorySession, type HistorySummary } from './history.js';

export const LINK_CODE_MINUTES = 10;
/** Codes one account may create per hour; each new code revokes the previous one, so this only bounds the rows. */
const LINK_CODES_PER_HOUR = 10;

export type ReviewStatus = 'pending_review' | 'approved' | 'needs_information' | 'suspended';
export type ConflictCode = 'number_linked_elsewhere' | 'account_already_linked' | 'identity_inactive';
/**
 * Where the link stands. `expired` is a code nobody used in time: the portal cannot see the worker, so a code that expires
 * unclaimed is the only evidence it has that the WhatsApp service did not answer, and it says so (PRD-21 M21.5.3).
 */
export type LinkState =
  | { kind: 'none' }
  | { kind: 'waiting'; expiresAt: Date }
  | { kind: 'expired'; expiredAt: Date }
  | { kind: 'conflict'; code: ConflictCode }
  | { kind: 'linked' };

export type Steps = { link: boolean; profile: boolean; terms: boolean; free: boolean };
export type ExpertView = {
  link: LinkState;
  steps: Steps;
  /** What expert_is_eligible says now: the single rule the catalog and the invitations apply. */
  eligible: boolean;
  expert?: {
    id: string; name: string; specialty: string; education: string | null; email: string | null; phone: string | null;
    linkedin: string | null; interactionLanguage: InteractionLanguage; charges: boolean; reviewStatus: ReviewStatus; reviewNote: string | null; pausedAt: Date | null;
  };
  /** The linked number, masked; absent when the destination is not a phone number. */
  number?: string;
  phoneCountry?: NonNullable<ReturnType<typeof whatsappCountry>>;
  country?: string;
  consentedAt?: Date;
  /** STOP on WhatsApp withdrew a consent that was given: the terms step is pending again. */
  stopped: boolean;
  additionalInformation?: string;
};

/** The three steps of the activation: the link, the profile, and the terms with the free participation (D-E24-7). */
export const participationDone = (steps: Steps): boolean => steps.terms && steps.free;
export const activationComplete = (steps: Steps): boolean => steps.link && steps.profile && participationDone(steps);

/** What the profile header says about the specialist: it follows the real eligibility, then the reasons that withdraw it. */
export type Availability = 'available' | 'paused' | 'pending' | 'suspended';
export function availabilityOf(view: ExpertView): Availability {
  if (view.expert?.reviewStatus === 'suspended') return 'suspended';
  if (!activationComplete(view.steps)) return 'pending';
  if (view.expert?.pausedAt) return 'paused';
  return view.eligible ? 'available' : 'pending';
}

/** `••••1234` for a WhatsApp number; undefined when the destination is not a phone number. */
export const maskDestination = (externalUserId: string): string | undefined => {
  const phone = /^([0-9]+)@s\.whatsapp\.net$/.exec(externalUserId)?.[1];
  return phone ? `••••${phone.slice(-4)}` : undefined;
};
export const maskEmail = (email: string): string => {
  const [local = '', domain = ''] = email.split('@');
  return `${[...local][0] ?? ''}•••@${domain}`.slice(0, 100);
};

type ExpertRow = {
  id: string; name: string; specialty: string; education: string | null; email: string | null; phone: string | null;
  linkedin_url: string | null; profile_updated_at: Date | null; charges: boolean; review_status: ReviewStatus;
  review_note: string | null; self_paused_at: Date | null; interaction_language: InteractionLanguage;
};
type IdentityRow = { id: string; business_account_id: string; external_user_id: string; invitation_consent_at: Date | null; consent_version: string | null };

const profileComplete = (row: Pick<ExpertRow, ProfileField | 'profile_updated_at'>) =>
  row.profile_updated_at !== null && profileFields.every(field => (row[field]?.trim().length ?? 0) > 0);
const consentGiven = (identity: IdentityRow | undefined) =>
  identity !== undefined && identity.invitation_consent_at !== null && identity.consent_version === WHATSAPP_CONSENT_VERSION;

/** Everything the /expert pages show, read for this account only. */
export async function loadExpertView(pool: DatabasePool, userId: string): Promise<ExpertView> {
  const expert = (await pool.query<ExpertRow>(`SELECT e.id,e.name,e.specialty,e.education,e.email,e.phone,e.linkedin_url,e.profile_updated_at,
    e.charges,e.review_status,e.review_note,e.self_paused_at,e.interaction_language FROM expert_accounts a JOIN experts e ON e.id=a.expert_id
    WHERE a.user_id=$1`, [userId])).rows[0];
  if (!expert) {
    const latest = (await pool.query<{ state: string; valid: boolean; expires_at: Date; conflict_code: ConflictCode | null }>(`SELECT state,
      expires_at>clock_timestamp() AS valid,expires_at,conflict_code FROM expert_web_link_challenges WHERE user_id=$1
      ORDER BY created_at DESC LIMIT 1`, [userId])).rows[0];
    let link: LinkState = { kind: 'none' };
    if (latest?.conflict_code) link = { kind: 'conflict', code: latest.conflict_code };
    else if (latest?.state === 'pending') link = latest.valid ? { kind: 'waiting', expiresAt: latest.expires_at } : { kind: 'expired', expiredAt: latest.expires_at };
    return { link, steps: { link: false, profile: false, terms: false, free: false }, eligible: false, stopped: false };
  }
  const identity = (await pool.query<IdentityRow>(`SELECT id,business_account_id,external_user_id,invitation_consent_at,consent_version
    FROM expert_channel_identities WHERE expert_id=$1 AND channel='whatsapp' AND active`, [expert.id])).rows[0];
  const last = identity && (await pool.query<{ kind: string }>(`SELECT kind FROM whatsapp_participation_events
    WHERE identity_id=$1 AND kind IN ('opt_in','stop') ORDER BY created_at DESC,id DESC LIMIT 1`, [identity.id])).rows[0];
  const eligible = identity ? (await pool.query<{ eligible: boolean }>('SELECT expert_is_eligible($1,$2) AS eligible', [expert.id, identity.business_account_id])).rows[0]!.eligible : false;
  const profile = (await pool.query<{ country: string | null; additional_information: string | null }>(
    "SELECT published->>'country' AS country,additional_information FROM expert_professional_profiles WHERE expert_id=$1", [expert.id])).rows[0];
  const number = identity && maskDestination(identity.external_user_id);
  const phoneCountry = whatsappCountry(identity?.external_user_id);
  const country = profile?.country;
  return {
    link: { kind: 'linked' },
    steps: { link: true, profile: profileComplete(expert), terms: consentGiven(identity), free: !expert.charges },
    eligible,
    expert: { id: expert.id, name: expert.name, specialty: expert.specialty, education: expert.education, email: expert.email, phone: expert.phone,
      linkedin: expert.linkedin_url, interactionLanguage: expert.interaction_language, charges: expert.charges, reviewStatus: expert.review_status, reviewNote: expert.review_note, pausedAt: expert.self_paused_at },
    ...(number ? { number } : {}),
    ...(phoneCountry ? { phoneCountry } : {}),
    ...(country ? { country } : {}),
    ...(identity?.invitation_consent_at ? { consentedAt: identity.invitation_consent_at } : {}),
    stopped: last?.kind === 'stop',
    ...(profile?.additional_information ? { additionalInformation: profile.additional_information } : {}),
  };
}

// ---------------------------------------------------------------- the link

/** Creates the code the person sends from WhatsApp. Only its hash is stored; the code is returned once. */
export async function beginWebLink(pool: DatabasePool, userId: string, email: string, language: InteractionLanguage = 'en'): Promise<{ code: string; expiresAt: Date }> {
  const code = randomBytes(24).toString('base64url');
  try {
    return await withTransaction(pool, async client => {
      if ((await client.query('SELECT 1 FROM expert_accounts WHERE user_id=$1', [userId])).rowCount)
        throw new ConflictError('EXPERT_ALREADY_LINKED', 'This account is already linked to a specialist.');
      const recent = Number((await client.query<{ n: string }>(`SELECT count(*) AS n FROM expert_web_link_challenges
        WHERE user_id=$1 AND created_at>clock_timestamp()-interval '1 hour'`, [userId])).rows[0]!.n);
      if (recent >= LINK_CODES_PER_HOUR) throw new AppError('LINK_RATE_LIMITED', 'Too many link codes. Try again later.', 429);
      await client.query(`UPDATE expert_web_link_challenges SET state='revoked',resolved_at=clock_timestamp()
        WHERE user_id=$1 AND state IN ('pending','claimed')`, [userId]);
      const row = (await client.query<{ expires_at: Date }>(`INSERT INTO expert_web_link_challenges(user_id,code_hash,account_hint,interaction_language)
        VALUES($1,$2,$3,$4) RETURNING expires_at`, [userId, digest(code), maskEmail(email), language])).rows[0]!;
      return { code, expiresAt: row.expires_at };
    });
  } catch (error) {
    // Two requests at once: the unique index lets one code stand and refuses the other.
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === '23505')
      throw new ConflictError('LINK_IN_PROGRESS', 'A link code is already being created. Try again.');
    throw error;
  }
}

// ---------------------------------------------------------------- the actions of a linked specialist

async function ownExpert(client: DatabaseClient, userId: string): Promise<string> {
  const row = (await client.query<{ id: string }>(`SELECT e.id FROM expert_accounts a JOIN experts e ON e.id=a.expert_id
    WHERE a.user_id=$1 FOR UPDATE OF e`, [userId])).rows[0];
  if (!row) throw new ConflictError('EXPERT_LINK_REQUIRED', 'Link your WhatsApp number first.');
  return row.id;
}
async function ownIdentity(client: DatabaseClient, expertId: string): Promise<IdentityRow> {
  const row = (await client.query<IdentityRow>(`SELECT id,business_account_id,external_user_id,invitation_consent_at,consent_version
    FROM expert_channel_identities WHERE expert_id=$1 AND channel='whatsapp' AND active FOR UPDATE`, [expertId])).rows[0];
  if (!row) throw new ConflictError('EXPERT_LINK_REQUIRED', 'Link your WhatsApp number first.');
  return row;
}

/** Marks the first time the whole checklist is complete: the entry of the specialist into the review queue. */
async function recordSubmission(client: DatabaseClient, expertId: string): Promise<void> {
  const row = (await client.query<ExpertRow>(`SELECT id,name,specialty,education,email,phone,linkedin_url,profile_updated_at,charges,review_status,
    review_note,self_paused_at FROM experts WHERE id=$1`, [expertId])).rows[0]!;
  const identity = (await client.query<IdentityRow>(`SELECT id,business_account_id,external_user_id,invitation_consent_at,consent_version
    FROM expert_channel_identities WHERE expert_id=$1 AND channel='whatsapp' AND active`, [expertId])).rows[0];
  if (!profileComplete(row) || !consentGiven(identity) || row.charges) return;
  await client.query(`INSERT INTO expert_review_events(expert_id,kind,actor,to_status) SELECT $1,'submitted','expert',e.review_status
    FROM experts e WHERE e.id=$1 AND NOT EXISTS(SELECT 1 FROM expert_review_events WHERE expert_id=$1 AND kind='submitted')`, [expertId]);
}

const LINKEDIN_PATH = /^\/in\/[^/\s]+\/?$/;
/** Same rule as the landing pre-registration: an https profile address of linkedin.com, nothing else. */
export function linkedinAddress(raw: string): string | null | undefined {
  const value = raw.trim();
  if (value === '') return null;
  if (value.length > 500) return undefined;
  try {
    const url = new URL(value);
    const valid = url.protocol === 'https:' && ['linkedin.com', 'www.linkedin.com'].includes(url.hostname) && !url.username && !url.password
      && !url.port && !url.search && !url.hash && LINKEDIN_PATH.test(url.pathname);
    return valid ? `https://${url.hostname}${url.pathname}` : undefined;
  } catch { return undefined; }
}

export type ProfileFieldIssue = FieldIssue | 'linkedin' | 'additional';
type ProfileIssues = Partial<Record<ProfileField | 'linkedin' | 'country' | 'additionalInformation', ProfileFieldIssue>>;
export type ProfileResult = { saved: true } | { saved: false; fields: ProfileIssues };

/** The five chat fields plus the optional LinkedIn address, validated by the same rule as the chat registration. */
export async function saveProfile(pool: DatabasePool, userId: string, input: Record<string, unknown>): Promise<ProfileResult> {
  const values: Partial<Record<ProfileField, string>> = {};
  const issues: ProfileIssues = {};
  const additional = input.additionalInformation === undefined ? undefined : parseAdditionalInformation(input.additionalInformation);
  if (additional === undefined && input.additionalInformation !== undefined) issues.additionalInformation = 'additional';
  const countryInput = input.country;
  const country = typeof countryInput === 'string' ? countryInput.trim() : '';
  if (countryInput !== undefined) {
    if (typeof countryInput !== 'string' || (country && !professionalProfileSchema.shape.country.safeParse(country).success))
      issues.country = 'length';
    else if (CONTROL.test(countryInput)) issues.country = 'control';
  }
  const rawPhone = typeof input.phone === 'string' ? input.phone : '';
  for (const field of profileFields) {
    const raw = input[field];
    const value = field === 'phone' ? formatContactPhone(rawPhone, countryCode(country)) : typeof raw === 'string' ? raw : '';
    const checked = checkRegistrationField(field, value);
    if ('value' in checked) values[field] = checked.value; else issues[field] = checked.issue;
  }
  const linkedin = linkedinAddress(completeLinkedinAddress(typeof input.linkedin === 'string' ? input.linkedin : ''));
  if (linkedin === undefined) issues.linkedin = 'linkedin';
  const useLinkedCountry = !country && issues.phone === 'phone' && !rawPhone.trim().startsWith('+');
  if (!useLinkedCountry && Object.keys(issues).length > 0) return { saved: false, fields: issues };
  return withTransaction(pool, async client => {
    const expertId = await ownExpert(client, userId);
    const identity = await ownIdentity(client, expertId);
    if (useLinkedCountry) {
      const checked = checkRegistrationField('phone', formatContactPhone(rawPhone, whatsappCountry(identity.external_user_id)));
      if ('value' in checked) { values.phone = checked.value; delete issues.phone; }
    }
    if (Object.keys(issues).length > 0) return { saved: false, fields: issues };
    await client.query(`UPDATE experts SET name=$2,specialty=$3,education=$4,email=$5,phone=$6,linkedin_url=$7,profile_updated_at=clock_timestamp()
      WHERE id=$1`, [expertId, values.name, values.specialty, values.education, values.email, values.phone, linkedin]);
    if (countryInput !== undefined) {
      const existing = (await client.query<{ country: string | null }>(
        "SELECT published->>'country' AS country FROM expert_professional_profiles WHERE expert_id=$1", [expertId])).rows[0];
      if (country !== (existing?.country ?? ''))
        await writeProfessional(client, expertId, country ? { country } : {}, ['country']);
    }
    if (additional !== undefined) await writeAdditionalInformation(client, expertId, additional);
    await client.query(`INSERT INTO whatsapp_participation_events(identity_id,kind,policy,origin) VALUES($1,'profile_updated',$2,'web')`,
      [identity.id, WHATSAPP_CONSENT_VERSION]);
    await recordSubmission(client, expertId);
    return { saved: true };
  });
}

const CONTROL = /[\p{Cc}\p{Cf}]/u;
const LISTS = ['specializations', 'practiceContexts', 'languages'] as const;
/** Cleans and validates the optional public profile; undefined when a value breaks the schema or holds control characters. */
export function parseProfessional(input: Record<string, unknown>): ProfessionalProfile | undefined {
  const cleaned: Record<string, unknown> = {};
  for (const field of professionalFields) {
    const raw = input[field];
    if ((LISTS as readonly string[]).includes(field)) {
      if (raw === undefined) continue;
      if (!Array.isArray(raw) || raw.some(item => typeof item !== 'string')) return undefined;
      const items = (raw as string[]).map(item => item.trim()).filter(item => item !== '');
      if (items.length > 0) cleaned[field] = items;
    } else {
      if (raw === undefined) continue;
      if (typeof raw !== 'string') return undefined;
      if (raw.trim() !== '') cleaned[field] = raw.trim();
    }
  }
  if (Object.values(cleaned).flat().some(value => CONTROL.test(String(value)))) return undefined;
  const parsed = professionalProfileSchema.safeParse(cleaned);
  return parsed.success ? parsed.data : undefined;
}

/**
 * Saves the optional public profile. Saving is the authorization to publish what is on the form: the page says so, and
 * the version moves like every other change of the profile, so a reader of the catalog sees the new values only now.
 */
export async function saveProfessional(pool: DatabasePool, userId: string, input: Record<string, unknown>): Promise<void> {
  if (Object.hasOwn(input, 'additionalInformation')) {
    const value = Object.keys(input).length === 1 ? parseAdditionalInformation(input.additionalInformation) : undefined;
    if (value === undefined) throw new InputError('PROFESSIONAL_INVALID', 'The public profile has an invalid value.');
    await withTransaction(pool, async client => {
      const expertId = await ownExpert(client, userId);
      await writeAdditionalInformation(client, expertId, value);
    });
    return;
  }

  const profile = parseProfessional(input);
  if (!profile) throw new InputError('PROFESSIONAL_INVALID', 'The public profile has an invalid value.');
  await withTransaction(pool, async client => {
    const expertId = await ownExpert(client, userId);
    await writeProfessional(client, expertId, profile, professionalFields);
  });
}

function parseAdditionalInformation(raw: unknown): string | null | undefined {
  if (typeof raw !== 'string') return undefined;
  const value = raw.replace(/\r\n?/g, '\n');
  const parsed = additionalInformationSchema.safeParse(value);
  if (CONTROL.test(value.replace(/\n/g, '')) || (!parsed.success && value.trim() !== '')) return undefined;
  return parsed.success ? parsed.data : null;
}

async function writeAdditionalInformation(client: DatabaseClient, expertId: string, value: string | null): Promise<void> {
  await ensureProfessionalRow(client, expertId);
  const { version } = (await client.query<{ version: number }>(`UPDATE expert_professional_profiles
    SET additional_information=$2,version=version+1,previewed_version=NULL,updated_at=clock_timestamp()
    WHERE expert_id=$1 RETURNING version`, [expertId, value])).rows[0]!;
  await recordProfessionalChange(client, expertId, version, value !== null, ['additionalInformation']);
}

async function writeProfessional(
  client: DatabaseClient, expertId: string, profile: ProfessionalProfile, replace: readonly (keyof ProfessionalProfile)[],
): Promise<void> {
  await ensureProfessionalRow(client, expertId);
  const { version } = (await client.query<{ version: number }>(`UPDATE expert_professional_profiles
    SET draft=(draft - $3::text[]) || $2::jsonb,published=(published - $3::text[]) || $2::jsonb,
      version=version+1,previewed_version=NULL,updated_at=clock_timestamp() WHERE expert_id=$1 RETURNING version`,
  [expertId, JSON.stringify(profile), replace])).rows[0]!;
  const fields = Object.keys(profile);
  await recordProfessionalChange(client, expertId, version, fields.length > 0, fields.length ? fields : replace);
}

async function ensureProfessionalRow(client: DatabaseClient, expertId: string): Promise<void> {
  await client.query('INSERT INTO expert_professional_profiles(expert_id) VALUES($1) ON CONFLICT DO NOTHING', [expertId]);
}

async function recordProfessionalChange(
  client: DatabaseClient, expertId: string, version: number, publish: boolean, fields: readonly string[],
): Promise<void> {
  await client.query('INSERT INTO professional_profile_events(expert_id,version,action,fields) VALUES($1,$2,$3,$4)',
    [expertId, version, publish ? 'publish' : 'hide', fields]);
}

/** Records the consent inside the caller's transaction. Repeating it changes nothing (a newer opt-in would invalidate open invitations). */
async function applyTerms(client: DatabaseClient, identity: IdentityRow): Promise<boolean> {
  if (consentGiven(identity)) return false;
  await client.query('UPDATE expert_channel_identities SET invitation_consent_at=clock_timestamp(),consent_version=$2 WHERE id=$1', [identity.id, WHATSAPP_CONSENT_VERSION]);
  await client.query(`INSERT INTO whatsapp_participation_events(identity_id,kind,policy,origin) VALUES($1,'opt_in',$2,'web')`, [identity.id, WHATSAPP_CONSENT_VERSION]);
  return true;
}

/** Free participation inside the caller's transaction: charging off for future work, recorded like the chat's CHARGE OFF. */
async function applyFreeMode(client: DatabaseClient, expertId: string): Promise<boolean> {
  const changed = (await client.query('UPDATE experts SET charges=false,preferences_updated_at=clock_timestamp() WHERE id=$1 AND charges RETURNING id', [expertId])).rowCount === 1;
  if (changed) await client.query(`INSERT INTO expert_preference_events(expert_id,setting,old_value,new_value,origin) VALUES($1,'charges','on','off','expert')`, [expertId]);
  return changed;
}

const assertTermsVersion = (version: unknown): void => {
  if (version !== WHATSAPP_CONSENT_VERSION) throw new ConflictError('TERMS_VERSION_CHANGED', 'The terms changed. Reload the page and review them.');
};

/**
 * The last step of the activation (D-E24-7): the terms and the free participation in one transaction, so the specialist is never
 * left with half of it. Each part keeps its own rule and its own audit event and changes nothing when it already holds; the
 * submission for review is recorded once, when the whole checklist is complete.
 */
export async function acceptParticipation(pool: DatabasePool, userId: string, version: unknown): Promise<{ terms: boolean; free: boolean }> {
  assertTermsVersion(version);
  return withTransaction(pool, async client => {
    const expertId = await ownExpert(client, userId);
    const terms = await applyTerms(client, await ownIdentity(client, expertId));
    const free = await applyFreeMode(client, expertId);
    await recordSubmission(client, expertId);
    return { terms, free };
  });
}

/**
 * The language of the WhatsApp conversations, on its own (Settings). The one field `interactionLanguage` is the whole input: any
 * other field, or a language the service does not speak, is refused before anything is read or written.
 */
export async function saveInteractionLanguage(pool: DatabasePool, userId: string, input: Record<string, unknown>): Promise<void> {
  const language = input.interactionLanguage;
  if (Object.keys(input).length !== 1 || !isInteractionLanguage(language))
    throw new InputError('INTERACTION_LANGUAGE_INVALID', 'Select a supported language.');
  await withTransaction(pool, async client => {
    const expertId = await ownExpert(client, userId);
    await client.query('UPDATE experts SET interaction_language=$2 WHERE id=$1', [expertId, language]);
  });
}

/** The pause itself, inside the caller's transaction. Changes nothing, and records nothing, when the state is already the one asked for. */
async function applyPause(client: DatabaseClient, expertId: string, paused: boolean): Promise<{ changed: boolean }> {
  const changed = (await client.query(paused
    ? 'UPDATE experts SET self_paused_at=clock_timestamp() WHERE id=$1 AND self_paused_at IS NULL RETURNING id'
    : 'UPDATE experts SET self_paused_at=NULL WHERE id=$1 AND self_paused_at IS NOT NULL RETURNING id', [expertId])).rowCount === 1;
  if (changed) await client.query(`INSERT INTO expert_review_events(expert_id,kind,actor) VALUES($1,$2,'expert')`, [expertId, paused ? 'paused' : 'resumed']);
  return { changed };
}

/** Pauses or resumes invitations. Only the specialist's own switch; a suspension is the administrator's and is untouched. */
export async function setPaused(pool: DatabasePool, userId: string, paused: boolean): Promise<{ changed: boolean }> {
  return withTransaction(pool, async client => applyPause(client, await ownExpert(client, userId), paused));
}

/**
 * Deactivates the account of a specialist (D-E24-9). The typed e-mail is checked before anything is written; then, in one
 * transaction, the invitations are paused (when a specialist is linked) and the account access is revoked, so a failure in
 * either step leaves both undone. A suspension by the administrator is not touched.
 */
export async function deactivateExpertAccount(pool: DatabasePool, userId: string, ownerId: string, email: string, typedEmail: unknown): Promise<void> {
  if (!confirmsEmail(typedEmail, email)) throw new InputError('EMAIL_CONFIRMATION_MISMATCH', 'Type the e-mail of this account to confirm.');
  await withTransaction(pool, async client => {
    const linked = (await client.query<{ id: string }>(`SELECT e.id FROM expert_accounts a JOIN experts e ON e.id=a.expert_id
      WHERE a.user_id=$1 FOR UPDATE OF e`, [userId])).rows[0];
    if (linked) await applyPause(client, linked.id, true);
    await revokeAccountAccess(client, userId, ownerId);
  });
}

/** What the history page shows: one page of sessions and the summary of the same scope (PRD-26 M26.3). */
export type HistoryView = { page: HistoryPage; summary: HistorySummary; counts: HistoryCounts };

/**
 * The history for the account's specialist. The raw query string goes through the allow-list of `normalizeHistoryQuery` (a
 * parameter that is not on the list, repeated or too long becomes its default); the page past the last becomes the last in
 * `listHistory`. The list and the summary are independent reads, so they run together.
 */
export async function loadHistoryView(pool: DatabasePool, userId: string, rawQuery: Readonly<Record<string, unknown>>, now: Date = new Date()): Promise<HistoryView> {
  const filters = normalizeHistoryQuery(rawQuery);
  // The chip of the active status takes the total of the list itself; the other three are one small read each.
  const [page, summary, counts] = await Promise.all([listHistory(pool, userId, filters, now), historySummary(pool, userId, filters, now),
    historyCounts(pool, userId, filters, now, filters.status)]);
  return { page, summary, counts: { ...counts, [filters.status]: page.total } };
}

/** One session of the account; undefined for another account's session, an id that does not exist and a malformed id (the route answers 404 to all). */
export const loadSessionView = (pool: DatabasePool, userId: string, callId: string): Promise<HistorySession | undefined> => readHistorySession(pool, userId, callId);
