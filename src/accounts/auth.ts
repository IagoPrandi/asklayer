import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { jwt, magicLink } from 'better-auth/plugins';
import { mcp } from '@better-auth/mcp';
import { cimd } from '@better-auth/cimd';
import { fetchClientMetadataResource } from '@better-auth/cimd/node';
import type { ClientMetadataResourceFetch } from '@better-auth/oauth-provider';
import type { DatabasePool } from '../db/pool.js';
import type { PortalConfig } from './config.js';
import { supportedLanguage } from '../expert-landing/i18n.js';
import { signInEmail, type Mailer } from './mailer.js';
import { ensureOwner } from './owners.js';
import { isSitePath } from './redirect.js';

export const AUTH_BASE_PATH = '/api/auth';
export const OAUTH_SCOPES = ['openid', 'profile', 'email', 'offline_access'] as const;
export const SIGN_IN_PATH = '/sign-in';
export const CONSENT_PATH = '/consent';

const CALLBACK_FIELDS = ['callbackURL', 'newUserCallbackURL', 'errorCallbackURL'] as const;

export const mcpResource = (origin: string) => `${origin}/mcp`;
export const authIssuer = (origin: string) => `${origin}${AUTH_BASE_PATH}`;

export type AuthDependencies = {
  pool: DatabasePool;
  config: Pick<PortalConfig, 'origin' | 'secret' | 'google'>;
  mailer: Mailer;
  /** Test seam only: production always uses the DNS-pinning Node transport. */
  fetchClientMetadata?: ClientMetadataResourceFetch;
};

export function createAuth({ pool, config, mailer, fetchClientMetadata }: AuthDependencies) {
  const secure = config.origin.startsWith('https://');
  return betterAuth({
    appName: 'AskHuman',
    baseURL: config.origin,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    database: pool,
    trustedOrigins: [config.origin],
    // Session JWTs must never be usable as MCP access tokens.
    disabledPaths: ['/token'],
    emailAndPassword: { enabled: false },
    socialProviders: {
      google: { clientId: config.google.clientId, clientSecret: config.google.clientSecret, prompt: 'select_account' },
    },
    user: {
      additionalFields: {
        // Granted only by the operator CLI; never accepted from sign-up or profile input. The column default
        // is 'user' and the portal role has no write privilege on it, so even a regression here cannot escalate.
        role: { type: 'string', required: false, input: false },
      },
      deleteUser: { enabled: false },
    },
    session: { expiresIn: 60 * 60 * 24 * 14, updateAge: 60 * 60 * 24 },
    rateLimit: { enabled: true, storage: 'database', window: 60, max: 60 },
    advanced: {
      useSecureCookies: secure,
      cookiePrefix: 'askhuman',
      defaultCookieAttributes: { httpOnly: true, sameSite: 'lax', secure, path: '/' },
      ipAddress: { ipAddressHeaders: ['x-real-ip', 'x-forwarded-for'] },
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
        accessTokenExpiresIn: 60 * 60,
      }),
      cimd({
        fetchClientMetadataResource: fetchClientMetadata ?? fetchClientMetadataResource,
        metadataProfile: 'mcp-2026-07-28',
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
