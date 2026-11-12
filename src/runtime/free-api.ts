import { ChannelOutboxQueue } from '../channels/outbox.js';
import type { DatabasePool } from '../db/pool.js';
import { PrivacyService } from '../interactions/privacy.js';
import { InteractionService } from '../interactions/service.js';
import { createDomainApi } from '../mcp/domain-api.js';
import { CallService } from '../services/call-service.js';
import { DisabledTelegramMessenger } from '../telegram/client.js';
import { validateAccount, type BaileysAccount } from '../whatsapp/baileys/identity.js';
import { WhatsAppConsultationService } from '../whatsapp/consultations.js';
import { WhatsAppInvitationService } from '../whatsapp/invitations.js';

/** Private M2 composition. No socket, migration, seed, model or background timer. */
export async function createFreeApiDomain(pool: DatabasePool, binding: BaileysAccount,
  privacy: PrivacyService = new PrivacyService()) {
  const account = Object.freeze({ ...binding });
  validateAccount(account);
  const schema = await pool.query("SELECT 1 FROM schema_migrations WHERE name='029_api_control_cancellation.up.sql'");
  if (schema.rowCount !== 1) throw new Error('FREE_API_MIGRATIONS_REQUIRED');
  const pinned = await pool.query(`SELECT 1 FROM baileys_accounts WHERE namespace=$1 AND account_jid=$2`,
    [account.namespace, account.accountJid]);
  if (pinned.rowCount !== 1) throw new Error('FREE_API_ACCOUNT_BINDING_REQUIRED');
  const queue: ChannelOutboxQueue = new ChannelOutboxQueue(pool, privacy, (client, key, terms) =>
    key.startsWith('whatsapp-invitation:') ? invitations.authorize(client, key, terms)
      : consultations.authorize(client, key, terms), account);
  const invitations: WhatsAppInvitationService = new WhatsAppInvitationService(pool, privacy, () => ({ outbox: queue, account }));
  const consultations: WhatsAppConsultationService = new WhatsAppConsultationService(pool, account, invitations, () => queue, privacy);
  const messenger = new DisabledTelegramMessenger();
  const callService = new CallService(pool, messenger, undefined, undefined, privacy, () => consultations, 'worker');
  const interactions = new InteractionService(pool, privacy, messenger, () => consultations);
  return {
    api: (token?: string) => createDomainApi({ callService, interactions, invitations }, token),
    // An actual producer, deliberately without dispatch/claim capability.
    queue,
  };
}
