import { describe, expect, it, vi } from 'vitest';
import Fastify from 'fastify';
import { loadPortalConfig } from '../src/accounts/config.js';
import { safeNextPath } from '../src/accounts/redirect.js';
import { EmailDeliveryError, ResendMailer, signInEmail } from '../src/accounts/mailer.js';
import { signInPage } from '../src/accounts/pages.js';
import { sendFetchResponse, toFetchRequest } from '../src/accounts/routes.js';
import { ACCOUNT_OPERATOR_ROLE, ADMIN_WEB_ROLE, PORTAL_ROLE, ROLE_GRANTS } from '../src/db/portal-roles.js';
import { setAccountRole } from '../src/accounts/admin-role.js';

const validEnvironment = {
  PORTAL_ORIGIN: 'https://www.example.org', BETTER_AUTH_SECRET: 'test-only-secret-with-at-least-32-characters-0',
  PORTAL_DATABASE_URL: 'postgresql://askhuman_portal:placeholder@db.example.org/askhuman_interaction_dev',
  GOOGLE_CLIENT_ID: 'google-id', GOOGLE_CLIENT_SECRET: 'google-secret', RESEND_API_KEY: 're_placeholder',
  PORTAL_EMAIL_FROM: 'AskHuman <login@example.org>', PORTAL_SUPPORT_EMAIL: 'support@example.org', PORTAL_WHATSAPP_NUMBER: '+5511999990000',
};

describe('portal configuration (no missing or invalid value degrades silently)', () => {
  it('loads a complete environment', () => {
    expect(loadPortalConfig(validEnvironment)).toMatchObject({ origin: 'https://www.example.org', whatsappNumber: '+5511999990000',
      email: { resendApiKey: 're_placeholder', from: 'AskHuman <login@example.org>' }, google: { clientId: 'google-id', clientSecret: 'google-secret' } });
  });
  it.each(Object.keys(validEnvironment))('stops startup when %s is missing', key => {
    const environment: Record<string, string | undefined> = { ...validEnvironment, [key]: undefined };
    expect(() => loadPortalConfig(environment)).toThrow(`${key} is required`);
    expect(() => loadPortalConfig({ ...environment, [key]: '   ' })).toThrow(`${key} is required`);
  });
  it.each([
    ['a short secret', { BETTER_AUTH_SECRET: 'short' }, 'at least 32'],
    ['an origin with a path', { PORTAL_ORIGIN: 'https://www.example.org/app' }, 'PORTAL_ORIGIN'],
    ['an origin with a trailing slash', { PORTAL_ORIGIN: 'https://www.example.org/' }, 'PORTAL_ORIGIN'],
    ['plain HTTP outside loopback', { PORTAL_ORIGIN: 'http://www.example.org' }, 'PORTAL_ORIGIN'],
    ['a sender that is not an address', { PORTAL_EMAIL_FROM: 'not an address' }, 'PORTAL_EMAIL_FROM'],
    ['an invalid support address', { PORTAL_SUPPORT_EMAIL: 'support' }, 'PORTAL_SUPPORT_EMAIL'],
    ['a WhatsApp number that is not E.164', { PORTAL_WHATSAPP_NUMBER: '11999990000' }, 'E.164'],
    ['a database URL that is not PostgreSQL', { PORTAL_DATABASE_URL: 'https://db.example.org' }, 'PORTAL_DATABASE_URL'],
  ])('refuses %s', (_name, override, message) => {
    expect(() => loadPortalConfig({ ...validEnvironment, ...override })).toThrow(message);
  });
  it('accepts HTTP only on loopback for local development', () => {
    expect(loadPortalConfig({ ...validEnvironment, PORTAL_ORIGIN: 'http://127.0.0.1:3101' }).origin).toBe('http://127.0.0.1:3101');
  });
});

describe('site-relative redirect targets', () => {
  it.each([
    ['/app', '/app'], ['/app/keys?tab=2', '/app/keys?tab=2'], ['/consent?client_id=x&state=y', '/consent?client_id=x&state=y'],
    ['https://evil.example/', '/app'], ['http://evil.example', '/app'], ['//evil.example', '/app'], ['///evil.example', '/app'],
    ['/\\evil.example', '/app'], ['\\\\evil.example', '/app'], ['/%0d%0aSet-Cookie:x=y', '/%0d%0aSet-Cookie:x=y'], ['/app\nSet-Cookie: x=y', '/app'],
    ['javascript:alert(1)', '/app'], ['app', '/app'], ['', '/app'], [undefined, '/app'], [['/app'], '/app'], ['/' + 'a'.repeat(600), '/' + 'a'.repeat(600)], ['/' + 'a'.repeat(2048), '/app'],
  ])('maps %j to %j', (value, expected) => {
    expect(safeNextPath(value)).toBe(expected);
  });
});

