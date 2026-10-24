import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { ServiceUnavailableError } from '../domain/errors.js';

/** Compatibility at the transport boundary. Never route a call using the expert's current preference. */
export async function telegramCallDestination(client: Pick<DatabaseClient | DatabasePool, 'query'>, callId: string): Promise<string> {
  const row = (await client.query<{ external_user_id: string }>(`SELECT i.external_user_id FROM calls c
    JOIN expert_channel_identities i ON i.id=c.channel_identity_id AND i.expert_id=c.expert_id
    WHERE c.id=$1 AND i.channel='telegram' AND i.business_account_id='legacy' AND i.active`, [callId])).rows[0];
  if (!row) throw new ServiceUnavailableError('EXPERT_CHANNEL_UNAVAILABLE', 'The consultation transport is unavailable');
  return row.external_user_id;
}

/** Legacy identity-window operations originate on Telegram. Future call preference never moves those notices. */
export async function telegramExpertDestination(client: DatabaseClient, expertId: string): Promise<string> {
  const row = (await client.query<{ external_user_id: string }>(`SELECT i.external_user_id FROM experts e
    JOIN expert_channel_identities i ON i.expert_id=e.id AND i.active
    WHERE e.id=$1 AND i.channel='telegram' AND i.business_account_id='legacy'`, [expertId])).rows[0];
  if (!row) throw new ServiceUnavailableError('EXPERT_CHANNEL_UNAVAILABLE', 'The original expert transport is unavailable');
  return row.external_user_id;
}
