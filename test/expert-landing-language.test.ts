import { describe, expect, it, vi } from 'vitest';
import { buildLandingApp } from '../src/expert-landing/app.js';
import { createPool } from '../src/db/pool.js';
import type { LandingConfig } from '../src/expert-landing/config.js';
import { requestLanguage } from '../src/expert-landing/i18n.js';
import { privacyPage } from '../src/expert-landing/privacy.js';

const config: LandingConfig = {
  origin: 'https://example.org', privacyUrl: 'https://example.org/experts/privacy',
  privacyVersion: 'test-v1', supportEmail: 'support@example.org', retentionDays: 90,
  reviewOwner: 'test-reviewer', rateSecret: 'test-only-secret-with-at-least-32-characters',
};

describe('expert landing language preference', () => {
  it.each([
    [{}, '', 'pt-PT,pt;q=0.9,en;q=0.8', 'pt-BR'],
    [{}, '', 'pt;q=0.2,en-US;q=0.9', 'en'],
    [{}, '', 'es-MX,pt-BR;q=0.8,en;q=0.7', 'pt-BR'],
    [{}, '', 'pt;q=0,en;q=1', 'en'],
    [{}, '', 'de,fr', 'en'],
    [{}, 'askhuman_language=en', 'pt-BR', 'en'],
    [{ lang: 'pt-BR' }, 'askhuman_language=en', 'en-US', 'pt-BR'],
    [{ lang: '<script>' }, 'askhuman_language=invalid', 'pt-BR', 'pt-BR'],
    [{ lang: ['en', 'pt'] }, '', 'en', 'en'],
  ])('resolves query, saved choice and weighted browser preferences (%j, %s, %s)', (query, cookie, browser, expected) => {
    expect(requestLanguage(query, cookie, browser)).toBe(expected);
  });

  it('serves both pages in Portuguese, persists explicit choices and isolates responses', async () => {
    const pool = createPool('postgres://unused:unused@127.0.0.1:1/unused_test');
    const query = vi.spyOn(pool, 'query').mockResolvedValue(undefined);
    const app = buildLandingApp(pool, config);
    try {
      for (const url of ['/', '/experts?utm_source=linkedin', '/experts/privacy', '/terms']) {
        const detected = await app.inject({ url, headers: { 'accept-language': 'pt-PT,en;q=0.8' } });
        expect(detected.statusCode).toBe(200);
        expect(detected.headers['content-language']).toBe('pt-BR');
        expect(detected.headers['cache-control']).toBe('no-store');
        expect(detected.body).toContain('lang="pt-BR"');
        expect(detected.body).toContain('id="language"');
        const manual = await app.inject({ url: `${url}${url.includes('?') ? '&' : '?'}lang=en`, headers: { 'accept-language': 'pt-BR' } });
        expect(manual.headers['content-language']).toBe('en');
        expect(manual.headers['set-cookie']).toEqual([
          'askhuman_language=; Path=/experts; Max-Age=0; SameSite=Lax; Secure',
          'askhuman_language=en; Path=/; Max-Age=31536000; SameSite=Lax; Secure',
        ]);
        const remembered = await app.inject({ url, headers: { cookie: 'askhuman_language=en', 'accept-language': 'pt-BR' } });
        expect(remembered.headers['content-language']).toBe('en');
      }
    } finally { await app.close(); query.mockRestore(); await pool.end(); }
  });

  it('links the institutional footer to localized terms and preserves the privacy link', async () => {
    const pool = createPool('postgres://unused:unused@127.0.0.1:1/unused_test');
    const app = buildLandingApp(pool, config);
    try {
      const home = await app.inject({ url: '/?lang=pt-BR' });
      expect(home.body).toContain('href="/terms?lang=pt-BR"');
      const terms = await app.inject({ url: '/terms?lang=pt-BR' });
      expect(terms.body).toContain('Termos de Uso');
      expect(terms.body).toContain('href="/experts/privacy?lang=pt-BR"');
      expect(terms.body).toContain('mailto:support@example.org');
    } finally { await app.close(); await pool.end(); }
  });

  it('keeps configured retention, notice version and support contact in the translated notice', () => {
    const page = privacyPage(config, 'pt-BR');
    expect(page).toContain('por 90 dias a partir do envio original');
    expect(privacyPage({ ...config, retentionDays: 1 }, 'pt-BR')).toContain('por 1 dia a partir do envio original');
    expect(page).toContain('test-v1');
    expect(page).toContain('mailto:support@example.org');
    expect(page).toContain('não é usado para publicidade nem rastreamento');
  });
});
