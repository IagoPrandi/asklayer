export const DEFAULT_NEXT_PATH = '/app';
const PLACEHOLDER_ORIGIN = 'https://portal.invalid';
/** Room for a signed OAuth authorization request (client, redirect URI, PKCE challenge, state, resource) as `next`. */
const MAX_SITE_PATH = 2048;

/**
 * A redirect target may only name a path of this site: it starts with a single `/` and carries no
 * backslash or control character, so no browser can read it as another host (`//host`, `/\host`).
 */
export function isSitePath(value: string): boolean {
  if (value.length === 0 || value.length > MAX_SITE_PATH) return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (character === '\\' || code < 0x20 || code === 0x7f) return false;
  }
  try { return new URL(value, PLACEHOLDER_ORIGIN).origin === PLACEHOLDER_ORIGIN; } catch { return false; }
}

/** `next` from a sign-in link: a site path, or the default. A crafted link can never send a user to another site. */
export function safeNextPath(value: unknown): string {
  if (typeof value !== 'string' || !isSitePath(value)) return DEFAULT_NEXT_PATH;
  const url = new URL(value, PLACEHOLDER_ORIGIN);
  return `${url.pathname}${url.search}`;
}
