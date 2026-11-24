import type { FastifyInstance } from 'fastify';
import type { Auth } from '../accounts/auth.js';
import { jsonBody, sessionGuards } from '../accounts/guards.js';
import { requestLanguage } from '../expert-landing/i18n.js';
import type { DatabasePool } from '../db/pool.js';
import { readOwnPrivacy, saveOwnPrivacy } from './privacy.js';
import { EXPERT_PATH, HISTORY_PATH, SETTINGS_PATH, profilePage, settingsPage, whatsappLink } from './pages.js';
import { historyPage, sessionNotFoundPage, sessionPage } from './history-pages.js';
import { acceptParticipation, beginWebLink, deactivateExpertAccount, loadExpertView, loadHistoryView, loadSessionView, saveInteractionLanguage, saveProfessional, saveProfile, setPaused } from './service.js';

/** The profile forms exceed the portal's 4 KiB default (1,000 characters of education alone can take 4 KiB). */
const FORM_BODY_LIMIT = 16 * 1024;

export type ExpertRouteOptions = { auth: Auth; pool: DatabasePool; origin: string; whatsappNumber: string; supportEmail: string };

/**
 * The specialist's pages and actions (PRD-21 M21.5). Same guards as /app: a session for every route, JSON-only POSTs with the
 * portal Origin, and every read and write scoped to the session's account through `expert_accounts`.
 */
export function registerExpertRoutes(app: FastifyInstance, { auth, pool, origin, whatsappNumber, supportEmail }: ExpertRouteOptions): void {
  const { page, action } = sessionGuards(app, { auth, pool, origin, supportEmail });
  const context = (language: 'en' | 'pt-BR') => ({ language, supportEmail, whatsappNumber });

  page(EXPERT_PATH, async ({ userId }) => {
    const view = await loadExpertView(pool, userId);
    const privacy = await readOwnPrivacy(pool, userId);
    return language => profilePage(view, context(language), privacy);
  });
  page(SETTINGS_PATH, async ({ userId, email }) => {
    const view = await loadExpertView(pool, userId);
    return language => settingsPage(view, context(language), email);
  });
  // The history (PRD-26): the list takes its filters from the query string (an allow-list, see `normalizeHistoryQuery`); a session
  // that is not the account's, an id that does not exist and a malformed id all get the same 404.
  page(HISTORY_PATH, async ({ userId }, request) => {
    const view = await loadHistoryView(pool, userId, request.query as Record<string, unknown>);
    return language => historyPage(view, context(language));
  });
  page(`${HISTORY_PATH}/:id`, async ({ userId }, request) => {
    const { id } = request.params as { id: string };
    const session = await loadSessionView(pool, userId, id);
    if (!session) return { status: 404, render: language => sessionNotFoundPage(context(language)) };
    return language => sessionPage(session, id.toLowerCase(), context(language));
  });
  // The Profile used to live here: bookmarks and old links keep working, with the language choice and any other parameter.
  app.get(`${EXPERT_PATH}/profile`, (request, reply) => {
    const query = request.url.indexOf('?');
    return reply.redirect(`${EXPERT_PATH}${query < 0 ? '' : request.url.slice(query)}`);
  });

  action(`${EXPERT_PATH}/link`, async ({ userId, email }, request, reply) => {
    const language = requestLanguage(request.query as Record<string, unknown>, request.headers.cookie, request.headers['accept-language']);
    const { code, expiresAt } = await beginWebLink(pool, userId, email, language);
    const message = `LINK ${code}`;
    return reply.code(201).send({ message, url: whatsappLink(whatsappNumber, message), expiresAt: expiresAt.toISOString() });
  });
  action(`${EXPERT_PATH}/privacy`, async ({ userId }, request, reply) => {
    await saveOwnPrivacy(pool, userId, jsonBody(request));
    return reply.code(200).send({ saved: true });
  });
  action(`${EXPERT_PATH}/profile`, async ({ userId }, request, reply) => {
    const result = await saveProfile(pool, userId, jsonBody(request));
    if (!result.saved) return reply.code(400).send({ error: { code: 'PROFILE_INVALID', message: 'The profile has invalid fields.' }, fields: result.fields });
    return reply.code(200).send({ saved: true });
  }, FORM_BODY_LIMIT);
  action(SETTINGS_PATH, async ({ userId }, request, reply) => {
    await saveInteractionLanguage(pool, userId, jsonBody(request));
    return reply.code(200).send({ saved: true });
  });
  action(`${EXPERT_PATH}/account/deactivate`, async ({ userId, owner, email }, request, reply) => {
    await deactivateExpertAccount(pool, userId, owner.id, email, jsonBody(request).email);
    return reply.code(200).send({ deactivated: true });
  });
  action(`${EXPERT_PATH}/professional`, async ({ userId }, request, reply) => {
    await saveProfessional(pool, userId, jsonBody(request));
    return reply.code(200).send({ saved: true });
  }, FORM_BODY_LIMIT);
  action(`${EXPERT_PATH}/participation`, async ({ userId }, request, reply) => {
    const changed = await acceptParticipation(pool, userId, jsonBody(request).version);
    return reply.code(200).send({ accepted: true, changed });
  });
  action(`${EXPERT_PATH}/pause`, async ({ userId }, _request, reply) => {
    const { changed } = await setPaused(pool, userId, true);
    return reply.code(200).send({ paused: true, changed });
  });
  action(`${EXPERT_PATH}/resume`, async ({ userId }, _request, reply) => {
    const { changed } = await setPaused(pool, userId, false);
    return reply.code(200).send({ paused: false, changed });
  });
}
