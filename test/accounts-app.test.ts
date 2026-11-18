import { describe, expect, it } from 'vitest';
import { accountPage, activityPage, appsPage, connectPage, deactivatedPage, keysPage } from '../src/accounts/app-pages.js';
import { summarize } from '../src/accounts/activity.js';
import { confirmsEmail } from '../src/accounts/deactivation.js';
import { MAX_ACTIVE_KEYS, keyLabel } from '../src/accounts/keys.js';
import { ACCESS_TOKEN_LIFETIME_SECONDS, DISABLED_OAUTH_PATHS, OAUTH_GRANT_TYPES, OAUTH_RATE_LIMIT } from '../src/accounts/auth.js';
import { PORTAL_ROLE, ROLE_GRANTS } from '../src/db/portal-roles.js';
import type { Language } from '../src/expert-landing/i18n.js';

const ORIGIN = 'https://www.example.org';
const URL_MCP = `${ORIGIN}/mcp`;
const key = { id: '11111111-1111-4111-8111-111111111111', label: '<b>Laptop</b>', prefix: 'ah_abc123', createdAt: new Date('2026-11-01T10:00:00Z'),
  expiresAt: new Date('2026-12-01T10:00:00Z'), lastUsedAt: null };
const pages = (language: Language): Record<string, string> => ({
  connect: connectPage({ language, origin: ORIGIN }),
  keys: keysPage({ language, keys: [key] }),
  apps: appsPage({ language, apps: [{ consentId: 'c1', clientId: 'k1', name: '', scopes: ['openid', 'email', 'custom'], connectedAt: new Date('2026-11-02T10:00:00Z') }] }),
  activity: activityPage({ language, activity: { page: 2, hasNext: true, items: [{ id: 'i1', objective: 'Compare methods', state: 'active', createdAt: new Date('2026-11-03T10:00:00Z') }] } }),
  account: accountPage({ language, email: 'person@example.org' }),
  deactivated: deactivatedPage({ language }),
});

describe('M21.4.1 /app pages markup', () => {
  it.each(['en', 'pt-BR'] as const)('has no inline script or handler and exactly one external script (%s)', language => {
    for (const [name, html] of Object.entries(pages(language))) {
      expect(html.match(/<script\b[^>]*>/g), name).toEqual(['<script src="/portal-assets/app.js" defer>']);
      expect(html, name).not.toMatch(/\son[a-z]+=/i);
      expect(html, name).not.toContain('javascript:');
      expect(html, name).toContain(`<html lang="${language}">`);
      expect(html, name).toContain('<meta name="robots" content="noindex">');
    }
  });

  it('derives the MCP address from the configured origin in every command and configuration', () => {
    const html = connectPage({ language: 'en', origin: ORIGIN });
    expect(html).toContain(`<pre id="address"><code>${URL_MCP}</code></pre>`);
    expect(html).toContain(`claude mcp add --transport http askhuman ${URL_MCP}`);
    expect(html).toContain(`codex mcp add askhuman --url ${URL_MCP}`);
    expect(html).toContain(`url = &quot;${URL_MCP}&quot;`);
    expect(html).toContain('codex mcp login askhuman');
    expect(html).toContain('bearer_token_env_var');
    expect(html).toContain('Bearer ah_…');
    // A different origin changes every occurrence: no address is hard-coded.
    const other = connectPage({ language: 'en', origin: 'https://other.example' });
    expect(other).not.toContain('www.example.org');
    expect(other.split('https://other.example/mcp').length - 1).toBe(html.split(URL_MCP).length - 1);
  });

  it('states the client instructions as the PRD facts, in English and Portuguese', () => {
    const en = connectPage({ language: 'en', origin: ORIGIN });
    for (const fragment of ['Claude (claude.ai and Desktop)', 'Open Plugins in the sidebar', 'open Customize, then Connectors', 'Choose Add custom connector',
      'Organization settings', 'The Free plan allows one custom connector.', 'ChatGPT', 'At chatgpt.com, open plugins', 'Add custom MCP server',
      'Server URL', 'does not accept a static API key', 'Claude Code', '/mcp', 'Codex', 'Other clients']) expect(en).toContain(fragment);
    const pt = connectPage({ language: 'pt-BR', origin: ORIGIN });
    for (const fragment of ['Conecte seu agente', 'Abra Plugins na barra lateral', 'abra Customize e depois Connectors', 'O plano Free permite um conector personalizado.', 'O ChatGPT não aceita chave de API estática.', 'Copiar', 'Outros clientes'])
      expect(pt).toContain(fragment);
    expect(pt).not.toContain('Connect your agent');
  });

  it('gives every copy button an accessible name and a source block', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      const html = connectPage({ language, origin: ORIGIN });
      const buttons = [...html.matchAll(/<button class="button secondary copy" type="button" data-copy="([^"]+)" aria-label="([^"]+)">/g)];
      expect(buttons.length).toBeGreaterThanOrEqual(7);
      for (const [, target, label] of buttons) {
        expect(html).toContain(`<pre id="${target}">`);
        expect(label).toMatch(language === 'en' ? /^Copy / : /^Copiar /);
      }
    }
  });

  it('escapes every value it echoes and never prints a key secret', () => {
    const html = keysPage({ language: 'en', keys: [key] });
    expect(html).not.toContain('<b>Laptop');
    expect(html).toContain('&lt;b&gt;Laptop&lt;/b&gt;');
    expect(html).toContain('ah_abc123…');
    expect(html).toContain('Never used');
    expect(html).toContain('1 of 5 keys in use');
    expect(html).toContain('<section id="new-key" class="secret" tabindex="-1" aria-labelledby="new-key-title" hidden>');
    const account = accountPage({ language: 'en', email: '"><img src=x>' });
    expect(account).not.toContain('<img src=x>');
  });

  it('disables key creation at the limit and labels unnamed keys and applications', () => {
    const full = keysPage({ language: 'pt-BR', keys: Array.from({ length: MAX_ACTIVE_KEYS }, (_, index) => ({ ...key, id: `${index}`, label: null, prefix: null })) });
    expect(full).toContain('5 de 5 chaves em uso');
    expect(full.match(/ disabled>/g)?.length).toBe(2);
    expect(full).toContain('Chave sem nome');
    expect(pages('en').apps).toContain('Unnamed application');
    expect(pages('en').apps).toContain('Confirm who you are, See your email address, custom');
  });

  it('paginates the activity list with explicit page links', () => {
    const html = pages('en').activity;
    expect(html).toContain('rel="prev" href="/app/activity?page=1"');
    expect(html).toContain('rel="next" href="/app/activity?page=3"');
    expect(html).toContain('Page 2');
    expect(html).toContain('Active');
    expect(pages('pt-BR').activity).toContain('Ativa');
  });
});