describe('Resend delivery', () => {
  const email = { to: 'person@example.org', subject: 'Subject', text: 'Body', html: '<p>Body</p>' };
  it('posts the message with the API key and resolves on success', async () => {
    const fetchFake = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{"id":"1"}', { status: 200 })));
    await new ResendMailer('re_key', 'AskHuman <login@example.org>', fetchFake).send(email);
    const [target, init] = fetchFake.mock.calls[0]!;
    expect(target).toBe('https://api.resend.com/emails');
    expect(init).toMatchObject({ method: 'POST', headers: { authorization: 'Bearer re_key' } });
    expect(JSON.parse(init!.body as string)).toEqual({ from: 'AskHuman <login@example.org>', to: ['person@example.org'], subject: 'Subject', text: 'Body', html: '<p>Body</p>' });
  });
  it('turns a provider error status into an explicit typed failure', async () => {
    const mailer = new ResendMailer('re_key', 'login@example.org', () => Promise.resolve(new Response('{}', { status: 500 })));
    await expect(mailer.send(email)).rejects.toMatchObject({ message: 'EMAIL_DELIVERY_FAILED', status: 500 });
    await expect(mailer.send(email)).rejects.toBeInstanceOf(EmailDeliveryError);
  });
  it('turns a network failure into the same typed failure without the cause or the address', async () => {
    const mailer = new ResendMailer('re_key', 'login@example.org', () => Promise.reject(new TypeError('connect ECONNREFUSED person@example.org')));
    let failure: EmailDeliveryError | undefined;
    try { await mailer.send(email); } catch (error) { failure = error as EmailDeliveryError; }
    if (!failure) throw new Error('The mailer was expected to fail');
    expect(failure).toBeInstanceOf(EmailDeliveryError);
    expect(failure.status).toBeNull();
    expect(failure.message).not.toContain('person@example.org');
    expect(failure.cause).toBeUndefined();
  });
  it('writes the sign-in e-mail in the requested language and escapes the link in HTML', () => {
    const link = 'https://www.example.org/api/auth/magic-link/verify?token=abc&callbackURL=%2Fapp';
    const english = signInEmail(link, 'en');
    expect(english.subject).toBe('Your AskHuman sign-in link');
    expect(english.text).toContain('expires in 10 minutes and works once');
    expect(english.text).toContain(link);
    expect(english.html).toContain('token=abc&amp;callbackURL=%2Fapp');
    const portuguese = signInEmail(link, 'pt-BR');
    expect(portuguese.subject).toBe('Seu link de acesso ao AskHuman');
    expect(portuguese.text).toContain('expira em 10 minutos e funciona uma única vez');
  });
});

describe('sign-in page markup', () => {
  it('has no inline script, one external script and escapes everything it echoes', () => {
    const html = signInPage({ language: 'en', supportEmail: 'support@askhuman.test', next: '/app?a="b"&c=<d>', error: '<img src=x onerror=alert(1)>', signedInAs: '<b>mallory</b>@example.org' });
    expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/sign-in.js" defer>']);
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>mallory');
    expect(html).toContain('&lt;b&gt;mallory&lt;/b&gt;@example.org');
    expect(html).toContain('data-next="/app?a=&quot;b&quot;&amp;c=&lt;d&gt;"');
  });
  it('offers the Google button, the e-mail form, the sent state and consent links in both languages', () => {
    for (const [language, expected] of [['en', ['Continue with Google', 'Email me a sign-in link', 'Check your email', 'Terms of Use', 'Privacy Notice']],
      ['pt-BR', ['Continuar com o Google', 'Enviar link de acesso por e-mail', 'Verifique seu e-mail', 'Termos de Uso', 'Aviso de Privacidade']]] as const) {
      const html = signInPage({ language, supportEmail: 'support@askhuman.test', next: '/app' });
      for (const text of expected) expect(html).toContain(text);
      expect(html).toContain('id="email-form"');
      expect(html).toContain('id="sent"');
      expect(html).toContain(`lang="${language}"`);
    }
  });
});

