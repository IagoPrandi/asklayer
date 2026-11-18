import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { jwt, magicLink } from 'better-auth/plugins';
import { mcp } from '@better-auth/mcp';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import type { Logger } from '@better-auth/core/env';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import type { DatabasePool } from '../db/pool.js';
import type { PortalConfig } from './config.js';
import { supportedLanguage } from '../expert-landing/i18n.js';
import { signInEmail, type Mailer } from './mailer.js';
import { ensureOwner } from './owners.js';
import { isSitePath } from './redirect.js';
import { AUTH_BASE_PATH, mcpResource } from './oauth-urls.js';

export { AUTH_BASE_PATH, mcpResource };
export const OAUTH_SCOPES = ['openid', 'profile', 'email', 'offline_access'] as const;
export const SIGN_IN_PATH = '/sign-in';
export const CONSENT_PATH = '/consent';

/** D-E21-10: clients enter only by registration (DCR) or metadata document (CIMD); a signed-in person cannot manage clients. */
export const DISABLED_OAUTH_PATHS = ['/oauth2/create-client', '/oauth2/update-client', '/oauth2/delete-client',
  '/oauth2/client/rotate-secret', '/oauth2/get-clients', '/oauth2/get-client',
  // D-E21-12: `delete-consent` would drop the consent and leave the tokens alive, so revocation is only the portal's (/app/apps).
  '/oauth2/delete-consent', '/oauth2/update-consent'] as const;
/** D-E21-13: a revoked application keeps a token it already holds only until it expires, so the lifetime is short (15 minutes). */
export const ACCESS_TOKEN_LIFETIME_SECONDS = 15 * 60;
/** D-E21-9: the per-address limits of the OAuth endpoints agents call from shared provider addresses (30 and 120 per minute). */
export const OAUTH_RATE_LIMIT = { register: { window: 60, max: 30 }, token: { window: 60, max: 120 } } as const;
/** D-E21-11: a token without a user cannot resolve an owner, so client credentials are neither offered nor accepted. */
export const OAUTH_GRANT_TYPES = ['authorization_code', 'refresh_token'] as const;

const CALLBACK_FIELDS = ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL'] as const;
const authLogger: Logger = {
  level: 'warn',
  log(level, message) {
    // Library diagnostics may contain callback URLs, provider responses or unredacted database errors.
    const code = message === 'Error pruning rate limit rows' ? 'AUTH_RATE_LIMIT_PRUNE_FAILED' : `AUTH_LIBRARY_${level.toUpperCase()}`;
    process.stderr.write(`${code}\n`);
  },
};

/** Session lifetime and cookie settings, shared by the portal and by /admin, so both read the same cookie. */
const SESSION_OPTIONS = { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 } as const;
const cookieOptions = (origin: string) => {
  const secure = origin.startsWith('https://');
  return { useSecureCookies: secure, cookiePrefix: 'askhuman',
    defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure, path: '/' } } as const;
};

export type AuthDependencies = {
  pool: DatabasePool;
  config: Pick<PortalConfig, 'origin' | 'secret'> & Partial<Pick<PortalConfig, 'google'>>;
  mailer: Mailer;
  /** Header set by the trusted ingress. Direct application fixtures may set their own test address. */
  clientIpHeader?: string;
  /** Test seam only: production always uses the DNS-pinning Node transport. */
  fetchClientMetadata?: ClientMetadataResourceFetch;
};

/**
 * The session reader of /admin (PRD-21 M21.6): the same secret, cookie and session settings as the portal, but no sign-in
 * method, no OAuth provider and no handler, because the admin role neither signs anyone in nor writes OAuth tables.
 * It never refreshes a session (the admin role cannot write one): the administrator's 12 hour limit counts from sign-in.
 */
