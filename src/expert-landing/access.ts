import type { DatabasePool } from '../db/pool.js';

/** Prevent exposing a service running with the backend/owner credential. */
export async function assertLandingDatabaseRole(pool: DatabasePool): Promise<void> {
  const result = await pool.query<{ forbidden: boolean }>(`SELECT
    has_table_privilege(current_user,'experts','SELECT') OR
    has_table_privilege(current_user,'expert_pre_registration_reviews','INSERT') OR
    has_table_privilege(current_user,'expert_pre_registrations','DELETE') OR
    has_column_privilege(current_user,'expert_pre_registrations','status','UPDATE') OR
    has_column_privilege(current_user,'expert_pre_registrations','full_name','SELECT') OR
    has_column_privilege(current_user,'mcp_waitlist','email','SELECT') OR
    has_table_privilege(current_user,'mcp_waitlist','DELETE') AS forbidden`);
  if (result.rows[0]?.forbidden !== false) throw new Error('EXPERT_LANDING_RESTRICTED_DATABASE_ROLE_REQUIRED');
}
