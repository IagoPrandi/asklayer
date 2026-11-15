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
import { assertOperatingHours, assertWorkFitsWindow } from './operating-hours.js';
import type { AskHumanApi } from '../mcp/api-client.js';

/** Private M2 composition. No socket, migration, seed, model or background timer. */
export async function createFreeApiDomain(pool: DatabasePool, binding: BaileysAccount,
  privacy: PrivacyService = new PrivacyService(), now: () => Date = () => new Date()) {
  assertOperatingHours(now());
  const account = Object.freeze({ ...binding });
  validateAccount(account);
  const schema = await pool.query("SELECT 1 FROM schema_migrations WHERE name='029_api_control_cancellation.up.sql'");
  if (schema.rowCount !== 1) throw new Error('FREE_API_MIGRATIONS_REQUIRED');
  const pinned = await pool.query(`SELECT 1 FROM baileys_accounts WHERE namespace=$1 AND account_jid=$2`,
    [account.namespace, account.accountJid]);
  if (pinned.rowCount !== 1) throw new Error('FREE_API_ACCOUNT_BINDING_REQUIRED');
  const queue: ChannelOutboxQueue = new ChannelOutboxQueue(pool, privacy, (client, key, terms) => {
    assertOperatingHours(now());
    if (key.startsWith('whatsapp-invitation:')) assertWorkFitsWindow('invitation', now());
    else if (terms?.purpose === 'question') assertWorkFitsWindow('question', now());
    return key.startsWith('whatsapp-invitation:') ? invitations.authorize(client, key, terms)
      : consultations.authorize(client, key, terms);
  }, account);
  const invitations: WhatsAppInvitationService = new WhatsAppInvitationService(pool, privacy, () => ({ outbox: queue, account }));
  const consultations: WhatsAppConsultationService = new WhatsAppConsultationService(pool, account, invitations, () => queue, privacy);
  const messenger = new DisabledTelegramMessenger();
  const callService = new CallService(pool, messenger, undefined, undefined, privacy, () => consultations, 'worker');
  const interactions = new InteractionService(pool, privacy, messenger, () => consultations);
  return {
    api: (token?: string): AskHumanApi => {
      const api = createDomainApi({ callService, interactions, invitations }, token);
      // All reads/mutations are gated before domain SQL, including callers without Fetch.
      return {
        getConsultationContext: filters => {
          assertOperatingHours(now());
          return api.getConsultationContext(filters).then(async context => {
            const eligible = new Set((await pool.query<{ id: string }>(`SELECT DISTINCT e.id FROM experts e
            JOIN expert_channel_identities i ON i.expert_id=e.id
            WHERE e.preferred_channel='whatsapp' AND NOT e.charges AND i.channel='whatsapp'
              AND i.business_account_id=$1 AND i.active AND i.invitation_consent_at IS NOT NULL
              AND i.consent_version='whatsapp-participation-1'`, [account.namespace])).rows.map(row => row.id));
            return { ...context, experts: context.experts.filter(expert => eligible.has(expert.id)),
              solCosts: { ...context.solCosts, description: 'This release is free; no wallet, balance, deposit or payment is required.' } };
          });
        },
        startSession: input => { assertOperatingHours(now()); return api.startSession(input); },
        getSession: id => { assertOperatingHours(now()); return api.getSession(id); },
        endSession: id => { assertOperatingHours(now()); return api.endSession(id); },
        stopResponses: id => { assertOperatingHours(now()); return api.stopResponses(id); },
        getAnswer: id => { assertOperatingHours(now()); return api.getAnswer(id); },
        askExpert: (question, topic, options) => { assertWorkFitsWindow('question', now()); return api.askExpert(question, topic, options); },
        sendFollowup: (id, message, options) => { assertWorkFitsWindow('question', now()); return api.sendFollowup(id, message, options); },
        interaction: (operation, input) => {
          assertOperatingHours(now());
          if (operation === 'invite_expert') assertWorkFitsWindow('invitation', now());
          return api.interaction!(operation, input);
        },
      };
    },
    // An actual producer, deliberately without dispatch/claim capability.
    queue,
  };
}
