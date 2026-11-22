import { describe, expect, it, vi } from 'vitest';
import { buildLandingApp } from '../src/expert-landing/app.js';
import { createPool } from '../src/db/pool.js';
import type { LandingConfig } from '../src/expert-landing/config.js';
import { institutionalPage } from '../src/expert-landing/institutional.js';
import { landingPage } from '../src/expert-landing/page.js';
import { languageCookies } from '../src/expert-landing/i18n.js';

const config: LandingConfig = {
  origin: 'https://example.org', privacyUrl: 'https://example.org/experts/privacy',
  privacyVersion: 'test-v1', supportEmail: 'support@example.org', retentionDays: 90,
  reviewOwner: 'test-reviewer', rateSecret: 'test-only-secret-with-at-least-32-characters',
};

describe('institutional landing', () => {
  it.each(['en', 'pt-BR'] as const)('describes the free pilot and profile review without claiming confirmation of replies (%s)', language => {
    const page = institutionalPage(config, language);
    const expected = language === 'en'
      ? ['Consultations in the pilot are free.', 'AskHuman can review profiles and request more information afterward.', 'Consider the answer in context']
      : ['As consultas no piloto são gratuitas.', 'O AskHuman pode avaliar os perfis e pedir mais informações depois.', 'Considere a resposta no seu contexto'];
    for (const text of expected) expect(page).toContain(text);
    expect(page).not.toMatch(/review and validation before joining|checked for relevance|offer free or paid answers|WhatsApp or Telegram/);
    expect(page).not.toMatch(/Replies confirmed by specialists|Respostas confirmadas pelos especialistas|Specialists confirm their own answers|Os especialistas confirmam as próprias respostas/);
  });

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
      expect(response.body).toContain('Será que a IA está sempre certa?');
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
    expect(page.split(`href="/sign-in?next=/expert&amp;lang=${language}"><span data-copy="Become an expert"`)).toHaveLength(4); // desktop header, mobile menu and closing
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

  it.each(['en', 'pt-BR'] as const)('sends every connect call to the portal sign-in and offers no form to fill in (%s)', language => {
    const page = institutionalPage(config, language);
    expect(page.split(`href="/sign-in?next=/app&amp;lang=${language}"`)).toHaveLength(6); // desktop header, mobile menu, hero, MCP access and closing
    expect(page).toContain(language === 'pt-BR' ? 'Conecte seu agente' : 'Connect your agent');
    expect(page).toContain(language === 'pt-BR' ? 'Acesso ao MCP' : 'MCP access');
    expect(page).toContain(language === 'pt-BR' ? 'Entre para obter o endereço de conexão' : 'Sign in to get your connection address');
    expect(page).not.toMatch(/waitlist|lista de espera|type="email"|type="checkbox"|mcp-waitlist\.js/i);
    expect(page.match(/<form\b/g)).toHaveLength(1); // the language picker only
  });

  it('adds MCP waitlist entries write-only, without metrics or revealing existing emails', async () => {
    const pool = createPool('postgres://unused:unused@127.0.0.1:1/unused_test');
    // Every call reads as an unexhausted rate bucket; the waitlist insert ignores its result.
    const query = vi.spyOn(pool, 'query').mockResolvedValue({ rows: [{ attempts: 1, retry: 60 }] } as never);
    const app = buildLandingApp(pool, config);
    const send = (payload: unknown, origin = config.origin) => app.inject({ method: 'POST', url: '/public/mcp-waitlist', headers: { origin }, payload: payload as object });
    try {
      const valid = { email: ' Agent+Owner@Example.org ', language: 'pt-BR', consent: true, website: '' };
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await send(valid);
        expect(response.statusCode).toBe(200);
        expect(response.json()).toEqual({ saved: true });
      }
      const inserts = query.mock.calls.filter(([sql]) => String(sql).includes('mcp_waitlist'));
      expect(inserts).toHaveLength(2);
      expect(String(inserts[0]![0])).toMatch(/ON CONFLICT DO NOTHING$/);
      expect(String(inserts[0]![0])).not.toContain('RETURNING');
      expect(inserts[0]![1]).toEqual(['agent+owner@example.org', 'pt-BR', 'test-v1', 90]);
      const invalid = await send({ ...valid, email: 'not-an-email', consent: false });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json<{ error: { fields: Record<string, string> } }>().error.fields).toEqual({ email: 'Enter a valid email address.', consent: 'Please agree to the Privacy Notice to continue.' });
      expect((await send({ ...valid, phone: '+55' })).statusCode).toBe(400);
      expect((await send(valid, 'https://attacker.example')).statusCode).toBe(403);
      expect(query.mock.calls.some(([sql]) => String(sql).includes('expert_landing_metrics'))).toBe(false);
    } finally { await app.close(); query.mockRestore(); await pool.end(); }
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

describe('expert landing call to action', () => {
  it.each(['en', 'pt-BR'] as const)('sends every join call to the expert portal sign-in and has no form or script of its own (%s)', language => {
    const page = landingPage(config, language);
    expect(page.split(`href="/sign-in?next=/expert&amp;lang=${language}"><span data-copy="Become an expert">${language === 'pt-BR' ? 'Torne-se especialista' : 'Become an expert'}</span>`)).toHaveLength(5); // desktop header, mobile menu, hero and callout
    expect(page.split(`class="button button-secondary" data-language-link href="/sign-in?next=/app&amp;lang=${language}"`)).toHaveLength(3);
    expect(page).not.toContain('↗');
    expect(page).not.toContain('id="join"');
    expect(page).toMatch(/class="container closing"[\s\S]*?<\/section>\s*<section class="container faq section-grid"/);
    expect(page.match(/<footer\b[\s\S]*?<\/footer>/)?.[0]).toBe(institutionalPage(config, language).match(/<footer\b[\s\S]*?<\/footer>/)?.[0]);
    expect(page).not.toMatch(/pre-register|pré-cadastro|id="registration"|type="email"|expert-waitlist|landing\.js/i);
    expect(page.match(/<form\b/g)).toHaveLength(1); // the language picker only
    expect(page).toContain('<script src="/experts/assets/language.js" defer></script>');
    expect(page).not.toContain('data-copy="Sign in with Google or an email link."');
    expect(page).not.toContain('What happens to my answer before it reaches an AI agent?');
  });
});
