import type { DatabaseClient } from '../db/pool.js';
import { AppError, NotFoundError } from '../domain/errors.js';
import { digest } from './privacy.js';

/** A high-entropy bearer capability identifies the owner, including for free work. */
export function ownerHash(token?: string): string {
  if (!token || !/^[A-Za-z0-9_-]{43,128}$/.test(token))
    throw new AppError(
      'INTERACTION_AUTH_REQUIRED',
      'A persistent interaction access token is required',
      401,
    );
  return digest(token);
}
export function bearer(header?: string): string | undefined {
  return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
}
export async function authorizeInvestigation(
  client: DatabaseClient,
  id: string,
  token?: string,
  lock = false,
) {
  const result = await client.query<{
    id: string;
    state: string;
    version: number;
    max_rounds: number;
    wait_until: Date;
    dossier: Record<string, unknown>;
    objective: string;
  }>(
    `SELECT id,state,version,max_rounds,wait_until,dossier,objective FROM investigations
      WHERE id=$1 AND owner_hash=$2 ${lock ? 'FOR UPDATE' : ''}`,
    [id, ownerHash(token)],
  );
  if (!result.rows[0])
    throw new NotFoundError(
      'INVESTIGATION_NOT_FOUND',
      'Investigation not found',
    );
  return result.rows[0];
}
export async function authorizeCall(
  client: DatabaseClient,
  callId: string,
  token?: string,
) {
  const row = (
    await client.query<{ investigation_id: string | null }>(
      'SELECT investigation_id FROM calls WHERE id=$1',
      [callId],
    )
  ).rows[0];
  if (row?.investigation_id)
    await authorizeInvestigation(client, row.investigation_id, token);
  return row?.investigation_id;
}
