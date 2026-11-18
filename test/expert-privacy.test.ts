import { describe, expect, it, vi } from 'vitest';
import { buildLandingApp } from '../src/expert-landing/app.js';
import { createPool } from '../src/db/pool.js';
import { loadLandingConfig, type LandingConfig } from '../src/expert-landing/config.js';
import { landingPage } from '../src/expert-landing/page.js';
import { privacyPage } from '../src/expert-landing/privacy.js';

const config: LandingConfig = {
  origin: 'http://localhost:3001', privacyUrl: 'http://localhost:3001/experts/privacy',
  privacyVersion: 'test-v1', supportEmail: 'support@example.org', retentionDays: 90,
  reviewOwner: 'test-reviewer', rateSecret: 'test-only-secret-with-at-least-32-characters',
};

describe('expert privacy notice', () => {
  it.each(['en', 'pt-BR'] as const)('includes portal disclosures and localized terms while keeping historical retention (%s)', language => {
    const page = privacyPage(config, language);
    const expected = language === 'en'
      ? ['Account and sign-in', 'Connected apps and consultations', 'Specialist profile and WhatsApp', 'for 90 days from its original submission']
      : ['Conta e acesso', 'Aplicativos conectados e consultas', 'Perfil de especialista e WhatsApp', 'por 90 dias a partir do envio original'];
    for (const text of expected) expect(page).toContain(text);
    expect(page).toContain('Resend');
    expect(page).toContain(`href="/terms?lang=${language}"`);
    expect(page).toContain(config.privacyVersion);
  });

  it('serves the notice with security headers without accessing application data', async () => {
    const pool = createPool('postgres://unused:unused@127.0.0.1:1/unused_test');
    const query = vi.spyOn(pool, 'query').mockRejectedValue(new Error('Database unavailable'));
    const app = buildLandingApp(pool, config);
    try {
      const response = await app.inject('/experts/privacy?email=private@example.org');
      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html; charset=utf-8');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['content-security-policy']).toContain("frame-ancestors 'none'");
      expect(response.headers['x-frame-options']).toBe('DENY');
      expect(response.body).not.toContain('private@example.org');
      expect(response.body).toContain('<script src="/experts/assets/language.js" defer></script>');
      expect(response.body).not.toMatch(/landing\.js|analytics\.js|_vercel\/insights|<script>/);
      expect(query).not.toHaveBeenCalled();
    } finally { await app.close(); query.mockRestore(); await pool.end(); }
  });

  it('loads Web Analytics through a same-origin external script only when enabled', () => {
    for (const render of [landingPage, privacyPage]) {
      expect(render(config)).not.toContain('/experts/assets/analytics.js');
      const hosted = render({ ...config, webAnalytics: true });
      expect(hosted).toContain('<script src="/experts/assets/analytics.js" defer></script>');
      expect(hosted).not.toMatch(/_vercel\/insights|<script>/);
    }
  });

  it('matches configured retention and escapes dynamic notice and contact values', () => {
    const page = privacyPage({ ...config, privacyVersion: '<script>alert(1)</script>', supportEmail: 'a" onclick="alert(1)' });
    expect(page).toContain('for 90 days from its original submission');
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(page).not.toContain('<script>alert(1)</script>');
    expect(page).not.toContain('onclick="');
    expect(privacyPage({ ...config, retentionDays: 1 })).toContain('for 1 day from its original submission');
  });

  it('requires configuration to identify the same notice linked from the consent form', () => {
    const env = {
      EXPERT_LANDING_ENABLED: 'true', EXPERT_LANDING_ORIGIN: config.origin,
      EXPERT_LANDING_PRIVACY_URL: config.privacyUrl, EXPERT_LANDING_PRIVACY_VERSION: config.privacyVersion,
      EXPERT_LANDING_SUPPORT_EMAIL: config.supportEmail, EXPERT_LANDING_RETENTION_DAYS: '90',
      EXPERT_LANDING_REVIEW_OWNER: config.reviewOwner, EXPERT_LANDING_CLAIMS_REVIEWED: 'true',
      EXPERT_LANDING_RATE_SECRET: config.rateSecret,
    };
    expect(loadLandingConfig(env)?.privacyUrl).toBe(config.privacyUrl);
    expect(() => loadLandingConfig({ ...env, EXPERT_LANDING_PRIVACY_URL: 'https://example.org/privacy' }))
      .toThrow('same-origin /experts/privacy');
    expect(() => loadLandingConfig({ ...env, EXPERT_LANDING_CLAIMS_REVIEWED: 'false' })).toThrow('CLAIMS_REVIEWED');
  });
});
