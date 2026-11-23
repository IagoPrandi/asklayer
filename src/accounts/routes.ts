import { readFile } from 'node:fs/promises';
import { APIError } from 'better-auth/api';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { languageCookies, requestLanguage, supportedLanguage, type Language } from '../expert-landing/i18n.js';
import { AUTH_BASE_PATH, CONSENT_PATH, SIGN_IN_PATH, type Auth } from './auth.js';
import type { AccountMessage } from './copy.js';
import { authorizationContinuation, hasAuthorizationQuery, verifiedAuthorizationQuery } from './oauth-flow.js';
import { ASSET_PATH, consentPage, noticePage, queryErrorMessage, signInPage } from './pages.js';
import { safeNextPath } from './redirect.js';

export const AUTH_BODY_LIMIT = 64 * 1024;
export const CONTENT_SECURITY_POLICY = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const HOP_BY_HOP = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'content-length']);
/**
 * OAuth endpoints called server to server by MCP clients (Claude, ChatGPT, Codex, the SDK). Those calls never carry
 * an Origin; every other POST is a browser submission and needs the portal origin (PRD-21 §5.3, M21.3.1).
 */
export const OAUTH_SERVER_ENDPOINTS: ReadonlySet<string> = new Set(
  ['token', 'register', 'revoke', 'introspect'].map(name => `${AUTH_BASE_PATH}/oauth2/${name}`));

/** Path part of the raw request target, without normalisation: only an exact endpoint path is exempt. */
const requestPath = (target: string): string => target.split('?', 1)[0]!;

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

/** Language negotiation and HTML replies shared by every portal page (the `?lang=` choice is remembered in a cookie). */
export function portalResponders(secure: boolean) {
  const negotiate = (request: FastifyRequest, reply: FastifyReply): Language => {
    const query = request.query as Record<string, unknown>;
    const language = requestLanguage(query, request.headers.cookie, request.headers['accept-language']);
    if (typeof query.lang === 'string' && supportedLanguage(query.lang)) reply.header('Set-Cookie', languageCookies(language, secure));
    return language;
  };
  const html = (reply: FastifyReply, language: Language, body: string, status = 200) =>
    reply.code(status).header('Content-Language', language).header('Vary', 'Accept-Language, Cookie').type('text/html; charset=utf-8').send(body);
  return { negotiate, html };
}

/** Response headers every portal page carries: strict CSP, no caching, no framing, no referrer. */
export function setSecurityHeaders(reply: FastifyReply, secure: boolean): void {
  reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
    .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
    .header('Content-Security-Policy', CONTENT_SECURITY_POLICY)
    .header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (secure) reply.header('Strict-Transport-Security', 'max-age=31536000');
}

const ASSET_FILES = [['sign-in.js', 'application/javascript'], ['consent.js', 'application/javascript'], ['app.js', 'application/javascript'],
  ['expert.js', 'application/javascript'], ['admin.js', 'application/javascript'], ['language.js', 'application/javascript'], ['accounts.css', 'text/css']] as const;

/** Serves the bundled scripts and the stylesheet under /portal-assets (the portal and /admin each serve them). */
export function registerAssetRoutes(app: FastifyInstance, assets: URL): void {
  for (const [file, type] of ASSET_FILES)
    app.get(`${ASSET_PATH}/${file}`, async (_request, reply) => reply.type(`${type}; charset=utf-8`).send(await readFile(new URL(file, assets))));
}

export type PortalRouteOptions = { auth: Auth; origin: string; secret: string; assets: URL; supportEmail: string;
  googleEnabled: boolean; localMailDirectory?: string | undefined };

export function registerPortalRoutes(app: FastifyInstance, { auth, origin, secret, assets, supportEmail, googleEnabled, localMailDirectory }: PortalRouteOptions): void {
  const secure = origin.startsWith('https:');
  app.addHook('onRequest', async (request, reply) => {
    setSecurityHeaders(reply, secure);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      const fetchSite = request.headers['sec-fetch-site'];
      // A browser always sends Origin or Sec-Fetch-Site on a POST: only a request with neither is a server call.
      const serverCall = OAUTH_SERVER_ENDPOINTS.has(requestPath(request.url)) && request.headers.origin === undefined && fetchSite === undefined;
      if (!serverCall && (request.headers.origin !== origin || (fetchSite && fetchSite !== 'same-origin')))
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

  const { negotiate, html } = portalResponders(secure);
  const refuse = (reply: FastifyReply, language: Language, message: AccountMessage, path: string, status = 400) =>
    html(reply, language, noticePage({ language, supportEmail, message, path }), status);

  app.get(SIGN_IN_PATH, async (request, reply) => {
    const query = request.query as Record<string, unknown>;
    const language = negotiate(request, reply);
    const session = await auth.api.getSession({ headers: fetchHeaders(request) });
    const error = queryErrorMessage(typeof query.error === 'string' ? query.error : undefined, language);
    const page = { language, supportEmail, error, signedInAs: session?.user.email, googleEnabled, localMailDirectory };
    if (!hasAuthorizationQuery(request.url))
      return html(reply, language, signInPage({ ...page, next: safeNextPath(query.next) }));
    // An application sent the person here to authorize it: after sign-in the same request resumes and reaches consent.
    const oauthQuery = await verifiedAuthorizationQuery(request.url, secret);
    const next = oauthQuery === undefined ? undefined : authorizationContinuation(oauthQuery);
    if (oauthQuery === undefined || next === undefined)
      return refuse(reply, language, 'This authorization request is invalid or has expired. Return to the application and start the connection again.', SIGN_IN_PATH);
    return html(reply, language, signInPage({ ...page, next, oauthQuery }));
  });

  app.get(CONSENT_PATH, async (request, reply) => {
    const language = negotiate(request, reply);
    const oauthQuery = await verifiedAuthorizationQuery(request.url, secret);
    const params = new URLSearchParams(oauthQuery ?? '');
    let redirectHost: string | undefined;
    try {
      const target = new URL(params.get('redirect_uri') ?? '');
      redirectHost = target.protocol === 'http:' || target.protocol === 'https:' ? target.host : `${target.protocol}//${target.host}`;
    } catch { redirectHost = undefined; }
    if (oauthQuery === undefined || redirectHost === undefined)
      return refuse(reply, language, 'This authorization request is invalid or has expired. Return to the application and start the connection again.', CONSENT_PATH);
    const headers = fetchHeaders(request);
    const session = await auth.api.getSession({ headers });
    if (!session) return reply.redirect(`${SIGN_IN_PATH}?${oauthQuery}`);
    let client: Awaited<ReturnType<typeof auth.api.getOAuthClientPublic>>;
    try {
      client = await auth.api.getOAuthClientPublic({ headers, query: { client_id: params.get('client_id') ?? '' } });
    } catch (error) {
      // Only "no such application" is a user-facing outcome; any other failure is an outage and reaches the error handler.
      if (error instanceof APIError && error.statusCode === 404)
        return refuse(reply, language, 'This application could not be found. Return to it and start the connection again.', CONSENT_PATH, 404);
      throw error;
    }
    const scopes = (params.get('scope') ?? '').split(' ').filter(scope => scope.length > 0);
    return html(reply, language, consentPage({ language, supportEmail, oauthQuery, clientName: client.client_name || undefined, redirectHost, scopes, email: session.user.email }));
  });

  registerAssetRoutes(app, assets);
}
