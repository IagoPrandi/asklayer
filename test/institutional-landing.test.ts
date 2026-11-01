import { describe, expect, it, vi } from 'vitest';
import { buildLandingApp } from '../src/expert-landing/app.js';
import { createPool } from '../src/db/pool.js';
import type { LandingConfig } from '../src/expert-landing/config.js';
import { institutionalPage } from '../src/expert-landing/institutional.js';
import { languageCookies } from '../src/expert-landing/i18n.js';

const config: LandingConfig = {
  origin: 'https://example.org', privacyUrl: 'https://example.org/experts/privacy',
  privacyVersion: 'test-v1', supportEmail: 'support@example.org', retentionDays: 90,
  reviewOwner: 'test-reviewer', rateSecret: 'test-only-secret-with-at-least-32-characters',
};

describe('institutional landing', () => {
  it('renders the root with security headers, without database, metrics or registration scripts', async () => {
    const pool = createPool('postgres://unused:unused@127.0.0.1:1/unused_test');
    const query = vi.spyOn(pool, 'query').mockRejectedValue(new Error('Database unavailable'));
    const app = buildLandingApp(pool, config);
    try {
      const response = await app.inject({ url: '/?lang=pt-BR&email=private@example.org' });
      expect(response.statusCode).toBe(200);
      expect(response.headers.location).toBeUndefined();
      expect(response.headers['content-type']).toContain('text/html; charset=utf-8');
      expect(response.headers['content-language']).toBe('pt-BR');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toContain("script-src 'self'");
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.headers['strict-transport-security']).toContain('max-age=');
      expect(response.body).toContain('A sabedoria a um prompt de distância.');
      expect(response.body).not.toContain('private@example.org');
      expect(response.body).toContain('<script src="/experts/assets/language.js" defer></script>');
      expect(response.body).not.toMatch(/assets\/landing\.js|<script>|insights\/script|expert-landing-events|id="registration"/);
      expect(query).not.toHaveBeenCalled();
    } finally { await app.close(); query.mockRestore(); await pool.end(); }
  });

  it.each(['en', 'pt-BR'] as const)('keeps local anchors and specialist destinations usable without JavaScript (%s)', language => {
    const page = institutionalPage(config, language);
    const ids = Array.from(page.matchAll(/\bid="([^"]+)"/g), match => match[1]);
    const anchors = Array.from(page.matchAll(/href="#([^"]+)"/g), match => match[1]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const anchor of anchors) expect(ids).toContain(anchor);
    expect(page).toContain(`href="/experts?lang=${language}"`);
    expect(page).toContain(`href="/experts/privacy?lang=${language}"`);
    expect(page).toContain(`href="/terms?lang=${language}"`);
    expect(page).toContain('data-language-link');
    expect(page).not.toMatch(/id="developers"|README\.md/);
    expect(page).not.toContain('institutional-guide');
    expect(page).not.toContain('npm ci');
    expect(page.match(/<h1\b/g)).toHaveLength(1);
    expect(page.match(/<details>/g)).toHaveLength(4);
    expect(page).not.toMatch(/href="#"|localhost:3000\/mcp/);
  });

  it('escapes dynamic contact data', () => {
    const page = institutionalPage({ ...config, supportEmail: 'a" onclick="alert(1)' });
    expect(page).not.toContain('onclick="');
    expect(page).toContain('&quot;');
  });

  it('expires the old preference before writing the root preference over HTTP as well', () => {
    expect(languageCookies('pt-BR', false)).toEqual([
      'askhuman_language=; Path=/experts; Max-Age=0; SameSite=Lax',
      'askhuman_language=pt-BR; Path=/; Max-Age=31536000; SameSite=Lax',
    ]);
  });
});
