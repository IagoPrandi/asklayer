import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import { InputError } from '../domain/errors.js';
import type { Language } from '../expert-landing/i18n.js';
import type { Auth } from './auth.js';
import { listActivity } from './activity.js';
import { listConnectedApps, revokeConnectedApp } from './apps.js';
import { accountPage, activityPage, appsPage, APP_PATH, APP_SECTIONS, connectPage, keysPage } from './app-pages.js';
import { deactivateAccount } from './deactivation.js';
import { jsonBody, sessionGuards, type Account } from './guards.js';
import { issueAccountKey, keyLabel, listActiveKeys, revokeAccountKey } from './keys.js';

export type AppRouteOptions = { auth: Auth; pool: DatabasePool; origin: string };

const PAGE_PARAMETER = /^[1-9][0-9]{0,5}$/;

/**
 * The signed-in person's pages and actions (PRD-21 M21.4). Every route needs a session (see `sessionGuards`), and everything
 * is scoped by the session's user and that user's owner.
 */
export function registerAppRoutes(app: FastifyInstance, { auth, pool, origin }: AppRouteOptions): void {
  const { page, action } = sessionGuards(app, { auth, pool, origin });
  const appPage = (path: string, render: (
    account: Account,
    request: FastifyRequest,
    linkedExpert: boolean,
  ) => Promise<(language: Language) => string>) => page(path, async (account, request) => {
    const linkedExpert = (await pool.query('SELECT 1 FROM expert_accounts WHERE user_id=$1', [account.userId])).rows.length > 0;
    return render(account, request, linkedExpert);
  });

  const [connect, keys, apps, activity, account] = APP_SECTIONS.map(section => section.path);
  appPage(connect!, (_account, _request, linkedExpert) => Promise.resolve(language => connectPage({ language, origin, linkedExpert })));
  appPage(keys!, async ({ owner }, _request, linkedExpert) => { const list = await listActiveKeys(pool, owner.id); return language => keysPage({ language, keys: list, linkedExpert }); });
  appPage(apps!, async ({ userId }, _request, linkedExpert) => { const list = await listConnectedApps(pool, userId); return language => appsPage({ language, apps: list, linkedExpert }); });
  appPage(activity!, async ({ owner }, request, linkedExpert) => {
    const requested = (request.query as Record<string, unknown>).page;
    if (requested !== undefined && !(typeof requested === 'string' && PAGE_PARAMETER.test(requested))) throw new InputError('INVALID_PAGE', 'The page number is invalid.');
    const result = await listActivity(pool, owner.domainToken, requested === undefined ? 1 : Number(requested));
    return language => activityPage({ language, activity: result, linkedExpert });
  });
  appPage(account!, ({ email }, _request, linkedExpert) => Promise.resolve(language => accountPage({ language, email, linkedExpert })));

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
