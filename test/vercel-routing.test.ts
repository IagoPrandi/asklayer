import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { routeDestination, rewriteMatcher, type Rewrite } from '../scripts/lib/vercel-routes.js';

type Config = { rewrites: Rewrite[]; functions: Record<string, { includeFiles?: string; maxDuration?: number }>; crons: { path: string }[] };
const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as Config;

const destination = (path: string): string | undefined => routeDestination(config.rewrites, path);

describe('vercel.json routing', () => {
  it.each([
    ['/mcp', '/api/mcp'], ['/mcp?x=1', '/api/mcp'],
    ['/admin', '/api/admin'], ['/admin/', '/api/admin'], ['/admin/experts', '/api/admin'], ['/admin/experts/9f/approve', '/api/admin'],
    ['/sign-in', '/api/portal'], ['/sign-in?next=/app', '/api/portal'], ['/consent', '/api/portal'],
    ['/app', '/api/portal'], ['/app/keys', '/api/portal'], ['/app/apps/3/revoke', '/api/portal'],
    ['/expert', '/api/portal'], ['/expert/profile', '/api/portal'], ['/expert/settings', '/api/portal'], ['/expert/account/deactivate', '/api/portal'],
    ['/api/auth/sign-in/magic-link', '/api/portal'], ['/api/auth/callback/google', '/api/portal'], ['/api/auth/jwks', '/api/portal'],
    ['/.well-known/oauth-authorization-server/api/auth', '/api/portal'], ['/.well-known/oauth-protected-resource/mcp', '/api/portal'],
    ['/portal-assets/sign-in.js', '/api/portal'], ['/portal-assets/admin.js', '/api/portal'], ['/portal-assets/language.js', '/api/portal'],
  ])('sends %s to %s', (path, expected) => expect(destination(path)).toBe(expected));

  it.each([
    '/', '/?lang=pt-BR', '/experts', '/experts?lang=en', '/experts/', '/experts/privacy', '/experts/assets/landing.css', '/terms',
    // The brand files of the portal header and footer are the landing's, served on the same origin by the catch-all.
    '/experts/assets/askhuman-monogram.svg', '/experts/assets/askhuman-wordmark.svg', '/experts/assets/askhuman-logo.svg',
    '/public/expert-pre-registrations', '/public/mcp-waitlist', '/internal/maintenance',
    // Names that only start like a portal path belong to the landing: no prefix collision.
    '/expertise', '/appendix', '/administrator', '/mcp-guide', '/sign-in-help', '/consents', '/portal-assets-old',
  ])('keeps %s on the landing function', path => expect(destination(path)).toBe('/api/index'));

  it('keeps /experts (landing) and /expert (portal) apart in both directions', () => {
    expect(destination('/experts')).toBe('/api/index');
    expect(destination('/expert')).toBe('/api/portal');
    expect(destination('/expert/experts')).toBe('/api/portal');
    expect(destination('/experts/expert')).toBe('/api/index');
  });

  it('ends with the catch-all and names only functions that exist and are configured', () => {
    expect(config.rewrites.at(-1)).toEqual({ source: '/(.*)', destination: '/api/index' });
    expect(config.rewrites.slice(0, -1).some(rewrite => rewrite.source === '/(.*)')).toBe(false);
    for (const { destination: target } of config.rewrites) {
      expect(existsSync(`${target.slice(1)}.ts`), target).toBe(true);
      expect(config.functions[`${target.slice(1)}.ts`], target).toBeDefined();
    }
    // Every function file is routed, and a file under api/ that is not routed would be a public URL nobody reviewed.
    expect(Object.keys(config.functions).sort()).toEqual(['api/admin.ts', 'api/index.ts', 'api/mcp.ts', 'api/portal.ts']);
  });

  it('packages the built assets with the functions that read them and applies a duration to every function', () => {
    expect(config.functions['api/index.ts']?.includeFiles).toBe('dist/expert-landing/assets/**');
    for (const name of ['api/portal.ts', 'api/admin.ts']) expect(config.functions[name]?.includeFiles).toBe('dist/accounts/assets/**');
    expect(config.functions['api/mcp.ts']?.includeFiles).toBeUndefined();
    for (const [name, settings] of Object.entries(config.functions)) expect(settings.maxDuration, name).toBeGreaterThan(0);
  });

  it('refuses a rewrite syntax it has not been reviewed for', () => {
    expect(() => rewriteMatcher('/blog/:id([0-9]+)')).toThrow('Unsupported rewrite syntax');
    expect(() => rewriteMatcher('/a/:b+')).toThrow('Unsupported rewrite syntax');
    expect(() => rewriteMatcher('/api/auth/:path*')).toThrow('Unsupported rewrite syntax');
  });

  it('keeps the maintenance cron on a landing path', () => {
    for (const cron of config.crons) expect(destination(cron.path)).toBe('/api/index');
  });
});