describe('M21.4 validation helpers', () => {
  it('accepts a label of 1 to 60 characters after trimming and refuses everything else', () => {
    expect(keyLabel('  Laptop  ')).toBe('Laptop');
    expect(keyLabel('a'.repeat(60))).toHaveLength(60);
    for (const bad of ['', '   ', 'a'.repeat(61), 'tab\there', 'line\nbreak', undefined, null, 5, {}])
      expect(() => keyLabel(bad)).toThrow(expect.objectContaining({ code: 'API_KEY_LABEL_INVALID' }) as Error);
  });
  it('summarises an objective on a character boundary', () => {
    expect(summarize('  Compare\n\n methods  ')).toBe('Compare methods');
    const long = summarize(`${'a'.repeat(138)}😀😀😀`);
    expect([...long]).toHaveLength(140);
    expect(long.endsWith('…')).toBe(true);
    expect(long).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
  it('compares the typed e-mail ignoring case and spaces only', () => {
    expect(confirmsEmail(' Person@Example.org ', 'person@example.org')).toBe(true);
    for (const typed of ['', 'person@example.com', 'person@example.org.', undefined, 5]) expect(confirmsEmail(typed, 'person@example.org')).toBe(false);
  });
});

describe('M21.4 grants of the portal role', () => {
  it('reads no digest, writes only the key columns it fills and revokes by updating revoked_at', () => {
    const credentials = ROLE_GRANTS[PORTAL_ROLE].public_credentials!;
    expect(credentials.select).toEqual(['id', 'owner_id', 'label', 'token_prefix', 'created_at', 'expires_at', 'revoked_at', 'last_used_at']);
    expect(credentials.insert).toEqual(['owner_id', 'token_digest', 'expires_at', 'label', 'token_prefix']);
    expect(credentials.update).toEqual(['revoked_at']);
    expect(credentials.delete).toBeUndefined();
  });
});

describe('D-E21-9, D-E21-10 and D-E21-11 settings', () => {
  it('fixes the decided values', () => {
    expect(OAUTH_RATE_LIMIT).toEqual({ register: { window: 60, max: 30 }, token: { window: 60, max: 120 } });
    expect(OAUTH_GRANT_TYPES).toEqual(['authorization_code', 'refresh_token']);
    expect([...DISABLED_OAUTH_PATHS]).toEqual(expect.arrayContaining(['/oauth2/create-client', '/oauth2/update-client', '/oauth2/delete-client',
      '/oauth2/client/rotate-secret', '/oauth2/get-clients', '/oauth2/delete-consent', '/oauth2/update-consent']));
    expect([...DISABLED_OAUTH_PATHS]).not.toContain('/oauth2/get-consents');
    expect(ACCESS_TOKEN_LIFETIME_SECONDS).toBe(900);
  });
});
