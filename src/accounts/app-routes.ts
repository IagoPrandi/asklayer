import type { FastifyInstance } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import { InputError } from '../domain/errors.js';
import type { Auth } from './auth.js';
import { listActivity } from './activity.js';
import { listConnectedApps, revokeConnectedApp } from './apps.js';
import { accountPage, activityPage, appsPage, APP_PATH, connectPage, keysPage } from './app-pages.js';
import { deactivateAccount } from './deactivation.js';
import { jsonBody, sessionGuards } from './guards.js';
import { issueAccountKey, keyLabel, listActiveKeys, revokeAccountKey } from './keys.js';

export type AppRouteOptions = { auth: Auth; pool: DatabasePool; origin: string; supportEmail: string };

const PAGE_PARAMETER = /^[1-9][0-9]{0,5}$/;

/**
 * The signed-in person's pages and actions (PRD-21 M21.4). Every route needs a session (see `sessionGuards`), and everything
 * is scoped by the session's user and that user's owner.
 */
export function registerAppRoutes(app: FastifyInstance, { auth, pool, origin, supportEmail }: AppRouteOptions): void {
  const { page, action } = sessionGuards(app, { auth, pool, origin, supportEmail });
  page(APP_PATH, (_account, request) => {
    const { client } = request.query as Record<string, unknown>;
    return Promise.resolve(language => connectPage({ language, supportEmail, origin, client }));
  });
  page(`${APP_PATH}/keys`, async ({ owner }) => {
    const keys = await listActiveKeys(pool, owner.id);
    return language => keysPage({ language, supportEmail, keys });
  });
  page(`${APP_PATH}/apps`, async ({ userId }) => {
    const apps = await listConnectedApps(pool, userId);
    return language => appsPage({ language, supportEmail, apps });
  });
  page(`${APP_PATH}/activity`, async ({ owner }, request) => {
    const requested = (request.query as Record<string, unknown>).page;
    if (requested !== undefined && !(typeof requested === 'string' && PAGE_PARAMETER.test(requested))) throw new InputError('INVALID_PAGE', 'The page number is invalid.');
    const result = await listActivity(pool, owner.domainToken, requested === undefined ? 1 : Number(requested));
    return language => activityPage({ language, supportEmail, activity: result });
  });
  page(`${APP_PATH}/account`, ({ email }) => Promise.resolve(language => accountPage({ language, supportEmail, email })));

  const body = jsonBody;

  action(`${APP_PATH}/keys`, async ({ owner }, request, reply) => {
    const issued = await issueAccountKey(pool, owner.id, keyLabel(body(request).label));
    return reply.code(201).send({ key: { id: issued.id, label: issued.label, prefix: issued.prefix, createdAt: issued.createdAt, expiresAt: issued.expiresAt }, token: issued.token });
  });
  action(`${APP_PATH}/keys/:id/revoke`, async ({ owner }, request, reply) => {
    await revokeAccountKey(pool, owner.id, (request.params as { id: string }).id);
    return reply.code(200).send({ revoked: true });
  });
  action(`${APP_PATH}/apps/:id/revoke`, async ({ userId }, request, reply) => {
    await revokeConnectedApp(pool, userId, (request.params as { id: string }).id);
    return reply.code(200).send({ revoked: true });
  });
  action(`${APP_PATH}/account/deactivate`, async ({ userId, owner, email }, request, reply) => {
    await deactivateAccount(pool, userId, owner.id, email, body(request).email);
    return reply.code(200).send({ deactivated: true });
  });
}