export function createSessionAuth({ pool, config }: { pool: DatabasePool; config: Pick<PortalConfig, 'origin' | 'secret'> }) {
  return betterAuth({
    appName: 'AskHuman',
    baseURL: config.origin,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    database: pool,
    logger: authLogger,
    trustedOrigins: [config.origin],
    emailAndPassword: { enabled: false },
    session: { ...SESSION_OPTIONS, disableSessionRefresh: true },
    advanced: { ...cookieOptions(config.origin) },
  });
}
export type SessionAuth = ReturnType<typeof createSessionAuth>;

export function createAuth({ pool, config, mailer, clientIpHeader, fetchClientMetadata }: AuthDependencies) {
  return betterAuth({
    appName: 'AskHuman',
    baseURL: config.origin,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    database: pool,
    logger: authLogger,
    trustedOrigins: [config.origin],
    // Session JWTs must never be usable as MCP access tokens (`/token`), and a signed-in person manages no OAuth client (D-E21-10).
    disabledPaths: ['/token', ...DISABLED_OAUTH_PATHS],
    emailAndPassword: { enabled: false },
    socialProviders: config.google ? { google: { ...config.google, prompt: 'select_account' } } : {},
    user: {
      additionalFields: {
        // Granted only by the operator CLI; never accepted from sign-up or profile input. The column default
        // is 'user' and the portal role has no write privilege on it, so even a regression here cannot escalate.
        role: { type: 'string', required: false, input: false },
      },
      deleteUser: { enabled: false },
    },
    session: { ...SESSION_OPTIONS },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 60 },
    advanced: {
      ...cookieOptions(config.origin),
      ipAddress: { ipAddressHeaders: clientIpHeader ? [clientIpHeader] : ['x-real-ip', 'x-forwarded-for'] },
    },
    hooks: {
      // Refuse an off-site callback when the request is made, not only when the link is opened.
      before: createAuthMiddleware(ctx => {
        for (const source of [ctx.body, ctx.query] as (Record<string, unknown> | undefined)[]) {
          for (const field of CALLBACK_FIELDS) {
            const value = source?.[field];
            if (value !== undefined && !(typeof value === 'string' && isSitePath(value)))
              throw APIError.from('BAD_REQUEST', { code: 'INVALID_CALLBACK_URL', message: 'Callback URLs must be paths of this site.' });
          }
        }
        return Promise.resolve();
      }),
    },
    // A failing sign-in redirect lands on our page (strict CSP) instead of the library's inline-script error page.
    onAPIError: { errorURL: SIGN_IN_PATH },
    databaseHooks: {
      // Exactly one MCP owner per account (UNIQUE user_id); the session hook repairs a failed first attempt.
      user: { create: { after: async user => { await ensureOwner(pool, user.id); } } },
      session: { create: { after: async session => { await ensureOwner(pool, session.userId); } } },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      magicLink({
        expiresIn: 600,
        sendMagicLink: async ({ email, url, metadata }) => {
          const language = supportedLanguage(typeof metadata?.language === 'string' ? metadata.language : undefined) ?? 'en';
          try {
            await mailer.send({ to: email, ...signInEmail(url, language) });
          } catch {
            // Explicit to the user: never report a link as sent when delivery failed (PRD-21 §4.2).
            throw APIError.from('BAD_GATEWAY', { code: 'EMAIL_DELIVERY_FAILED', message: 'The sign-in email could not be sent.' });
          }
        },
      }),
      mcp({
        loginPage: SIGN_IN_PATH,
        consentPage: CONSENT_PATH,
        resource: mcpResource(config.origin),
        scopes: [...OAUTH_SCOPES],
        clientRegistrationDefaultScopes: [...OAUTH_SCOPES],
        // ChatGPT and Claude register through RFC 7591; CIMD serves clients using the 2026 MCP profile.
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: 'infer',
        accessTokenExpiresIn: ACCESS_TOKEN_LIFETIME_SECONDS,
        grantTypes: [...OAUTH_GRANT_TYPES],
        rateLimit: OAUTH_RATE_LIMIT,
      }),
      cimd({
        fetchClientMetadataResource: fetchClientMetadata ?? fetchClientMetadataResource,
        metadataProfile: 'mcp-2026-07-28',
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
