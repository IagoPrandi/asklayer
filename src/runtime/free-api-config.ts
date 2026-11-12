import { validateAccount } from '../whatsapp/baileys/identity.js';
import { FREE_API_ROLE } from '../db/free-roles.js';

/** API accepts pooled queries; the independently configured worker/migrator require direct URLs. */
export function loadFreeApiConfig(env: NodeJS.ProcessEnv = process.env) {
  if (env.PAYMENTS_ENABLED !== 'false' || env.WHATSAPP_PAID_ENABLED !== 'false')
    throw new Error('FREE_API_PAYMENTS_MUST_BE_DISABLED');
  let url: URL;
  try { url = new URL(env.FREE_API_DATABASE_URL ?? ''); }
  catch { throw new Error('FREE_API_DATABASE_URL_INVALID'); }
  if (!['postgres:', 'postgresql:'].includes(url.protocol) || url.pathname.length < 2 ||
      decodeURIComponent(url.username) !== FREE_API_ROLE)
    throw new Error('FREE_API_DATABASE_ROLE_REQUIRED');
  if (url.hostname.endsWith('.neon.tech') && !['require', 'verify-full', 'verify-ca'].includes(url.searchParams.get('sslmode') ?? ''))
    throw new Error('FREE_API_DATABASE_TLS_REQUIRED');
  const account = { namespace: env.WHATSAPP_ACCOUNT_NAMESPACE ?? '', accountJid: env.WHATSAPP_ACCOUNT_JID ?? '' };
  validateAccount(account);
  return { databaseUrl: url.toString(), account };
}
