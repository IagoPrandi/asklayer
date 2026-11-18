import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { ConflictError, InputError, NotFoundError } from '../domain/errors.js';
import { maskDestination, type ReviewStatus } from '../expert-portal/service.js';
import { WHATSAPP_CONSENT_VERSION } from '../whatsapp/participation-notice.js';
import { auditOf, justification, recordAudit, type AuditAction, type AuditRow } from './audit.js';

export const PAGE_SIZE = 25;
export const REVIEW_STATUSES: readonly ReviewStatus[] = ['pending_review', 'approved', 'needs_information', 'suspended'];
export const QUEUE_STATUSES: readonly ReviewStatus[] = ['pending_review', 'needs_information'];
const SPECIALTY_MAX = 120;

export type Checklist = { link: boolean; profile: boolean; terms: boolean; free: boolean };
export type ExpertSummary = {
  id: string; name: string; specialty: string; linkedin: string | null; status: ReviewStatus; note: string | null;
  /** False until the specialist saves the profile: the name and specialty are then only the placeholder of a number linked from the web. */
  profileSaved: boolean; checklist: Checklist;
  /** What expert_is_eligible says now: whether the catalog lists the specialist and invitations are created. */
  eligible: boolean;
  /** When the checklist was first completed and the specialist entered the queue. */
  submittedAt: Date | null;
};
export type ExpertPage = { items: ExpertSummary[]; page: number; hasNext: boolean };

type SummaryRow = { id: string; name: string; specialty: string; linkedin_url: string | null; review_status: ReviewStatus; review_note: string | null;
  saved: boolean; linked: boolean; profile_complete: boolean; terms: boolean; free: boolean; eligible: boolean; submitted_at: Date | null };

const summaryOf = (row: SummaryRow): ExpertSummary => ({ id: row.id, name: row.name, specialty: row.specialty, linkedin: row.linkedin_url,
  status: row.review_status, note: row.review_note, profileSaved: row.saved, submittedAt: row.submitted_at, eligible: row.eligible,
  checklist: { link: row.linked, profile: row.profile_complete, terms: row.terms, free: row.free } });

/** The summary and the checklist, computed from the profile and the active WhatsApp identity, as the specialist's own page does. */
const SUMMARY_SQL = `SELECT e.id,e.name,e.specialty,e.linkedin_url,e.review_status,e.review_note,
  e.profile_updated_at IS NOT NULL AS saved,
  i.id IS NOT NULL AS linked,
  (e.profile_updated_at IS NOT NULL AND char_length(btrim(e.name))>0 AND char_length(btrim(e.specialty))>0
    AND COALESCE(char_length(btrim(e.education)),0)>0 AND COALESCE(char_length(btrim(e.email)),0)>0 AND COALESCE(char_length(btrim(e.phone)),0)>0) AS profile_complete,
  COALESCE(i.invitation_consent_at IS NOT NULL AND i.consent_version=$1,false) AS terms,
  NOT e.charges AS free,
  CASE WHEN i.id IS NULL THEN false ELSE expert_is_eligible(e.id,i.business_account_id) END AS eligible,
  (SELECT min(v.created_at) FROM expert_review_events v WHERE v.expert_id=e.id AND v.kind='submitted') AS submitted_at
  FROM experts e LEFT JOIN expert_channel_identities i ON i.expert_id=e.id AND i.channel='whatsapp' AND i.active`;

const likePattern = (value: string) => `%${value.replace(/[\\%_]/g, character => `\\${character}`)}%`;

/** A page of specialists by status and part of the specialty. Those who completed the checklist come first, oldest first. */
export async function listExperts(pool: DatabasePool, { statuses, specialty, page }: { statuses: readonly ReviewStatus[]; specialty?: string | undefined; page: number }): Promise<ExpertPage> {
  const text = specialty?.trim() ?? '';
  if ([...text].length > SPECIALTY_MAX || /\p{Cc}/u.test(text)) throw new InputError('INVALID_FILTER', 'The specialty filter is invalid.');
  const { rows } = await pool.query<SummaryRow>(`${SUMMARY_SQL} WHERE e.review_status = ANY($2::text[])
    AND ($3::text IS NULL OR e.specialty ILIKE $3 ESCAPE '\\')
    ORDER BY submitted_at ASC NULLS LAST, e.id LIMIT $4 OFFSET $5`,
  [WHATSAPP_CONSENT_VERSION, [...statuses], text === '' ? null : likePattern(text), PAGE_SIZE + 1, (page - 1) * PAGE_SIZE]);
  return { page, hasNext: rows.length > PAGE_SIZE, items: rows.slice(0, PAGE_SIZE).map(summaryOf) };
}

