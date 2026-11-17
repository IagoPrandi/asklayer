import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import { AppError, InputError } from '../domain/errors.js';
import type { Language } from '../expert-landing/i18n.js';
import { SIGN_IN_PATH, type Auth } from './auth.js';
import { listActivity } from './activity.js';
import { listConnectedApps, revokeConnectedApp } from './apps.js';
import { accountPage, activityPage, appsPage, APP_PATH, APP_SECTIONS, connectPage, deactivatedPage, keysPage } from './app-pages.js';
import { deactivateAccount } from './deactivation.js';
import { issueAccountKey, keyLabel, listActiveKeys, revokeAccountKey } from './keys.js';
import { ensureOwner, type AccountOwner } from './owners.js';
import { fetchHeaders, portalResponders } from './routes.js';

export type AppRouteOptions = { auth: Auth; pool: DatabasePool; origin: string };
type Account = { userId: string; email: string; owner: AccountOwner };

/** Shapes an application error like every other portal JSON error; anything else is an outage for the shared handler. */
const refuse = (reply: FastifyReply, error: unknown) => {
  if (!(error instanceof AppError)) throw error;
  return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
};

const PAGE_PARAMETER = /^[1-9][0-9]{0,5}$/;

/**
 * The signed-in person's pages and actions (PRD-21 M21.4). Every route needs a session: a page redirects to sign-in,
 * an action answers 401. Origin and cross-site checks for the POSTs are the portal-wide onRequest hook; the actions also
 * accept JSON only, so a plain form post never reaches them. Everything is scoped by the session's user and that user's owner.
 */
export function registerAppRoutes(app: FastifyInstance, { auth, pool, origin }: AppRouteOptions): void {
  const { negotiate, html } = portalResponders(origin.startsWith('https:'));
  const accountOf = async (request: FastifyRequest): Promise<Account | undefined> => {
    const session = await auth.api.getSession({ headers: fetchHeaders(request) });
    if (!session) return undefined;
    return { userId: session.user.id, email: session.user.email, owner: await ensureOwner(pool, session.user.id) };
  };

  const page = (path: string, render: (account: Account, request: FastifyRequest) => Promise<(language: Language) => string>) =>
    app.get(path, async (request, reply) => {
      const language = negotiate(request, reply);
      const account = await accountOf(request);
      if (!account) return reply.redirect(`${SIGN_IN_PATH}?next=${encodeURIComponent(path)}`);
      if (account.owner.disabled) return html(reply, language, deactivatedPage({ language }), 403);
      return html(reply, language, (await render(account, request))(language));
    });

  const [connect, keys, apps, activity, account] = APP_SECTIONS.map(section => section.path);
  page(connect!, () => Promise.resolve(language => connectPage({ language, origin })));
  page(keys!, async ({ owner }) => { const list = await listActiveKeys(pool, owner.id); return language => keysPage({ language, keys: list }); });
  page(apps!, async ({ userId }) => { const list = await listConnectedApps(pool, userId); return language => appsPage({ language, apps: list }); });
  page(activity!, async ({ owner }, request) => {
    const requested = (request.query as Record<string, unknown>).page;
    if (requested !== undefined && !(typeof requested === 'string' && PAGE_PARAMETER.test(requested))) throw new InputError('INVALID_PAGE', 'The page number is invalid.');
    const result = await listActivity(pool, owner.domainToken, requested === undefined ? 1 : Number(requested));
    return language => activityPage({ language, activity: result });
  });
  page(account!, ({ email }) => Promise.resolve(language => accountPage({ language, email })));

  /** An action: needs a session (401 otherwise) and an active owner (403 once deactivated). */
  const action = (path: string, handler: (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    app.post(path, async (request, reply) => {
      const current = await accountOf(request);
      if (!current) return reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
      if (current.owner.disabled) return reply.code(403).send({ error: { code: 'ACCOUNT_DEACTIVATED', message: 'This account is deactivated.' } });
      // Actions are called by the page script with JSON: a form or text post is never one of ours.
      if (!request.headers['content-type']?.toLowerCase().startsWith('application/json'))
        return reply.code(415).send({ error: { code: 'JSON_REQUIRED', message: 'Send the request as JSON.' } });
      try { return await handler(current, request, reply); } catch (error) { return refuse(reply, error); }
    });
  const body = (request: FastifyRequest): Record<string, unknown> =>
    typeof request.body === 'object' && request.body !== null && !Array.isArray(request.body) ? request.body as Record<string, unknown> : {};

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
