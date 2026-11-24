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

const AVAILABLE_SPECIALTY_LIMIT = 25;
const DIRECTORY_NOTICE = 'This is the specialty directory: no specialist was searched and the specialist list is empty. '
  + 'The specialties below belong to the specialists available now. To list specialists, call get_consultation_context again '
  + 'with a term from one of these specialties as the subject.';
/** The notice never claims that no specialists exist: only that no specialty matched the search. */
const noMatchNotice = (searched: string) => `No specialty matches the ${searched} you provided. This does not mean there are no specialists: `
  + 'the specialties available now are listed in availability. Connect your term to one of those specialties and search again with it, '
  + 'try both the short and the long form of the term (for example, an abbreviation and its full name), or ask the user for the real topic of the question.';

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
  const callService = new CallService(pool, messenger, undefined, undefined, privacy, () => consultations, 'worker', true, true);
  const interactions = new InteractionService(pool, privacy, messenger, () => consultations,
    { freePrivacy: true, requireCompletionFeedback: publicInvestigationFeedback });
  return {
    api: (token?: string): AskHumanApi => {
      const api = createDomainApi({ callService, interactions, invitations }, token);
      // All reads/mutations are gated before domain SQL, including callers without Fetch.
      return {
        getConsultationContext: filters => {
          assertOperatingHours(now());
          const subject = filters?.subject?.trim() || undefined;
          const specialization = filters?.specialization?.trim() || undefined;
          // Without a subject or a specialization nothing is searched: the answer is the specialty directory.
          const searching = Boolean(subject || specialization);
          const limit = filters?.limit ?? 5;
          if (!Number.isInteger(limit) || limit < 1 || limit > 25) throw new InputError('INVALID_PAGE_LIMIT', 'Page limit must be between 1 and 25.');
          if (!searching && (filters?.practiceContext || filters?.language))
            throw new InputError('SEARCH_TERM_REQUIRED', 'Provide a subject or a specialization: practiceContext and language only rank the results of a search.');
          if (!searching && filters?.cursor !== undefined)
            throw new InputError('INVALID_DIRECTORY_CURSOR', 'A directory cursor needs the subject or specialization of the search that issued it.');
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
            const words = tokens(subject ?? '');
            const wantedSpecialization = tokens(specialization ?? '');
            const overlaps = (value: string, wanted: readonly string[]) => tokens(value).some(word => wanted.includes(word));
            const safe = (value: string | undefined): string | undefined => {
              if (!value) return undefined;
              try { assertNoContactDetails(value); return value; } catch (error) {
                if (error instanceof InputError) return undefined;
                throw error;
              }
            };
            // The same specialists feed the search and the availability: eligible, available, with a publishable specialty.
            const candidates = context.experts.flatMap(expert => {
              const setting = eligible.get(expert.id);
              const specialty = safe(expert.specialty);
              return setting && expert.available && specialty ? [{ expert, setting, specialty }] : [];
            });
            const solCosts = { ...context.solCosts, description: 'This release is free; no wallet, balance, deposit or payment is required.' };
            // Of the spellings that differ only by case, accents or spacing, show the accented one (the longest after NFD), then the smallest code.
            const accentedFirst = (a: string, b: string) => {
              const [la, lb] = [a.normalize('NFD').length, b.normalize('NFD').length];
              return la !== lb ? la > lb : a < b;
            };
            const availability = () => {
              const groups = new Map<string, { specialty: string; count: number }>();
              for (const { specialty } of candidates) {
                const shown = specialty.trim();
                const key = shown.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('en-US').split(/\s+/u).filter(Boolean).join(' ');
                const group = groups.get(key);
                if (!group) groups.set(key, { specialty: shown, count: 1 });
                else { group.count += 1; if (accentedFirst(shown, group.specialty)) group.specialty = shown; }
              }
              const sorted = [...groups.entries()].sort(([ka, a], [kb, b]) => b.count - a.count || (ka < kb ? -1 : ka > kb ? 1 : 0));
              return { availableSpecialists: candidates.length,
                specialties: sorted.slice(0, AVAILABLE_SPECIALTY_LIMIT).map(([, group]) => ({ specialty: group.specialty, count: group.count })),
                moreSpecialties: sorted.length > AVAILABLE_SPECIALTY_LIMIT };
            };
            if (!searching)
              return { ...context, experts: [], pagination: { limit, nextCursor: null }, solCosts,
                search: { status: 'directory' as const, notice: DIRECTORY_NOTICE, availability: availability() } };
            const ranked = candidates.flatMap(({ expert, setting }) => {
              const p = expert.professional;
              const searchable = [expert.specialty, ...(p?.specializations ?? []), ...(p?.practiceContexts ?? [])];
              const topicScore = words.reduce((sum, word) => sum + (searchable.some(value => overlaps(value, [word])) ? 2 : 0), 0);
              // The requested specialization qualifies a specialist on its own, not only ranks one that matched the subject.
              const specializationMatch = wantedSpecialization.length > 0 && searchable.some(value => overlaps(value, wantedSpecialization));
              if (!topicScore && !specializationMatch) return [];
              const score = topicScore
                + (specializationMatch ? 3 : 0)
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
            // A continuation page has no notice; an exhausted one (specialists removed after the cursor was issued) has no status at all.
            const search = page.length > 0 ? { status: 'matched' as const }
              : after ? undefined
                : { status: 'no_match' as const, notice: noMatchNotice(subject && specialization ? 'subject or specialization' : subject ? 'subject' : 'specialization'), availability: availability() };
            return { ...context, experts: page.map(entry => entry.value), pagination: { limit, nextCursor }, solCosts, ...(search ? { search } : {}) };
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
