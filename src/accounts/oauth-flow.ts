import { verifyOAuthQueryParams } from '@better-auth/oauth-provider';
import { AUTH_BASE_PATH } from './auth.js';
import { isSitePath } from './redirect.js';

export const AUTHORIZE_PATH = `${AUTH_BASE_PATH}/oauth2/authorize`;

/** Prompts a fresh sign-in has just satisfied; leaving them in would send the user back to the sign-in page. */
const SATISFIED_BY_SIGN_IN = new Set(['login', 'select_account', 'create']);

/** Raw query string of a request target, without the leading `?`. */
export function rawQuery(target: string): string {
  const index = target.indexOf('?');
  return index < 0 ? '' : target.slice(index + 1);
}

/**
 * The signed authorization query carried by `/sign-in` and `/consent` redirects, or undefined when it is missing,
 * forged or expired. The portal-only `lang` parameter is not part of the signature and is removed before checking.
 */
export async function verifiedAuthorizationQuery(target: string, secret: string): Promise<string | undefined> {
  const params = new URLSearchParams(rawQuery(target));
  params.delete('lang');
  const query = params.toString();
  return query.length > 0 && await verifyOAuthQueryParams(query, secret) ? query : undefined;
}

/** True when the request names an authorization flow (it must then verify), as opposed to a plain sign-in. */
export function hasAuthorizationQuery(target: string): boolean {
  const params = new URLSearchParams(rawQuery(target));
  return params.has('sig') && params.has('client_id');
}

/**
 * Where to send the browser after sign-in so the authorization continues to consent and the `code` redirect: the
 * original authorization request, minus the signature fields and the prompts the sign-in satisfied. The authorize
 * endpoint stays the authority on client, redirect URI and scopes, so nothing here is trusted beyond its length.
 */
export function authorizationContinuation(signedQuery: string): string | undefined {
  const params = new URLSearchParams(signedQuery);
  for (const name of [...params.keys()]) if (name === 'sig' || name === 'exp' || name.startsWith('ba_')) params.delete(name);
  const prompt = params.get('prompt');
  if (prompt !== null) {
    const remaining = prompt.split(' ').filter(value => value.length > 0 && !SATISFIED_BY_SIGN_IN.has(value));
    if (remaining.length > 0) params.set('prompt', remaining.join(' ')); else params.delete('prompt');
  }
  params.delete('max_age');
  const target = `${AUTHORIZE_PATH}?${params.toString()}`;
  return isSitePath(target) ? target : undefined;
}
