import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import type { Auth } from '../src/accounts/auth.js';
import { accountPage, connectPage, deactivatedPage } from '../src/accounts/app-pages.js';
import { consentPage, noticePage, signInPage } from '../src/accounts/pages.js';
import { adminNoticePage, accessDeniedPage, queuePage } from '../src/admin/pages.js';
import type { DatabasePool } from '../src/db/pool.js';
import type { Language } from '../src/expert-landing/i18n.js';
import { profilePage, settingsPage } from '../src/expert-portal/pages.js';
import { registerExpertRoutes } from '../src/expert-portal/routes.js';
import type { ExpertView } from '../src/expert-portal/service.js';

const SUPPORT = 'support@askhuman.test';
const oauthQuery = 'client_id=app-1&redirect_uri=https%3A%2F%2Fclient.example%2Fcb&scope=openid+email&state=s%26t&exp=1790000000&sig=abc_DEF-123';
const view: ExpertView = { link: { kind: 'none' }, steps: { link: false, profile: false, terms: false, free: false }, eligible: false, stopped: false };

/** Every page the portal can answer, signed in or not, as the frame shared by sign-in, consent, /app, /expert and /admin builds it. */
const pages = (language: Language): Record<string, string> => ({
  'sign-in': signInPage({ language, supportEmail: SUPPORT, next: '/expert' }),
  'sign-in (signed in)': signInPage({ language, supportEmail: SUPPORT, next: '/app', signedInAs: 'ana@example.test' }),
  'sign-in (authorization)': signInPage({ language, supportEmail: SUPPORT, next: '/api/auth/oauth2/authorize?client_id=app-1', oauthQuery }),
  consent: consentPage({ language, supportEmail: SUPPORT, oauthQuery, clientName: 'Agent', redirectHost: 'client.example', scopes: ['openid'], email: 'ana@example.test' }),
  notice: noticePage({ language, supportEmail: SUPPORT, message: 'This application could not be found. Return to it and start the connection again.', path: '/consent' }),
  app: connectPage({ language, supportEmail: SUPPORT, origin: 'https://www.example.org' }),
  account: accountPage({ language, supportEmail: SUPPORT, email: 'ana@example.test' }),
  deactivated: deactivatedPage({ language, supportEmail: SUPPORT }),
  expert: profilePage(view, { language, supportEmail: SUPPORT, whatsappNumber: '+15550000009' }),
  settings: settingsPage(view, { language, supportEmail: SUPPORT, whatsappNumber: '+15550000009' }, 'ana@example.test'),
  'admin denied': accessDeniedPage({ language, supportEmail: SUPPORT }),
  'admin notice': adminNoticePage({ language, supportEmail: SUPPORT, code: 'EXPERT_NOT_FOUND' }),
  'admin queue': queuePage({ language, supportEmail: SUPPORT, queue: { items: [], page: 1, hasNext: false } }),
});

const decode = (value: string) => value.replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
/** The page the picker returns to: its action and the parameters it carries, `lang` excluded (the select adds it). */
function pickerTarget(html: string): { action: string; kept: [string, string][] } {
  const form = html.match(/<form class="language-picker" method="get"(?: action="([^"]*)")?>(.*?)<label/)!;
  const kept = [...form[2]!.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)">/g)].map(([, name, value]): [string, string] => [decode(name!), decode(value!)]);
  return { action: decode(form[1] ?? ''), kept };
}

