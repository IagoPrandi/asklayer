import type { DatabasePool } from '../db/pool.js';

export type AccountRoleValue = 'user' | 'admin';

/**
 * The only writer of `user.role`. It runs through the operator CLI under its own database role: the web
 * roles hold no UPDATE privilege on the column and Better Auth never accepts it as input (PRD-21 §5.3).
 */
export async function setAccountRole(pool: Pick<DatabasePool, 'query'>, email: string, role: AccountRoleValue): Promise<void> {
  const normalized = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+$/.test(normalized)) throw new Error('ADMIN_ROLE_ARGUMENTS_INVALID');
  const result = await pool.query('UPDATE "user" SET "role"=$2,"updatedAt"=clock_timestamp() WHERE "email"=$1 RETURNING "id"', [normalized, role]);
  if (result.rowCount !== 1) throw new Error('ACCOUNT_NOT_FOUND');
}
