import { describe, expect, it } from 'vitest';
import { AUTHORIZE_PATH, authorizationContinuation, hasAuthorizationQuery, rawQuery } from '../src/accounts/oauth-flow.js';
import { isSitePath } from '../src/accounts/redirect.js';
import { OAUTH_SERVER_ENDPOINTS } from '../src/accounts/routes.js';

const signed = (extra = '') => `response_type=code&client_id=abc&redirect_uri=https%3A%2F%2Fclaude.ai%2Fapi%2Fmcp%2Fauth_callback&state=s&scope=openid+email${extra}`
  + '&exp=1794945735&ba_iat=1794945135024&ba_param=ba_iat&ba_param=client_id&sig=cCwbT%2BK17Bn';

describe('the authorization request carried by sign-in and consent', () => {
  it('reads the raw query without decoding it', () => {
    expect(rawQuery('/sign-in?a=1&b=%2F')).toBe('a=1&b=%2F');
    expect(rawQuery('/sign-in')).toBe('');
  });

  it('recognizes an authorization request only when it names a client and a signature', () => {
    expect(hasAuthorizationQuery(`/sign-in?${signed()}`)).toBe(true);
    expect(hasAuthorizationQuery('/sign-in?client_id=abc')).toBe(false);
    expect(hasAuthorizationQuery('/sign-in?sig=x')).toBe(false);
    expect(hasAuthorizationQuery('/sign-in?next=%2Fapp')).toBe(false);
  });

  it('resumes the original request without the signature fields', () => {
    const target = authorizationContinuation(signed())!;
    expect(target.startsWith(`${AUTHORIZE_PATH}?`)).toBe(true);
    const params = new URLSearchParams(target.split('?')[1]);
    expect([...params.keys()].sort()).toEqual(['client_id', 'redirect_uri', 'response_type', 'scope', 'state']);
    expect(params.get('redirect_uri')).toBe('https://claude.ai/api/mcp/auth_callback');
    expect(params.get('scope')).toBe('openid email');
  });

  it.each([
    ['login', 'login', undefined],
    ['login consent', 'login consent', 'consent'],
    ['select_account create login', 'select_account create login', undefined],
    ['consent', 'consent', 'consent'],
    ['none', 'none', 'none'],
  ])('drops the prompts a fresh sign-in satisfied (%s)', (_name, prompt, expected) => {
    const params = new URLSearchParams(authorizationContinuation(signed(`&prompt=${encodeURIComponent(prompt)}&max_age=0`))!.split('?')[1]);
    expect(params.get('prompt') ?? undefined).toBe(expected);
    expect(params.has('max_age')).toBe(false);
  });

  it('refuses a request too long to travel as a callback path', () => {
    expect(authorizationContinuation(signed(`&state=${'a'.repeat(2100)}`))).toBeUndefined();
  });
});

describe('site paths and OAuth endpoints', () => {
  it('allows a signed authorization request as a site path up to 2048 characters', () => {
    expect(isSitePath(`/${'a'.repeat(2047)}`)).toBe(true);
    expect(isSitePath(`/${'a'.repeat(2048)}`)).toBe(false);
    expect(isSitePath('//evil.example/x')).toBe(false);
  });

  it('exempts exactly the four server-to-server endpoints from the browser Origin rule', () => {
    expect([...OAUTH_SERVER_ENDPOINTS].sort()).toEqual(['/api/auth/oauth2/introspect', '/api/auth/oauth2/register', '/api/auth/oauth2/revoke', '/api/auth/oauth2/token']);
  });
});