describe('M24.2 the frame every portal page shares', () => {
  it.each(['en', 'pt-BR'] as const)('has the monogram, the landing language picker, the footer and one script in %s', language => {
    for (const [name, html] of Object.entries(pages(language))) {
      expect(html, name).toContain('<header class="container site-header">');
      expect(html, name).toContain('<img class="brand-monogram" src="/experts/assets/askhuman-monogram.svg" alt="" width="27" height="27"><img src="/experts/assets/askhuman-wordmark.svg" alt="AskHuman" width="182" height="30">');
      expect(html, name).toContain(`<option value="${language}" lang="${language}" aria-label="${language === 'en' ? 'English' : 'Português'}" title="${language === 'en' ? 'English' : 'Português'}" selected>`);
      expect(html.match(/<select\b/g), name).toHaveLength(1);
      expect(html, name).toContain('<noscript><button type="submit">');
      expect(html, name).not.toMatch(/>EN<\/a>|>PT<\/a>|lang="pt-BR">PT<\/a>/);
      expect(html, name).not.toContain('app-nav');
      expect(html, name).toContain('<footer class="container landing-footer">');
      expect(html, name).toContain('src="/experts/assets/askhuman-logo.svg" alt="AskHuman" width="230" height="120"');
      expect(html, name).toContain(`<a href="mailto:${SUPPORT}">${SUPPORT}</a>`);
      for (const link of [`/experts/privacy?lang=${language}`, `/terms?lang=${language}`, `/experts?lang=${language}`]) expect(html, `${name} ${link}`).toContain(`href="${link}"`);
      expect(html, name).not.toContain('#how-it-works');
      expect(html.match(/<script\b[^>]*>/g)?.length, name).toBe(1);
      expect(html, name).not.toMatch(/<script>|\son[a-z]+=|<style|style=/i);
    }
  });

  it('gives the page with no script of its own the picker script alone, and every other page its own script', () => {
    const scripts = Object.fromEntries(Object.entries(pages('en')).map(([name, html]) => [name, html.match(/<script src="([^"]+)" defer>/)?.[1]]));
    expect(scripts).toMatchObject({ notice: '/portal-assets/language.js', 'sign-in': '/portal-assets/sign-in.js', consent: '/portal-assets/consent.js',
      app: '/portal-assets/app.js', expert: '/portal-assets/expert.js', settings: '/portal-assets/expert.js', 'admin queue': '/portal-assets/admin.js' });
  });

  it('shows sign out only where there is a session, after the navigation and the picker', () => {
    const signedIn = ['app', 'account', 'expert', 'settings', 'admin notice', 'admin queue'];
    for (const [name, html] of Object.entries(pages('en'))) {
      const header = html.match(/<header.*?<\/header>/s)![0];
      expect(header.includes('id="sign-out"'), name).toBe(signedIn.includes(name));
      if (signedIn.includes(name)) expect(header.indexOf('class="site-nav"') < header.indexOf('class="language-picker"') && header.indexOf('class="language-picker"') < header.indexOf('id="sign-out"'), name).toBe(true);
    }
  });

  it('makes the picker return to the same page with its own parameters, so a language switch keeps them with or without JavaScript', () => {
    expect(pickerTarget(pages('en')['sign-in']!)).toEqual({ action: '/sign-in', kept: [['next', '/expert']] });
    expect(pickerTarget(signInPage({ language: 'pt-BR', supportEmail: SUPPORT, next: '/expert?a=1&b="2"' }))).toEqual({ action: '/sign-in', kept: [['next', '/expert?a=1&b="2"']] });
    // The signed authorization request survives a language switch whole, and `next` is not invented for it.
    for (const name of ['sign-in (authorization)', 'consent'])
      for (const language of ['en', 'pt-BR'] as const) {
        const target = pickerTarget(pages(language)[name]!);
        expect(target.action, name).toBe(name === 'consent' ? '/consent' : '/sign-in');
        expect(new URLSearchParams(target.kept).toString(), name).toBe(oauthQuery);
        expect(target.kept.map(([key]) => key), name).not.toContain('lang');
        expect(target.kept.map(([key]) => key), name).not.toContain('next');
      }
    expect(pickerTarget(pages('en').expert!)).toEqual({ action: '/expert', kept: [] });
    expect(pickerTarget(pages('en').settings!)).toEqual({ action: '/expert/settings', kept: [] });
    expect(pickerTarget(connectPage({ language: 'en', supportEmail: SUPPORT, origin: 'https://www.example.org', client: 'codex' }))).toEqual({ action: '/app', kept: [['client', 'codex']] });
    expect(pickerTarget(pages('pt-BR').notice!)).toEqual({ action: '/consent', kept: [] });
  });

  it('escapes what the picker carries', () => {
    const html = signInPage({ language: 'en', supportEmail: SUPPORT, next: '/app?x="><script>alert(1)</script>' });
    expect(html).not.toContain('<script>alert(1)');
    expect(pickerTarget(html).kept).toEqual([['next', '/app?x="><script>alert(1)</script>']]);
  });
});

describe('M24.2 routes of the specialist portal without a session', () => {
  const options = { auth: { api: { getSession: () => Promise.resolve(null) } } as unknown as Auth, pool: {} as DatabasePool,
    origin: 'https://www.example.org', whatsappNumber: '+15550000009', supportEmail: SUPPORT };
  const server = async () => { const app = Fastify(); registerExpertRoutes(app, options); await app.ready(); return app; };

  it('redirects /expert/profile to /expert with the language and any other parameter, signed in or not', async () => {
    const app = await server();
    for (const [url, location] of [['/expert/profile', '/expert'], ['/expert/profile?lang=pt-BR', '/expert?lang=pt-BR'], ['/expert/profile?lang=en&x=a%20b', '/expert?lang=en&x=a%20b']] as const) {
      const response = await app.inject({ method: 'GET', url });
      expect(response.statusCode, url).toBe(302);
      expect(response.headers.location, url).toBe(location);
    }
    await app.close();
  });

  it('sends the pages to sign-in and answers 401 to the actions, new ones included', async () => {
    const app = await server();
    for (const path of ['/expert', '/expert/settings']) {
      const response = await app.inject({ method: 'GET', url: path });
      expect(response.statusCode, path).toBe(302);
      expect(response.headers.location, path).toBe(`/sign-in?next=${encodeURIComponent(path)}`);
    }
    for (const path of ['/expert/settings', '/expert/account/deactivate', '/expert/pause', '/expert/resume']) {
      const response = await app.inject({ method: 'POST', url: path, headers: { 'content-type': 'application/json' }, payload: { interactionLanguage: 'pt-BR', email: 'ana@example.test' } });
      expect(response.statusCode, path).toBe(401);
      expect(response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    }
    await app.close();
  });
});
