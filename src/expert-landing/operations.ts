import { z } from 'zod';
import { withTransaction, type DatabasePool } from '../db/pool.js';

const decisionSchema = z.strictObject({
  id: z.uuid(), status: z.enum(['in_review', 'needs_information', 'approved', 'rejected']),
  reviewer: z.string().trim().min(1).max(120), justification: z.string().trim().min(1).max(4000),
  evaluated: z.boolean(), validated: z.boolean(),
}).refine(value => value.status !== 'approved' || (value.evaluated && value.validated),
  'Approval requires completed evaluation and validation.');

/** Available only to an operator database role, never through public HTTP. */
export async function recordReview(pool: DatabasePool, input: unknown): Promise<void> {
  const decision = decisionSchema.parse(input);
  await withTransaction(pool, async client => {
    const record = await client.query('SELECT id FROM expert_pre_registrations WHERE id=$1 AND expires_at>now() FOR UPDATE', [decision.id]);
    if (!record.rowCount) throw new Error('PRE_REGISTRATION_NOT_FOUND_OR_EXPIRED');
    await client.query(`INSERT INTO expert_pre_registration_reviews(registration_id,status,reviewer,justification,evaluated,validated)
      VALUES($1,$2,$3,$4,$5,$6)`, [decision.id,decision.status,decision.reviewer,decision.justification,decision.evaluated,decision.validated]);
    await client.query('UPDATE expert_pre_registrations SET status=$2,updated_at=now() WHERE id=$1', [decision.id,decision.status]);
  });
}

export async function prunePreRegistrations(pool: DatabasePool): Promise<number> {
  return withTransaction(pool, async client => {
    const result = await client.query('DELETE FROM expert_pre_registrations WHERE expires_at<=now()');
    await client.query('DELETE FROM mcp_waitlist WHERE expires_at<=now()');
    await client.query('DELETE FROM expert_landing_rate_limits WHERE expires_at<=now()');
    await client.query("DELETE FROM expert_landing_metrics WHERE day<CURRENT_DATE - 365");
    return result.rowCount ?? 0;
  });
}
