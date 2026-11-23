import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { DatabasePool } from '../db/pool.js';
import { AppError } from '../domain/errors.js';
import type { Language } from '../expert-landing/i18n.js';
import { SIGN_IN_PATH, type SessionAuth } from '../accounts/auth.js';
import { fetchHeaders, portalResponders } from '../accounts/routes.js';
import { accessDeniedPage, adminNoticePage, sessionExpiredPage } from './pages.js';

/** An administrator session is valid for at most 12 hours from sign-in (PRD-21 §5.7); after that a new sign-in is required. */
export const ADMIN_SESSION_MAX_MS = 12 * 60 * 60 * 1000;

export type GuardOptions = { auth: SessionAuth; pool: DatabasePool; origin: string; supportEmail: string };
export type Administrator = { userId: string; email: string };

type Access =
  | { kind: 'anonymous' }
  | { kind: 'forbidden' }
  | { kind: 'expired' }
  | { kind: 'admin'; admin: Administrator };

/** The same shape as every portal JSON error. */
export const refuse = (reply: FastifyReply, error: unknown) => {
  if (!(error instanceof AppError)) throw error;
  return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
};
export const jsonBody = (request: FastifyRequest): Record<string, unknown> =>
  typeof request.body === 'object' && request.body !== null && !Array.isArray(request.body) ? request.body as Record<string, unknown> : {};

/**
 * Admin access. A page without a session redirects to sign-in (with `next`), a signed-in person who is not an administrator
 * gets 403, and an administrator whose session is older than 12 hours must sign in again. The role is read from the
 * database on every request, never from the cookie, so removing it from the command line takes effect at once. Origin and
 * cross-site checks for the POSTs are the app-wide onRequest hook; the actions also accept JSON only.
 */
export function adminGuards(app: FastifyInstance, { auth, pool, origin, supportEmail }: GuardOptions) {
  const { negotiate, html } = portalResponders(origin.startsWith('https:'));

  const accessOf = async (request: FastifyRequest): Promise<Access> => {
    const session = await auth.api.getSession({ headers: fetchHeaders(request) });
    if (!session) return { kind: 'anonymous' };
    const role = (await pool.query<{ role: string }>('SELECT role FROM "user" WHERE id=$1', [session.user.id])).rows[0]?.role;
    if (role !== 'admin') return { kind: 'forbidden' };
    if (Date.now() - session.session.createdAt.getTime() > ADMIN_SESSION_MAX_MS) return { kind: 'expired' };
    return { kind: 'admin', admin: { userId: session.user.id, email: session.user.email } };
  };

  const page = (path: string, render: (admin: Administrator, request: FastifyRequest) => Promise<(language: Language) => string>) =>
    app.get(path, async (request, reply) => {
      const language = negotiate(request, reply);
      const access = await accessOf(request);
      if (access.kind === 'anonymous') return reply.redirect(`${SIGN_IN_PATH}?next=${encodeURIComponent(request.url)}`);
      if (access.kind === 'forbidden') return html(reply, language, accessDeniedPage({ language, supportEmail }), 403);
      if (access.kind === 'expired') return html(reply, language, sessionExpiredPage({ language, supportEmail }), 401);
      try {
        return html(reply, language, (await render(access.admin, request))(language));
      } catch (error) {
        // A missing record or a bad filter is an answer for the administrator; anything else is an outage for the shared handler.
        if (!(error instanceof AppError)) throw error;
        return html(reply, language, adminNoticePage({ language, supportEmail, code: error.code }), error.statusCode);
      }
    });

  /** An action: needs an administrator session (401 or 403 otherwise) and a JSON body. */
  const action = (path: string, handler: (admin: Administrator, request: FastifyRequest, reply: FastifyReply) => Promise<unknown>) =>
    app.post(path, { bodyLimit: 8192 }, async (request, reply) => {
      const access = await accessOf(request);
      if (access.kind === 'anonymous') return reply.code(401).send({ error: { code: 'UNAUTHENTICATED', message: 'Sign in to continue.' } });
      if (access.kind === 'forbidden') return reply.code(403).send({ error: { code: 'ADMIN_REQUIRED', message: 'This area is for administrators.' } });
      if (access.kind === 'expired') return reply.code(401).send({ error: { code: 'ADMIN_SESSION_EXPIRED', message: 'Sign in again to continue.' } });
      if (!request.headers['content-type']?.toLowerCase().startsWith('application/json'))
        return reply.code(415).send({ error: { code: 'JSON_REQUIRED', message: 'Send the request as JSON.' } });
      try { return await handler(access.admin, request, reply); } catch (error) { return refuse(reply, error); }
    });

  /**
   * Ends the current session (any signed-in person, including one that expired): the row is deleted and the cookie cleared with the
   * cookie settings of the authentication library. The library's own sign-out also reads the person's linked accounts to build a
   * provider logout address, which the admin role has no reason to read, so the admin ends the session itself.
   */
  const signOut = (path: string) =>
    app.post(path, async (request, reply) => {
      const session = await auth.api.getSession({ headers: fetchHeaders(request) });
      if (session) await pool.query('DELETE FROM session WHERE id=$1', [session.session.id]);
      const { name, attributes } = (await auth.$context).authCookies.sessionToken;
      const sameSite = typeof attributes.sameSite === 'string' ? `; SameSite=${attributes.sameSite.charAt(0).toUpperCase()}${attributes.sameSite.slice(1).toLowerCase()}` : '';
      reply.header('set-cookie', `${name}=; Max-Age=0; Path=${attributes.path ?? '/'}${attributes.httpOnly ? '; HttpOnly' : ''}${sameSite}${attributes.secure ? '; Secure' : ''}`);
      return reply.send({ success: true });
    });

  return { page, action, signOut };
}
