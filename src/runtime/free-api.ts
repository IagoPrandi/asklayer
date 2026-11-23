import { createHash } from 'node:crypto';
import { assertNoContactDetails } from '../interactions/contact-guard.js';
import { InputError } from '../domain/errors.js';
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
  privacy: PrivacyService = new PrivacyService(), now: () => Date = () => new Date(),
  { publicInvestigationFeedback = false } = {}) {
  if (!publicInvestigationFeedback) assertOperatingHours(now());
  const account = Object.freeze({ ...binding });
  validateAccount(account);
  const schema = await pool.query("SELECT name FROM schema_migrations WHERE name IN ('035_expert_interaction_language.up.sql','036_invitation_summary.up.sql','037_expert_privacy.up.sql','038_expert_organization.up.sql','039_whatsapp_feedback_offers.up.sql')");
  if (schema.rowCount !== 5) throw new Error('FREE_API_MIGRATIONS_REQUIRED');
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
  const callService = new CallService(pool, messenger, undefined, undefined, privacy, () => consultations, 'worker', true);
  const interactions = new InteractionService(pool, privacy, messenger, () => consultations,
    { freePrivacy: true, requireCompletionFeedback: publicInvestigationFeedback });
  return {
    api: (token?: string): AskHumanApi => {
      const api = createDomainApi({ callService, interactions, invitations }, token);
      // All reads/mutations are gated before domain SQL, including callers without Fetch.
      return {
        getConsultationContext: filters => {
          assertOperatingHours(now());
          const subject = filters?.subject?.trim();
          if (!subject) throw new InputError('SUBJECT_REQUIRED', 'Provide a non-identifying consultation subject.');
          const limit = filters?.limit ?? 5;
          if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new InputError('INVALID_PAGE_LIMIT', 'Page limit must be between 1 and 25.');
          const fingerprint = createHash('sha256').update(JSON.stringify([subject, filters?.specialization ?? null, filters?.practiceContext ?? null, filters?.language ?? null, account.namespace])).digest('hex');
          let after: string | undefined;
          if (filters?.cursor !== undefined) {
            try {
              const cursor: unknown = JSON.parse(Buffer.from(filters.cursor, 'base64url').toString('utf8'));
              if (!cursor || typeof cursor !== 'object') throw new Error();
              const c = cursor as Record<string, unknown>;
              if (c.v !== 1 || c.f !== fingerprint || typeof c.i !== 'string' || !/^[0-9a-f-]{36}$/.test(c.i) || Object.keys(c).length !== 3) throw new Error();
              after = c.i;
            } catch { throw new InputError('INVALID_DIRECTORY_CURSOR', 'Directory cursor is invalid or incompatible with these filters.'); }
          }
          for (const value of [subject, filters?.specialization, filters?.practiceContext, filters?.language])
            if (value) assertNoContactDetails(value);
          return api.getConsultationContext().then(async context => {
            const rows = (await pool.query<{ id: string; name: string; disclose_name: boolean; disclose_location: boolean; disclose_organization: boolean; public_organization: string | null }>(
              `SELECT e.id,e.name,p.disclose_name,p.disclose_location,p.disclose_organization,p.public_organization FROM experts e
               JOIN expert_privacy_settings p ON p.expert_id=e.id WHERE expert_is_eligible(e.id,$1)`, [account.namespace])).rows;
            const eligible = new Map(rows.map(row => [row.id, row]));
            const stopwords = new Set(['the', 'and', 'for', 'with', 'about', 'from', 'an', 'as', 'at', 'be', 'by', 'in', 'is', 'it', 'of', 'on', 'or', 'to', 'como', 'para', 'sobre', 'com', 'uma', 'das', 'dos', 'por', 'que', 'ao', 'da', 'de', 'do', 'em', 'na', 'no', 'os', 'se', 'um']);
            const tokens = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US')
              .split(/[^\p{L}\p{N}]+/u).filter(word => word.length >= 2 && !stopwords.has(word));
            const languageCode = (value: string) => {
              const normalized = value.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US').trim().replace(/_/g, '-');
              const labels: Record<string, string> = { english: 'en', ingles: 'en', portuguese: 'pt', portugues: 'pt',
                'brazilian portuguese': 'pt-br', 'portugues brasileiro': 'pt-br' };
              return labels[normalized] ?? normalized;
            };
            const languageMatches = (actual: string, requested: string) => {
              const a = languageCode(actual), b = languageCode(requested);
              if (a === b) return true;
              const [aBase, aRegion] = a.split('-'), [bBase, bRegion] = b.split('-');
              return !!aBase && aBase === bBase && (!aRegion || !bRegion);
            };
            const words = tokens(subject);
            const overlaps = (value: string, wanted: readonly string[]) => tokens(value).some(word => wanted.includes(word));
            const safe = (value: string | undefined): string | undefined => {
              if (!value) return undefined;
              try { assertNoContactDetails(value); return value; } catch (error) {
                if (error instanceof InputError) return undefined;
                throw error;
              }
            };
            const ranked = context.experts.flatMap(expert => {
              const setting = eligible.get(expert.id);
              if (!setting || !expert.available) return [];
              const p = expert.professional;
              const searchable = [expert.specialty, ...(p?.specializations ?? []), ...(p?.practiceContexts ?? [])];
              if (!safe(expert.specialty)) return [];
              const topicScore = words.reduce((sum, word) => sum + (searchable.some(value => overlaps(value, [word])) ? 2 : 0), 0);
              if (!topicScore) return [];
              const score = topicScore
                + (filters?.specialization && searchable.some(value => overlaps(value, tokens(filters.specialization!))) ? 3 : 0)
                + (filters?.practiceContext && p?.practiceContexts?.some(value => overlaps(value, tokens(filters.practiceContext!))) ? 2 : 0)
                + (filters?.language && [expert.interactionLanguage, ...(p?.languages ?? [])].some(value => value && languageMatches(value, filters.language!)) ? 1 : 0);
              const rest = { ...expert };
              delete rest.contact; delete rest.contactDetails; delete rest.name; delete rest.professional;
              // Free-text profile fields can contain contact details. Only fixed specialization tags and
              // specifically authorized location are returned; the private registration email is never used.
              const country = setting.disclose_location ? safe(p?.country) : undefined;
              const region = setting.disclose_location ? safe(p?.region) : undefined;
              const professional = p ? { source: p.source, version: p.version, updatedAt: p.updatedAt,
                ...(p.specializations ? { specializations: p.specializations } : {}), ...(country ? { country } : {}), ...(region ? { region } : {}) } : undefined;
              const name = setting.disclose_name ? safe(setting.name) : undefined;
              const organization = setting.disclose_organization ? safe(setting.public_organization ?? undefined) : undefined;
              return [{ value: { ...rest, identity: name ? 'name' as const : 'hidden' as const,
                ...(name ? { name } : {}), ...(organization ? { organization } : {}), ...(professional ? { professional } : {}) }, score }];
            });
            ranked.sort((a, b) => b.score - a.score || a.value.id.localeCompare(b.value.id));
            const index = after ? ranked.findIndex(entry => entry.value.id === after) : -1;
            if (after && index < 0) throw new InputError('INVALID_DIRECTORY_CURSOR', 'Directory cursor no longer matches an available specialist; restart the search.');
            const remaining = ranked.slice(index + 1);
            const page = remaining.slice(0, limit);
            const last = page.at(-1);
            const nextCursor = remaining.length > limit && last ? Buffer.from(JSON.stringify({ v: 1, f: fingerprint, i: last.value.id })).toString('base64url') : null;
            return { ...context, experts: page.map(entry => entry.value), pagination: { limit, nextCursor },
              solCosts: { ...context.solCosts, description: 'This release is free; no wallet, balance, deposit or payment is required.' } };
          });
        },
        startSession: input => { assertOperatingHours(now()); return api.startSession(input); },
        getSession: id => { assertOperatingHours(now()); return api.getSession(id); },
        endSession: id => { assertOperatingHours(now()); return api.endSession(id); },
        stopResponses: id => { if (!publicInvestigationFeedback) assertOperatingHours(now()); return api.stopResponses(id); },
        getAnswer: id => { if (!publicInvestigationFeedback) assertOperatingHours(now()); return api.getAnswer(id); },
        askExpert: (question, topic, options) => { assertWorkFitsWindow('question', now()); return api.askExpert(question, topic, options); },
        sendFollowup: (id, message, options) => { assertWorkFitsWindow('question', now()); return api.sendFollowup(id, message, options); },
        interaction: (operation, input) => {
          if (!publicInvestigationFeedback || operation === 'create_investigation' || operation === 'share_answer_feedback')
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
