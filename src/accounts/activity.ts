import { createHash } from 'node:crypto';
import type { DatabasePool } from '../db/pool.js';

export const ACTIVITY_PAGE_SIZE = 20;
const SUMMARY_LENGTH = 140;

export type ActivityItem = { id: string; objective: string; state: string; createdAt: Date };
export type ActivityPage = { items: ActivityItem[]; page: number; hasNext: boolean };

/** The investigations store the owner as the SHA-256 of the domain token (`ownerHash` in the interactions module). */
const ownerHashOf = (domainToken: string): string => createHash('sha256').update(domainToken).digest('hex');

/** Shortens on a character boundary (never inside a surrogate pair) and marks the cut. */
export function summarize(objective: string): string {
  const characters = [...objective.replace(/\s+/g, ' ').trim()];
  return characters.length <= SUMMARY_LENGTH ? characters.join('') : `${characters.slice(0, SUMMARY_LENGTH - 1).join('').trimEnd()}…`;
}

/** Read-only, newest first, only this owner's investigations. `page` starts at 1. */
export async function listActivity(pool: DatabasePool, domainToken: string, page: number): Promise<ActivityPage> {
  const { rows } = await pool.query<{ id: string; objective: string; state: string; created_at: Date }>(
    'SELECT id,objective,state,created_at FROM investigations WHERE owner_hash=$1 ORDER BY created_at DESC,id LIMIT $2 OFFSET $3',
    [ownerHashOf(domainToken), ACTIVITY_PAGE_SIZE + 1, (page - 1) * ACTIVITY_PAGE_SIZE]);
  return { page, hasNext: rows.length > ACTIVITY_PAGE_SIZE,
    items: rows.slice(0, ACTIVITY_PAGE_SIZE).map(row => ({ id: row.id, objective: summarize(row.objective), state: row.state, createdAt: row.created_at })) };
}
