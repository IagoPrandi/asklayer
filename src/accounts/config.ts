/** Portal/account configuration. Every value is required; missing values stop startup instead of degrading. */
export type PortalConfig = {
  origin: string;
  secret: string;
  databaseUrl: string;
  google: { clientId: string; clientSecret: string };
  email: { resendApiKey: string; from: string };
  supportEmail: string;
  whatsappNumber: string;
};

const required = (env: NodeJS.ProcessEnv, key: string): string => {
  const value = env[key]?.trim();
  if (!value) throw new Error(`${key} is required`);
  return value;
};

export function portalOrigin(value: string): string {
  let url: URL;
  try { url = new URL(value); } catch { throw new Error('PORTAL_ORIGIN must be an absolute URL'); }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.origin !== value || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)))
    throw new Error('PORTAL_ORIGIN must be an HTTPS origin without path (HTTP only on loopback)');
  return value;
}

export function loadPortalConfig(env: NodeJS.ProcessEnv = process.env): PortalConfig {
  const secret = required(env, 'BETTER_AUTH_SECRET');
  if (secret.length < 32) throw new Error('BETTER_AUTH_SECRET must have at least 32 characters');
  const from = required(env, 'PORTAL_EMAIL_FROM');
  if (!/^[^<>\r\n]+<[^<>\s@]+@[^<>\s@]+>$|^[^\s@<>]+@[^\s@<>]+$/.test(from)) throw new Error('PORTAL_EMAIL_FROM is invalid');
  const support = required(env, 'PORTAL_SUPPORT_EMAIL');
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(support)) throw new Error('PORTAL_SUPPORT_EMAIL is invalid');
  const whatsapp = required(env, 'PORTAL_WHATSAPP_NUMBER');
  if (!/^\+[1-9][0-9]{7,14}$/.test(whatsapp)) throw new Error('PORTAL_WHATSAPP_NUMBER must be E.164');
  const databaseUrl = required(env, 'PORTAL_DATABASE_URL');
  let database: URL;
  try { database = new URL(databaseUrl); } catch { throw new Error('PORTAL_DATABASE_URL must be a PostgreSQL URL'); }
  if (!['postgres:', 'postgresql:'].includes(database.protocol)) throw new Error('PORTAL_DATABASE_URL must be a PostgreSQL URL');
  return {
    origin: portalOrigin(required(env, 'PORTAL_ORIGIN')),
    secret,
    databaseUrl,
    google: { clientId: required(env, 'GOOGLE_CLIENT_ID'), clientSecret: required(env, 'GOOGLE_CLIENT_SECRET') },
    email: { resendApiKey: required(env, 'RESEND_API_KEY'), from },
    supportEmail: support,
    whatsappNumber: whatsapp,
  };
}
