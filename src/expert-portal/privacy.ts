import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { assertNoContactDetails } from '../interactions/contact-guard.js';
import { ConflictError, InputError } from '../domain/errors.js';

/** Disclosure controls concern the specialist only. Incoming media is a distinct consent. */
export const PRIVACY_FIELDS = ['discloseName', 'discloseLocation', 'discloseOrganization', 'acceptDocuments', 'acceptImages', 'acceptAudio', 'discloseEmail', 'discloseLinkedin'] as const;
export type PrivacySettings = Record<(typeof PRIVACY_FIELDS)[number], boolean> & { publicOrganization: string; version: number };
type Row = { disclose_name: boolean; disclose_location: boolean; accept_documents: boolean; accept_images: boolean; accept_audio: boolean; disclose_organization: boolean; disclose_email: boolean; disclose_linkedin: boolean; public_organization: string | null; version: number };
const columns = 'disclose_name,disclose_location,accept_documents,accept_images,accept_audio,disclose_organization,disclose_email,disclose_linkedin,public_organization,version';
const present = (row: Row): PrivacySettings => ({ discloseName: row.disclose_name, discloseLocation: row.disclose_location,
  discloseOrganization: row.disclose_organization, publicOrganization: row.public_organization ?? '', acceptDocuments: row.accept_documents, acceptImages: row.accept_images, acceptAudio: row.accept_audio, discloseEmail: row.disclose_email, discloseLinkedin: row.disclose_linkedin, version: row.version });

/** Read under the caller's transaction when freezing media permissions for a new consultation. */
export async function readExpertPrivacy(client: Pick<DatabaseClient, 'query'>, expertId: string): Promise<PrivacySettings> {
  const row = (await client.query<Row>(`SELECT ${columns} FROM expert_privacy_settings WHERE expert_id=$1`, [expertId])).rows[0];
  if (!row) throw new Error('EXPERT_PRIVACY_SETTINGS_MISSING');
  return present(row);
}

export async function readOwnPrivacy(pool: DatabasePool, userId: string): Promise<PrivacySettings | undefined> {
  const row = (await pool.query<Row>(`SELECT ${columns} FROM expert_privacy_settings p JOIN expert_accounts a ON a.expert_id=p.expert_id WHERE a.user_id=$1`, [userId])).rows[0];
  return row ? present(row) : undefined;
}

export async function saveOwnPrivacy(pool: DatabasePool, userId: string, input: Record<string, unknown>): Promise<void> {
  if (Object.keys(input).length !== PRIVACY_FIELDS.length + 1 || PRIVACY_FIELDS.some(field => typeof input[field] !== 'boolean') || typeof input.publicOrganization !== 'string')
    throw new InputError('PRIVACY_INVALID', 'Invalid privacy settings.');
  // Contact never travels without the name (PRD-03 D2); refused here so nothing is written, whatever the client sends.
  if ((input.discloseEmail || input.discloseLinkedin) && !input.discloseName)
    throw new InputError('PRIVACY_CONTACT_REQUIRES_NAME', 'Share your name before sharing your e-mail or LinkedIn.');
  const organization = input.publicOrganization.trim();
  if (organization.length > 120 || /[\p{Cc}\p{Cf}]/u.test(organization)) throw new InputError('PRIVACY_INVALID', 'Invalid public organization.');
  if (organization) assertNoContactDetails(organization);
  if (input.discloseOrganization && !organization) throw new InputError('PRIVACY_INVALID', 'Enter a public organization before enabling disclosure.');
  await withTransaction(pool, async client => {
    const account = (await client.query<{ expert_id: string }>('SELECT expert_id FROM expert_accounts WHERE user_id=$1', [userId])).rows[0];
    if (!account) throw new ConflictError('EXPERT_LINK_REQUIRED', 'Link your WhatsApp number first.');
    const values = ['discloseName', 'discloseLocation', 'discloseOrganization', 'acceptDocuments', 'acceptImages', 'acceptAudio'].map(field => input[field]);
    const row = (await client.query<Row>(`UPDATE expert_privacy_settings SET disclose_name=$2,disclose_location=$3,
      disclose_organization=$4,accept_documents=$5,accept_images=$6,accept_audio=$7,
      public_organization=$8,
      disclose_email=$9,disclose_linkedin=$10,
      email_generation=email_generation+CASE WHEN disclose_email IS DISTINCT FROM $9 THEN 1 ELSE 0 END,
      linkedin_generation=linkedin_generation+CASE WHEN disclose_linkedin IS DISTINCT FROM $10 THEN 1 ELSE 0 END,
      name_generation=name_generation+CASE WHEN disclose_name IS DISTINCT FROM $2 THEN 1 ELSE 0 END,
      location_generation=location_generation+CASE WHEN disclose_location IS DISTINCT FROM $3 THEN 1 ELSE 0 END,
      organization_generation=organization_generation+CASE WHEN disclose_organization IS DISTINCT FROM $4 OR public_organization IS DISTINCT FROM $8 THEN 1 ELSE 0 END,
      version=version+1,updated_at=clock_timestamp()
      WHERE expert_id=$1 RETURNING ${columns}`, [account.expert_id, ...values, organization || null, input.discloseEmail, input.discloseLinkedin])).rows[0];
    if (!row) throw new Error('EXPERT_PRIVACY_SETTINGS_MISSING');
    await client.query('INSERT INTO expert_privacy_events(expert_id,version,settings) VALUES($1,$2,$3::jsonb)',
      [account.expert_id, row.version, JSON.stringify(present(row))]);
  });
}
