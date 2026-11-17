import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { languageCookies, requestLanguage, supportedLanguage } from '../expert-landing/i18n.js';
import { AUTH_BASE_PATH, SIGN_IN_PATH, type Auth } from './auth.js';
import { ASSET_PATH, queryErrorMessage, signInPage } from './pages.js';
import { safeNextPath } from './redirect.js';

export const AUTH_BODY_LIMIT = 64 * 1024;
const CONTENT_SECURITY_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const HOP_BY_HOP = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length']);

/** Builds the Fetch request Better Auth expects from the Fastify request; the URL comes from configuration, never from Host. */
export function toFetchRequest(request: FastifyRequest, origin: string): Request {
  const headers = fetchHeaders(request);
  const body = request.body;
  const carriesBody = request.method !== 'GET' && request.method !== 'HEAD' && Buffer.isBuffer(body) && body.length > 0;
  return new Request(`${origin}${request.url}`, { method: request.method, headers, ...(carriesBody ? { body: new Uint8Array(body) } : {}) });
}

/** Copies status, headers (every Set-Cookie kept separate) and body of a Fetch response to Fastify. */
export async function sendFetchResponse(reply: FastifyReply, response: Response): Promise<FastifyReply> {
  reply.status(response.status);
  for (const [name, value] of response.headers) {
    if (name === 'set-cookie' || HOP_BY_HOP.has(name)) continue;
    reply.header(name, value);
  }
  const cookies = response.headers.getSetCookie();
  if (cookies.length > 0) reply.header('set-cookie', cookies);
  return reply.send(response.body ? Buffer.from(await response.arrayBuffer()) : undefined);
}

export function fetchHeaders(request: FastifyRequest): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value === undefined || HOP_BY_HOP.has(name)) continue;
    for (const item of Array.isArray(value) ? value : [value]) headers.append(name, item);
  }
  return headers;
}

export type PortalRouteOptions = { auth: Auth; origin: string; assets: URL };

export function registerPortalRoutes(app: FastifyInstance, { auth, origin, assets }: PortalRouteOptions): void {
  const secure = origin.startsWith('https:');
  app.addHook('onRequest', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
      .header('Content-Security-Policy', CONTENT_SECURITY_POLICY)
      .header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (secure) reply.header('Strict-Transport-Security', 'max-age=31536000');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const fetchSite = request.headers['sec-fetch-site'];
      if (request.headers.origin !== origin || (fetchSite && fetchSite !== 'same-origin'))
        return reply.code(403).send({ error: { code: 'ORIGIN_FORBIDDEN', message: 'Submit from the AskHuman portal.' } });
    }
  });
  app.setErrorHandler((error: { statusCode?: number }, request, reply) => {
    if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500)
      return reply.code(error.statusCode).send({ error: { code: 'INVALID_REQUEST', message: 'The request is invalid.' } });
    // Only a fixed code is logged: never the URL (magic-link tokens), body, e-mail or driver message.
    request.log.error({ code: 'PORTAL_REQUEST_FAILED' }, 'Portal request failed');
    return reply.code(503).send({ error: { code: 'PORTAL_UNAVAILABLE', message: 'The portal is unavailable. Please try again.' } });
  });

  // Better Auth reads the raw body itself (JSON, form or empty), so Fastify must not parse it.
  app.register((scoped, _options, done) => {
    scoped.removeAllContentTypeParsers();
    scoped.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: AUTH_BODY_LIMIT }, (_request, body, next) => next(null, body));
    const forward = async (request: FastifyRequest, reply: FastifyReply) =>
      sendFetchResponse(reply, await auth.handler(toFetchRequest(request, origin)));
    scoped.route({ method: ['GET', 'HEAD', 'POST'], url: `${AUTH_BASE_PATH}/*`, bodyLimit: AUTH_BODY_LIMIT, handler: forward });
    scoped.route({ method: ['GET', 'HEAD'], url: '/.well-known/*', handler: forward });
    done();
  });

  app.get(SIGN_IN_PATH, async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const language = requestLanguage(query, request.headers.cookie, request.headers['accept-language']);
    if (typeof query.lang === 'string' && supportedLanguage(query.lang)) reply.header('Set-Cookie', languageCookies(language, secure));
    const session = await auth.api.getSession({ headers: fetchHeaders(request) });
    return reply.header('Content-Language', language).header('Vary', 'Accept-Language, Cookie').type('text/html; charset=utf-8')
      .send(signInPage({ language, next: safeNextPath(query.next),
        error: queryErrorMessage(typeof query.error === 'string' ? query.error : undefined, language),
        signedInAs: session?.user.email }));
  });

  for (const [file, type] of [['sign-in.js', 'application/javascript'], ['accounts.css', 'text/css']] as const) {
    app.get(`${ASSET_PATH}/${file}`, async (_request, reply) => reply.type(`${type}; charset=utf-8`).send(await readFile(new URL(file, assets))));
  }
}
