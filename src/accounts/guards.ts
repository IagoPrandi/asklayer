import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import { AppError } from '../domain/errors.js';
import type { Language } from '../expert-landing/i18n.js';
import { SIGN_IN_PATH, type Auth } from './auth.js';
import { deactivatedPage } from './app-pages.js';
import { ensureOwner, type AccountOwner } from './owners.js';
import { fetchHeaders, portalResponders } from './routes.js';

export type GuardOptions = { auth: Auth; pool: DatabasePool; origin: string; supportEmail: string };
export type PageRender = (language: Language) => string;
export type Account = { userId: string; email: string; owner: AccountOwner };

/** Shapes an application error like every other portal JSON error; anything else is an outage for the shared handler. */
export const refuse = (reply: FastifyReply, error: unknown) => {
  if (!(error instanceof AppError)) throw error;
  return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
};

export const jsonBody = (request: FastifyRequest): Record<string, unknown> =>
  typeof request.body === 'object' && request.body !== null && !Array.isArray(request.body) ? request.body as Record<string, unknown> : {};

/**
 * The signed-in person's routes (the /app and /expert pages share them). A page redirects to sign-in, an action answers 401;
 * a deactivated account sees only its notice. Origin and cross-site checks for the POSTs are the portal-wide onRequest hook;
 * the actions also accept JSON only, so a plain form post never reaches them.
 */
export function sessionGuards(app: FastifyInstance, { auth, pool, origin, supportEmail }: GuardOptions) {
  const { negotiate, html } = portalResponders(origin.startsWith('https:'));
  const accountOf = async (request: FastifyRequest): Promise<Account | undefined> => {
    const session = await auth.api.getSession({ headers: fetchHeaders(request) });
    if (!session) return undefined;
    return { userId: session.user.id, email: session.user.email, owner: await ensureOwner(pool, session.user.id) };
  };

  /**
   * A page renders HTML with 200. A route with a parameter may instead answer `{ status, render }`, such as the 404 of an id that is
   * not the account's; the guards (session, deactivation) run before, exactly as for every other page.
   */
  const page = (path: string, render: (account: Account, request: FastifyRequest) => Promise<PageRender | { status: number; render: PageRender }>) =>
    app.get(path, async (request, reply) => {
      const language = negotiate(request, reply);
      const account = await accountOf(request);
      // A route with a parameter returns to the address that was opened; a fixed route returns to its own path, as before.
      if (!account) return reply.redirect(`${SIGN_IN_PATH}?next=${encodeURIComponent(path.includes(':') ? request.url.split('?')[0]! : path)}`);
      if (account.owner.disabled) return html(reply, language, deactivatedPage({ language, supportEmail }), 403);
      const rendered = await render(account, request);
      return typeof rendered === 'function' ? html(reply, language, rendered(language)) : html(reply, language, rendered.render(language), rendered.status);
    });

  /** An action: needs a session (401 otherwise) and an active owner (403 once deactivated). */
  const action = (path: string, handler: (account: Account, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>, bodyLimit?: number) =>
    app.post(path, { ...(bodyLimit ? { bodyLimit } : {}) }, async (request, reply) => {
      const current = await accountOf(request);
      if (!current) return reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
      if (current.owner.disabled) return reply.code(403).send({ error: { code: 'ACCOUNT_DEACTIVATED', message: 'This account is deactivated.' } });
      // Actions are called by the page script with JSON: a form or text post is never one of ours.
      if (!request.headers['content-type']?.toLowerCase().startsWith('application/json'))
        return reply.code(415).send({ error: { code: 'JSON_REQUIRED', message: 'Send the request as JSON.' } });
      try { return await handler(current, request, reply); } catch (error) { return refuse(reply, error); }
    });

  return { page, action };
}
