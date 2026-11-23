import type { QueryResultRow } from 'pg';
import type { InteractionLanguage } from '../channels/interaction-language.js';
import type { DatabaseClient } from '../db/pool.js';
import { InputError, NotFoundError } from '../domain/errors.js';
import { assertNoContactDetails } from '../interactions/contact-guard.js';
import { readProfessionalProfile,presentProfessionalProfile } from '../interactions/professional-profile.js';
import type { ProfessionalProfile } from '../interactions/schema.js';
import {
  parseContact,
  presentExpert,
  resolveBilling,
  type CallPreferenceState,
  type ExpertPreferenceState,
  type PublicExpert,
} from './domain.js';

const LINKEDIN_PROFILE = /^https:\/\/(www\.)?linkedin\.com\/in\/[^/\s?#]+\/?$/;
const safeEmail = (value: string | null): string | undefined => {
  const parsed = parseContact(value);
  return parsed.ok && parsed.kind === 'email' ? parsed.contact : undefined;
};
const safeLinkedin = (value: string | null): string | undefined => {
  const parsed = parseContact(value);
  return parsed.ok && parsed.kind === 'https_url' && LINKEDIN_PROFILE.test(parsed.contact) ? parsed.contact : undefined;
};

/** Test clock for identity reads. Production passes nothing and uses the database clock. */
export type IdentityClock = () => Date;

interface ExpertIdentityRow extends QueryResultRow {
  id: string;
  alias: string;
  name: string;
  specialty: string;
  interaction_language: InteractionLanguage;
  contact: string | null;
  identity_disclosure: unknown;
  identity_window_expires_at: Date | null;
  charges: unknown;
  wallet_address: string | null;
  now: Date;
}

interface CallIdentityRow extends ExpertIdentityRow {
  call_status: string | null;
  identity_override: unknown;
  charges_override: unknown;
}

export interface ContextExpert extends PublicExpert {
  available: boolean;
  invitationRequired?: boolean;
  billing: { mode: 'paid' } | { mode: 'free'; reason: 'expert_choice' | 'payments_disabled' };
  /** `null` when no payment is involved; `false` when the expert charges but has no wallet. */
  paymentReady: boolean | null;
}

const EXPERT_COLUMNS = `e.id, e.alias, e.name, e.specialty, e.contact, e.identity_disclosure,
  e.identity_window_expires_at, e.charges, e.wallet_address`;

function preferenceState(row: ExpertIdentityRow): ExpertPreferenceState {
  return {
    identityDisclosure: row.identity_disclosure,
    identityWindowExpiresAt: row.identity_window_expires_at,
    contact: row.contact,
    charges: row.charges,
    walletAddress: row.wallet_address,
  };
}

/**
 * Reads one expert as the agent may see it at this instant (D10). The window end is
 * checked on every read, so a lapsed window hides the expert before any worker runs.
 */
export async function readPublicExpert(
  client: DatabaseClient,
  expertId: string,
  callId: string | null,
  clock?: IdentityClock,
  freePrivacy = false,
): Promise<PublicExpert> {
  const row = (
    await client.query<CallIdentityRow>(
      `SELECT ${EXPERT_COLUMNS}, c.status AS call_status, c.identity_override, c.charges_override,
              COALESCE(c.interaction_language, e.interaction_language) AS interaction_language,
              COALESCE($3::timestamptz, clock_timestamp()) AS now
       FROM experts e
       LEFT JOIN calls c ON c.id = $2::uuid AND c.expert_id = e.id
       WHERE e.id = $1`,
      [expertId, callId, clock?.() ?? null],
    )
  ).rows[0];
  if (!row) throw new NotFoundError('EXPERT_NOT_FOUND', 'Expert not found');
  const call: CallPreferenceState | null =
    row.call_status === null
      ? null
      : { status: row.call_status, identityOverride: row.identity_override, chargesOverride: row.charges_override };
  if (freePrivacy) {
    const privacy = callId ? (await client.query<{ allow_name:boolean; allow_location:boolean; allow_organization:boolean; public_organization:string | null; allow_email:boolean; allow_linkedin:boolean; email:string | null; linkedin_url:string | null }>(
      `SELECT p.disclose_name AND c.privacy_name_generation=p.name_generation AS allow_name,
       p.disclose_location AND c.privacy_location_generation=p.location_generation AS allow_location,
       p.disclose_organization AND c.privacy_organization_generation=p.organization_generation AS allow_organization,p.public_organization,
       p.disclose_email AND c.privacy_email_generation=p.email_generation AS allow_email,
       p.disclose_linkedin AND c.privacy_linkedin_generation=p.linkedin_generation AS allow_linkedin,e.email,e.linkedin_url
       FROM calls c JOIN expert_privacy_settings p ON p.expert_id=c.expert_id JOIN experts e ON e.id=c.expert_id WHERE c.id=$1 AND c.expert_id=$2`, [callId, expertId])).rows[0] : undefined;
    const safe = (value: string | undefined): string | undefined => {
      if (!value) return undefined;
      try { assertNoContactDetails(value); return value; } catch (error) {
        if (error instanceof InputError) return undefined;
        throw error;
      }
    };
    const professional = await readProfessionalProfile(client,expertId);
    const country = privacy?.allow_location ? safe(professional?.country) : undefined;
    const region = privacy?.allow_location ? safe(professional?.region) : undefined;
    const publicProfile = professional ? { source: professional.source, version: professional.version, updatedAt: professional.updatedAt,
      ...(professional.specializations ? { specializations: professional.specializations } : {}),
      ...(country ? { country } : {}), ...(region ? { region } : {}) } : undefined;
    if (!safe(row.specialty)) throw new InputError('SPECIALTY_NOT_PUBLISHABLE', 'The specialist profile cannot be displayed safely.');
    const name = privacy?.allow_name ? safe(row.name) : undefined;
    const organization = privacy?.allow_organization ? safe(privacy.public_organization ?? undefined) : undefined;
    // Contact travels only with an authorized name (PRD-03 D2); each field also needs its own switch and unchanged generation.
    // Values were validated at registration and are checked again: an e-mail address, an https LinkedIn profile, never free text.
    const email = name && privacy?.allow_email ? safeEmail(privacy.email) : undefined;
    const linkedin = name && privacy?.allow_linkedin ? safeLinkedin(privacy.linkedin_url) : undefined;
    const contactDetails = email || linkedin ? { ...(email ? { email } : {}), ...(linkedin ? { linkedin } : {}) } : undefined;
    return { id: row.id, alias: row.alias, specialty: row.specialty, interactionLanguage: row.interaction_language,
      identity: name ? 'name' : 'hidden', ...(name ? { name } : {}), ...(contactDetails ? { contactDetails } : {}), ...(organization ? { organization } : {}), ...(publicProfile ? { professional: publicProfile } : {}) };
  }
  const professional = await readProfessionalProfile(client,expertId);
  return { ...presentExpert(row, preferenceState(row), call, row.now), interactionLanguage: row.interaction_language,
    ...(professional ? { professional } : {}) };
}

/** Directory for consultation planning. Ordered by alias so the order never hints at names. */
export async function listPublicExperts(
  client: DatabaseClient,
  paymentsEnabled: boolean,
  clock?: IdentityClock,
  whatsappNamespace?: string,
): Promise<ContextExpert[]> {
  const rows = (
    await client.query<ExpertIdentityRow & { available: boolean; invitation_required:boolean; published:ProfessionalProfile|null; additional_information:string|null; professional_version:number|null;professional_updated_at:Date|null }>(
      `WITH clock AS (SELECT COALESCE($1::timestamptz, clock_timestamp()) AS now)
       SELECT ${EXPERT_COLUMNS}, e.interaction_language, clock.now,p.published,p.additional_information,p.version professional_version,p.updated_at professional_updated_at,
              true AS invitation_required,
              ((e.preferred_channel='telegram' AND EXISTS(SELECT 1 FROM expert_channel_identities i WHERE i.expert_id=e.id AND i.channel='telegram' AND i.active))
                OR (e.preferred_channel='whatsapp' AND ($3::boolean OR NOT e.charges) AND EXISTS(SELECT 1 FROM expert_channel_identities i WHERE i.expert_id=e.id
                  AND i.channel='whatsapp' AND i.business_account_id=$2 AND i.active AND i.invitation_consent_at IS NOT NULL AND i.consent_version='whatsapp-participation-1'
                  AND NOT EXISTS(SELECT 1 FROM whatsapp_operations p WHERE p.business_account_id=i.business_account_id AND NOT p.accepting_work))))
              AND NOT EXISTS(SELECT 1 FROM whatsapp_invitations v WHERE v.expert_id=e.id AND v.state IN ('pending','accepted') AND v.expires_at>clock.now)
              AND NOT EXISTS (
                SELECT 1 FROM calls c WHERE c.expert_id = e.id AND c.status<>'closed'
              ) AS available
       FROM experts e CROSS JOIN clock LEFT JOIN expert_professional_profiles p ON p.expert_id=e.id
       ORDER BY e.specialty, e.alias, e.id`,
      [clock?.() ?? null,whatsappNamespace ?? null,paymentsEnabled],
    )
  ).rows;
  return rows.map((row) => {
    const state = preferenceState(row);
    const billing = resolveBilling(paymentsEnabled, state, null);
    const professional=presentProfessionalProfile({published:row.published,additional_information:row.additional_information,
      version:row.professional_version,updated_at:row.professional_updated_at});
    return {
      ...presentExpert(row, state, null, row.now),
      interactionLanguage: row.interaction_language,
      ...(professional ? {professional} : {}),
      available: row.available,
      ...(row.invitation_required ? {invitationRequired:true}:{}),
      billing: billing.mode === 'free' ? { mode: 'free', reason: billing.reason } : { mode: 'paid' },
      paymentReady: billing.mode === 'free' ? null : billing.mode === 'paid',
    };
  });
}
