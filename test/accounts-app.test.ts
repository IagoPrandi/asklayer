import { describe, expect, it } from 'vitest';
import { accountPage, activityPage, appsPage, connectPage, deactivatedPage, keysPage } from '../src/accounts/app-pages.js';
import { summarize } from '../src/accounts/activity.js';
import { confirmsEmail } from '../src/accounts/deactivation.js';
import { MAX_ACTIVE_KEYS, keyLabel } from '../src/accounts/keys.js';
import { ACCESS_TOKEN_LIFETIME_SECONDS, DISABLED_OAUTH_PATHS, OAUTH_GRANT_TYPES, OAUTH_RATE_LIMIT } from '../src/accounts/auth.js';
import { PORTAL_ROLE, ROLE_GRANTS } from '../src/db/portal-roles.js';
import type { Language } from '../src/expert-landing/i18n.js';

const ORIGIN = 'https://www.example.org';
const SUPPORT = 'support@askhuman.test';
const URL_MCP = `${ORIGIN}/mcp`;
const key = { id: '11111111-1111-4111-8111-111111111111', label: '<b>Laptop</b>', prefix: 'ah_abc123', createdAt: new Date('2026-11-01T10:00:00Z'),
  expiresAt: new Date('2026-12-01T10:00:00Z'), lastUsedAt: null };
const pages = (language: Language): Record<string, string> => ({
  connect: connectPage({ language, supportEmail: SUPPORT, origin: ORIGIN }),
  keys: keysPage({ language, supportEmail: SUPPORT, keys: [key] }),
  apps: appsPage({ language, supportEmail: SUPPORT, apps: [{ consentId: 'c1', clientId: 'k1', name: '', scopes: ['openid', 'email', 'custom'], connectedAt: new Date('2026-11-02T10:00:00Z') }] }),
  activity: activityPage({ language, supportEmail: SUPPORT, activity: { page: 2, hasNext: true, items: [{ id: 'i1', objective: 'Compare methods', state: 'active', createdAt: new Date('2026-11-03T10:00:00Z') }] } }),
  account: accountPage({ language, supportEmail: SUPPORT, email: 'person@example.org' }),
  deactivated: deactivatedPage({ language, supportEmail: SUPPORT }),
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

  it.each([
    ['claude', 'Connect to Claude', URL_MCP],
    ['chatgpt', 'Connect to ChatGPT', URL_MCP],
    ['claude-code', 'Connect to Claude Code', `claude mcp add --transport http askhuman ${URL_MCP}`],
    ['codex', 'Connect to Codex', `codex mcp add askhuman --url ${URL_MCP}`],
    ['other', 'Connect another client', URL_MCP],
  ])('shows only the selected %s OAuth guide with a copyable address or command', (client, title, value) => {
    const html = connectPage({ language: 'en', supportEmail: SUPPORT, origin: ORIGIN, client });
    expect(html).toContain(`id="connect-guide-title">${title}</h2>`);
    expect(html).toContain(`<code>${value}</code>`);
    expect(html).toContain(`href="/app?client=${client}&amp;lang=en" aria-current="page"`);
    // The language picker returns to the same guide: its form keeps the selected client.
    expect(html).toContain(`<form class="language-picker" method="get" action="/app"><input type="hidden" name="client" value="${client}">`);
    expect(html).not.toMatch(/API keys|\/app\/keys|Bearer ah_|bearer_token_env_var/);
    expect(html.match(/class="connect-steps"/g)).toHaveLength(1);
  });

  it('uses the configured origin and preserves the default guide for an unknown client', () => {
    const origin = 'https://other.example';
    const html = connectPage({ language: 'en', supportEmail: SUPPORT, origin, client: '<img src=x>' });
    expect(html).toBe(connectPage({ language: 'en', supportEmail: SUPPORT, origin }));
    expect(html).toContain(`<pre id="address"><code>${origin}/mcp</code></pre>`);
    const install = new URL(html.match(/class="button connect-primary" href="([^"]+)"/)?.[1]?.replaceAll('&amp;', '&') ?? '');
    expect(install.origin).toBe('https://claude.ai');
    expect(install.pathname).toBe('/customize/connectors');
    expect(Object.fromEntries(install.searchParams)).toEqual({
      modal: 'add-custom-connector', connectorName: 'AskHuman', connectorUrl: `${origin}/mcp`,
    });
  });

  it('localizes the guides and gives every copy button an accessible name and source block', () => {
    for (const language of ['en', 'pt-BR'] as const) {
      for (const client of ['claude', 'chatgpt', 'claude-code', 'codex', 'other']) {
        const html = connectPage({ language, supportEmail: SUPPORT, origin: ORIGIN, client });
        const buttons = [...html.matchAll(/<button class="button secondary copy" type="button" data-copy="([^"]+)" aria-label="([^"]+)">/g)];
        expect(buttons).toHaveLength(client === 'codex' || client === 'claude-code' ? 2 : 1);
        for (const [, target, label] of buttons) {
          expect(html).toContain(`<pre id="${target}">`);
          expect(label).toMatch(language === 'en' ? /^Copy / : /^Copiar /);
        }
      }
    }
    const pt = connectPage({ language: 'pt-BR', supportEmail: SUPPORT, origin: ORIGIN, client: 'chatgpt' });
    expect(pt).toContain('Conectar ao ChatGPT');
    expect(pt).toContain('modo de desenvolvedor');
    expect(pt).toContain('Portal do especialista');
    expect(pt).not.toContain('Connect your agent');
    expect(pages('en').account).toContain('href="/app/keys?lang=en">Manage API keys for scripts');
  });

  it('escapes every value it echoes and never prints a key secret', () => {
    const html = keysPage({ language: 'en', supportEmail: SUPPORT, keys: [key] });
    expect(html).not.toContain('<b>Laptop');
    expect(html).toContain('&lt;b&gt;Laptop&lt;/b&gt;');
    expect(html).toContain('ah_abc123…');
    expect(html).toContain('Never used');
    expect(html).toContain('1 of 5 keys in use');
    expect(html).toContain('<section id="new-key" class="secret" tabindex="-1" aria-labelledby="new-key-title" hidden>');
    const account = accountPage({ language: 'en', supportEmail: SUPPORT, email: '"><img src=x>' });
    expect(account).not.toContain('<img src=x>');
  });

  it('disables key creation at the limit and labels unnamed keys and applications', () => {
    const full = keysPage({ language: 'pt-BR', supportEmail: SUPPORT, keys: Array.from({ length: MAX_ACTIVE_KEYS }, (_, index) => ({ ...key, id: `${index}`, label: null, prefix: null })) });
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
