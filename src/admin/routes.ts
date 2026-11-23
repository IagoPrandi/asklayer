import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import { InputError } from '../domain/errors.js';
import type { SessionAuth } from '../accounts/auth.js';
import { adminGuards, jsonBody } from './guards.js';
import { listAudit } from './audit.js';
import { QUEUE_STATUSES, REVIEW_STATUSES, listExperts, loadExpert, reviewExpert, type ReviewAction } from './experts.js';
import { loadOperations, setAcceptingWork } from './operations.js';
import { ADMIN_PATH, auditPage, expertPage, expertsPage, operationsPage, queuePage, userPage, usersPage } from './pages.js';
import { deactivateUserAsAdmin, loadUser, revokeAppAsAdmin, revokeKeyAsAdmin, searchUsers } from './users.js';
import type { ReviewStatus } from '../expert-portal/service.js';

export type AdminRouteOptions = { auth: SessionAuth; pool: DatabasePool; origin: string; supportEmail: string; runbookUrl?: string | undefined };

const PAGE_PARAMETER = /^[1-9][0-9]{0,5}$/;

/** One optional query value: absent is fine, repeated or non-text is invalid. */
function queryValue(request: FastifyRequest, name: string): string | undefined {
  const value = (request.query as Record<string, unknown>)[name];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw new InputError('INVALID_FILTER', 'The filter is invalid.');
  return value;
}
function pageNumber(request: FastifyRequest): number {
  const value = queryValue(request, 'page');
  if (value === undefined) return 1;
  if (!PAGE_PARAMETER.test(value)) throw new InputError('INVALID_PAGE', 'The page number is invalid.');
  return Number(value);
}

/**
 * The administrator's pages and actions (PRD-21 M21.6). Every route needs an administrator session of at most 12 hours (see
 * `adminGuards`); every action needs a justification and writes its audit event in the same transaction as the change.
 */
export function registerAdminRoutes(app: FastifyInstance, { auth, pool, origin, supportEmail, runbookUrl }: AdminRouteOptions): void {
  const { page, action, signOut } = adminGuards(app, { auth, pool, origin, supportEmail });

  page(ADMIN_PATH, async (_admin, request) => {
    const queue = await listExperts(pool, { statuses: QUEUE_STATUSES, page: pageNumber(request) });
    return language => queuePage({ language, supportEmail, queue });
  });
  page(`${ADMIN_PATH}/experts`, async (_admin, request) => {
    const status = queryValue(request, 'status');
    if (status !== undefined && status !== '' && !REVIEW_STATUSES.includes(status as ReviewStatus)) throw new InputError('INVALID_FILTER', 'The status filter is invalid.');
    const specialty = queryValue(request, 'specialty') ?? '';
    const chosen = status ? status as ReviewStatus : undefined;
    const result = await listExperts(pool, { statuses: chosen ? [chosen] : REVIEW_STATUSES, specialty, page: pageNumber(request) });
    return language => expertsPage({ language, supportEmail, result, status: chosen, specialty: specialty.trim() });
  });
  page(`${ADMIN_PATH}/experts/:id`, async (_admin, request) => {
    const expert = await loadExpert(pool, (request.params as { id: string }).id);
    return language => expertPage({ language, supportEmail, expert });
  });
  page(`${ADMIN_PATH}/users`, async (_admin, request) => {
    const query = queryValue(request, 'q') ?? '';
    const result = await searchUsers(pool, query, pageNumber(request));
    return language => usersPage({ language, supportEmail, result, query: query.trim() });
  });
  page(`${ADMIN_PATH}/users/:id`, async (_admin, request) => {
    const user = await loadUser(pool, (request.params as { id: string }).id);
    return language => userPage({ language, supportEmail, user });
  });
  page(`${ADMIN_PATH}/operations`, async () => {
    const view = await loadOperations(pool);
    return language => operationsPage({ language, supportEmail, view, runbookUrl });
  });
  page(`${ADMIN_PATH}/audit`, async (_admin, request) => {
    const audit = await listAudit(pool, pageNumber(request));
    return language => auditPage({ language, supportEmail, audit });
  });

  const params = (request: FastifyRequest) => request.params as Record<string, string>;
  const review = (name: ReviewAction) => action(`${ADMIN_PATH}/experts/:id/${name}`, async ({ userId }, request, reply) => {
    const status = await reviewExpert(pool, userId, params(request).id!, name, jsonBody(request).reason);
    return reply.code(200).send({ status });
  });
  for (const name of ['approve', 'request-information', 'suspend', 'reactivate'] as const) review(name);

  action(`${ADMIN_PATH}/users/:id/deactivate`, async ({ userId }, request, reply) => {
    await deactivateUserAsAdmin(pool, userId, params(request).id!, jsonBody(request).reason);
    return reply.code(200).send({ deactivated: true });
  });
  action(`${ADMIN_PATH}/users/:id/keys/:keyId/revoke`, async ({ userId }, request, reply) => {
    await revokeKeyAsAdmin(pool, userId, params(request).id!, params(request).keyId!, jsonBody(request).reason);
    return reply.code(200).send({ revoked: true });
  });
  action(`${ADMIN_PATH}/users/:id/apps/:consentId/revoke`, async ({ userId }, request, reply) => {
    await revokeAppAsAdmin(pool, userId, params(request).id!, params(request).consentId!, jsonBody(request).reason);
    return reply.code(200).send({ revoked: true });
  });
  action(`${ADMIN_PATH}/operations/accepting-work`, async ({ userId }, request, reply) => {
    const body = jsonBody(request);
    const view = await setAcceptingWork(pool, userId, body.accepting, body.reason);
    return reply.code(200).send({ accepting: view.accepting_work });
  });
  signOut(`${ADMIN_PATH}/sign-out`);
}