export type ExpertChannel = { channel: string; destination: string; active: boolean; consentAt: Date | null; consentVersion: string | null };
export type ReviewEvent = { kind: string; actor: string; from: string | null; to: string | null; note: string | null; createdAt: Date };
export type ExpertDetail = ExpertSummary & {
  education: string | null; charges: boolean; pausedAt: Date | null; accountEmail: string | null;
  channels: ExpertChannel[]; history: ReviewEvent[]; audit: AuditRow[];
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const requireExpertId = (id: string): void => { if (!UUID.test(id)) throw new NotFoundError('EXPERT_NOT_FOUND', 'Specialist not found.'); };

/** The detail of one specialist: checklist, channels with the destination masked, consent and the review history. */
export async function loadExpert(pool: DatabasePool, id: string): Promise<ExpertDetail> {
  requireExpertId(id);
  const row = (await pool.query<SummaryRow & { education: string | null; charges: boolean; self_paused_at: Date | null; account_email: string | null }>(
    `SELECT s.*,e2.education,e2.charges,e2.self_paused_at,
      (SELECT u.email FROM expert_accounts a JOIN "user" u ON u.id=a.user_id WHERE a.expert_id=s.id) AS account_email
      FROM (${SUMMARY_SQL} WHERE e.id=$2) s JOIN experts e2 ON e2.id=s.id`, [WHATSAPP_CONSENT_VERSION, id])).rows[0];
  if (!row) throw new NotFoundError('EXPERT_NOT_FOUND', 'Specialist not found.');
  const channels = (await pool.query<{ channel: string; external_user_id: string; active: boolean; invitation_consent_at: Date | null; consent_version: string | null }>(
    `SELECT channel,external_user_id,active,invitation_consent_at,consent_version FROM expert_channel_identities WHERE expert_id=$1
     ORDER BY active DESC,channel,id`, [id])).rows;
  const history = (await pool.query<{ kind: string; actor: string; from_status: string | null; to_status: string | null; note: string | null; created_at: Date }>(
    `SELECT kind,actor,from_status,to_status,note,created_at FROM expert_review_events WHERE expert_id=$1 ORDER BY created_at DESC,id LIMIT 50`, [id])).rows;
  return { ...summaryOf(row), education: row.education, charges: row.charges, pausedAt: row.self_paused_at, accountEmail: row.account_email,
    channels: channels.map(channel => ({ channel: channel.channel, destination: maskDestination(channel.external_user_id) ?? '••••', active: channel.active,
      consentAt: channel.invitation_consent_at, consentVersion: channel.consent_version })),
    history: history.map(event => ({ kind: event.kind, actor: event.actor, from: event.from_status, to: event.to_status, note: event.note, createdAt: event.created_at })),
    audit: await auditOf(pool, 'expert', id) };
}

export type ReviewAction = 'approve' | 'request-information' | 'suspend' | 'reactivate';
type Transition = { from: readonly ReviewStatus[]; to: ReviewStatus; kind: string; audit: AuditAction; keepsNote: boolean };
/** Every allowed change of `review_status`. Anything else is refused: a suspended specialist is reactivated, never approved directly. */
export const REVIEW_TRANSITIONS: Readonly<Record<ReviewAction, Transition>> = {
  approve: { from: ['pending_review', 'needs_information'], to: 'approved', kind: 'approved', audit: 'expert_approved', keepsNote: false },
  'request-information': { from: ['pending_review', 'needs_information'], to: 'needs_information', kind: 'needs_information', audit: 'expert_information_requested', keepsNote: true },
  suspend: { from: ['pending_review', 'approved', 'needs_information'], to: 'suspended', kind: 'suspended', audit: 'expert_suspended', keepsNote: false },
  reactivate: { from: ['suspended'], to: 'approved', kind: 'reactivated', audit: 'expert_reactivated', keepsNote: false },
};

/**
 * One review decision: the status change, the review event and the audit event are one transaction. The justification is
 * validated first, so a missing one changes nothing. For a request of information the justification is the message the
 * specialist reads (`review_note`), so the reason and the request are the same text.
 */
export async function reviewExpert(pool: DatabasePool, actor: string, expertId: string, action: ReviewAction, reason: unknown): Promise<ReviewStatus> {
  const transition = REVIEW_TRANSITIONS[action];
  const why = justification(reason);
  requireExpertId(expertId);
  return withTransaction(pool, async client => {
    // The row lock is the one the invitations take, so a decision and an invitation being created are serialized.
    const current = (await client.query<{ review_status: ReviewStatus }>('SELECT review_status FROM experts WHERE id=$1 FOR UPDATE', [expertId])).rows[0];
    if (!current) throw new NotFoundError('EXPERT_NOT_FOUND', 'Specialist not found.');
    if (!transition.from.includes(current.review_status))
      throw new ConflictError('INVALID_REVIEW_TRANSITION', `A specialist who is ${current.review_status} cannot take this decision.`);
    await client.query('UPDATE experts SET review_status=$2,review_note=$3 WHERE id=$1', [expertId, transition.to, transition.keepsNote ? why : null]);
    await client.query(`INSERT INTO expert_review_events(expert_id,kind,actor,from_status,to_status,note) VALUES($1,$2,'admin',$3,$4,$5)`,
      [expertId, transition.kind, current.review_status, transition.to, why]);
    await recordAudit(client, { actor, action: transition.audit, targetType: 'expert', targetId: expertId, justification: why,
      metadata: { from: current.review_status, to: transition.to } });
    return transition.to;
  });
}