describe('Fastify and Fetch bridge', () => {
  it('keeps every Set-Cookie header separate, with status, headers and body', async () => {
    const app = Fastify();
    app.get('/bridge', async (_request, reply) => sendFetchResponse(reply, new Response('{"ok":true}', { status: 201,
      headers: [['set-cookie', 'a=1; Path=/; HttpOnly'], ['set-cookie', 'b=2; Path=/; Secure'], ['content-type', 'application/json'], ['x-custom', 'yes']] })));
    try {
      const response = await app.inject({ method: 'GET', url: '/bridge' });
      expect(response.statusCode).toBe(201);
      expect(response.headers['set-cookie']).toEqual(['a=1; Path=/; HttpOnly', 'b=2; Path=/; Secure']);
      expect(response.headers['x-custom']).toBe('yes');
      expect(response.json()).toEqual({ ok: true });
    } finally { await app.close(); }
  });
  it('preserves redirects and empty bodies', async () => {
    const app = Fastify();
    app.get('/redirect', async (_request, reply) => sendFetchResponse(reply, new Response(null, { status: 302, headers: { location: 'https://www.example.org/app' } })));
    try {
      const response = await app.inject({ method: 'GET', url: '/redirect' });
      expect(response.statusCode).toBe(302);
      expect(response.headers.location).toBe('https://www.example.org/app');
      expect(response.body).toBe('');
    } finally { await app.close(); }
  });
  it('builds the Fetch request from the configured origin, never from the Host header', async () => {
    const app = Fastify();
    app.removeAllContentTypeParsers();
    app.addContentTypeParser('*', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
    let captured: Request | undefined;
    app.post('/api/auth/echo', async (request, reply) => { captured = toFetchRequest(request, 'https://www.example.org'); return reply.send(); });
    try {
      await app.inject({ method: 'POST', url: '/api/auth/echo?x=1', payload: '{"email":"a@example.org"}',
        headers: { host: 'evil.example', 'content-type': 'application/json', cookie: 'askhuman.session_token=abc', origin: 'https://www.example.org' } });
      expect(captured!.url).toBe('https://www.example.org/api/auth/echo?x=1');
      expect(captured!.method).toBe('POST');
      expect(captured!.headers.get('cookie')).toBe('askhuman.session_token=abc');
      expect(captured!.headers.get('host')).toBeNull();
      expect(await captured!.json()).toEqual({ email: 'a@example.org' });
    } finally { await app.close(); }
  });
});

describe('database role definitions', () => {
  it('never lets a web role write user.role, only the operator role', () => {
    for (const role of [PORTAL_ROLE, ADMIN_WEB_ROLE] as const) {
      const user = ROLE_GRANTS[role].user;
      for (const scope of [user?.insert, user?.update]) expect(scope === '*' || scope?.includes('role') === true).toBe(false);
    }
    expect(ROLE_GRANTS[ACCOUNT_OPERATOR_ROLE].user).toEqual({ select: ['id', 'email', 'role'], update: ['role', 'updatedAt'] });
    expect(Object.keys(ROLE_GRANTS[ACCOUNT_OPERATOR_ROLE])).toEqual(['user']);
  });
  it('limits the owner write to the columns the portal fills and the credential access to what the keys page needs', () => {
    expect(ROLE_GRANTS[PORTAL_ROLE].public_owners).toEqual({ select: '*', insert: ['domain_token', 'user_id'], update: ['disabled_at'] });
    const credentials = ROLE_GRANTS[PORTAL_ROLE].public_credentials;
    // The digest is written once and never read back; revocation is the only change to a key.
    expect(credentials?.select).not.toContain('token_digest');
    expect(credentials?.insert).toContain('token_digest');
    expect(credentials?.update).toEqual(['revoked_at']);
    expect(credentials?.delete).toBeUndefined();
    expect(ROLE_GRANTS[PORTAL_ROLE].investigations).toEqual({ select: ['id', 'owner_hash', 'objective', 'state', 'created_at'] });
    expect(ROLE_GRANTS[PORTAL_ROLE].oauthConsent?.delete).toBe(true);
  });
  it('validates the operator input before touching the database', async () => {
    const query = vi.fn();
    await expect(setAccountRole({ query } as never, 'not-an-email', 'admin')).rejects.toThrow('ADMIN_ROLE_ARGUMENTS_INVALID');
    expect(query).not.toHaveBeenCalled();
    query.mockResolvedValue({ rowCount: 0 });
    await expect(setAccountRole({ query } as never, ' Ana@Example.org ', 'admin')).rejects.toThrow('ACCOUNT_NOT_FOUND');
    expect(query.mock.calls[0]![1]).toEqual(['ana@example.org', 'admin']);
  });
});
