import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { FastifyInstance, FastifyError } from 'fastify';
import { AppError } from '../domain/errors.js';
import type { DatabasePool } from '../db/pool.js';
import { PRIVACY_PATH, type LandingConfig } from './config.js';
import { landingPage } from './page.js';
import { institutionalPage } from './institutional.js';
import { privacyPage } from './privacy.js';
import { termsPage } from './terms.js';
import { campaignSources, mcpWaitlistSchema, registrationSchema } from './schema.js';
import { LandingService } from './service.js';
import { languageCookies, requestLanguage, supportedLanguage } from './i18n.js';

export function registerLandingRoutes(app: FastifyInstance, pool: DatabasePool, config: LandingConfig, assets?: URL): void {
  const service = new LandingService(pool, config);
  const assetRoot = assets ?? (import.meta.url.includes('/dist/') ? new URL('./assets/', import.meta.url) : new URL('../../dist/expert-landing/assets/', import.meta.url));
  app.register((scoped, _options, done) => {
    scoped.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
        .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
        .header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
        .header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      if (config.origin.startsWith('https:')) reply.header('Strict-Transport-Security', 'max-age=31536000');
      if (request.method === 'GET' && ['/', '/experts', PRIVACY_PATH, '/terms'].includes(request.routeOptions.url ?? '')) {
        const query = request.query as Record<string, unknown>;
        const language = requestLanguage(query, request.headers.cookie, request.headers['accept-language']);
        reply.header('Content-Language', language).header('Vary', 'Accept-Language, Cookie');
        if (typeof query.lang === 'string' && supportedLanguage(query.lang))
          reply.header('Set-Cookie', languageCookies(language, config.origin.startsWith('https:')));
      }
      if (request.method === 'POST') {
        if (request.headers.origin !== config.origin || (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin'))
          return reply.code(403).send({ error: { code: 'ORIGIN_FORBIDDEN', message: 'Submit from the AskHuman landing page.' } });
        if (Object.keys(request.query as object).length)
          return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Query parameters are not accepted.' } });
        const route = request.routeOptions.url;
        const retry = await service.rate(request.ip, route === '/public/expert-pre-registrations' || route === '/public/mcp-waitlist' ? 'submit' : 'event');
        if (retry) {
          // Expert pre-registration metrics must not count institutional MCP waitlist traffic.
          if (route !== '/public/mcp-waitlist') await service.metric('waitlist_submit_error', 'direct', 'rate_limit');
          return reply.header('Retry-After', retry).code(429).send({ error: { code: 'RATE_LIMITED', message: 'Too many attempts. Please wait and try again.' } });
        }
      }
    });
    scoped.setErrorHandler<FastifyError>((error, request, reply) => {
      if (error instanceof AppError) return reply.code(error.statusCode).send({ error: { code: error.code, message: error.message } });
      if (error.statusCode && error.statusCode >= 400 && error.statusCode < 500)
        return reply.code(error.statusCode).send({ error: { code: 'INVALID_REQUEST', message: 'The request payload is invalid.' } });
      request.log.error({ code: 'EXPERT_LANDING_REQUEST_FAILED' }, 'Expert landing request failed');
      return reply.code(503).send({ error: { code: 'SAVE_UNAVAILABLE', message: 'We couldn’t save your pre-registration. Please try again.' } });
    });
    scoped.get('/', async (request, reply) => reply.type('text/html; charset=utf-8').send(institutionalPage(config, requestLanguage(request.query as Record<string, unknown>, request.headers.cookie, request.headers['accept-language']))));
    scoped.get('/experts', async (request, reply) => {
      const param = (request.query as Record<string, unknown>).utm_source;
      const source = campaignSources.find(value => value === param) ?? 'direct';
      await service.metric('landing_view', source);
      return reply.type('text/html; charset=utf-8').send(landingPage(config, requestLanguage(request.query as Record<string, unknown>, request.headers.cookie, request.headers['accept-language'])));
    });
    scoped.get('/terms', async (request, reply) => reply.type('text/html; charset=utf-8').send(termsPage(config, requestLanguage(request.query as Record<string, unknown>, request.headers.cookie, request.headers['accept-language']))));
    scoped.get(PRIVACY_PATH, async (request, reply) => reply.type('text/html; charset=utf-8').send(privacyPage(config, requestLanguage(request.query as Record<string, unknown>, request.headers.cookie, request.headers['accept-language']))));
    for (const [file, type] of [['landing.js', 'application/javascript'], ['language.js', 'application/javascript'], ['institutional.js', 'application/javascript'], ['mcp-waitlist.js', 'application/javascript'],['landing.css', 'text/css'], ['institutional.css', 'text/css'], ['askhuman-monogram.svg', 'image/svg+xml'], ['askhuman-wordmark.svg', 'image/svg+xml'], ['askhuman-logo.svg', 'image/svg+xml']] as const) {
      scoped.get(`/experts/assets/${file}`, async (_request, reply) => reply.type(`${type}; charset=utf-8`).send(await readFile(new URL(file, assetRoot))));
    }
    for (const file of ['athens-hero-backdrop-640.webp', 'athens-hero-backdrop-1280.webp', 'athens-hero-backdrop-2560.webp', 'athens-band-trimmed-640.webp', 'athens-band-trimmed-1280.webp', 'athens-band-trimmed-2560.webp', 'athens-band-trimmed-3840.webp', 'jerome-study-room-800.webp', 'jerome-study-room-1600.webp', 'jerome-study-corrected-400.webp', 'jerome-study-corrected-800.webp', 'jerome-study-corrected-1200.webp', ]) {
      scoped.get(`/experts/assets/${file}`, async (_request, reply) => reply.type(file.endsWith('.webp') ? 'image/webp' : 'image/avif').send(await readFile(new URL(file, assetRoot))));
    }
    scoped.post('/public/expert-landing-events', { bodyLimit: 512 }, async (request, reply) => {
      const parsed = z.strictObject({ event: z.enum(['waitlist_cta_click', 'waitlist_form_start']), source: z.enum(campaignSources) }).safeParse(request.body);
      if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
      await service.metric(parsed.data.event, parsed.data.source);
      return reply.code(204).send();
    });
    scoped.post('/public/expert-pre-registrations', { bodyLimit: 4096 }, async (request, reply) => {
      const parsed = registrationSchema.safeParse(request.body);
      const source = parsed.success ? parsed.data.source : 'direct';
      await service.metric('waitlist_submit_attempt', source);
      const key = z.uuid().safeParse(request.headers['idempotency-key']);
      if (!parsed.success || !key.success) {
        await service.metric('waitlist_submit_error', source, 'validation');
        const fields: Record<string, string> = {};
        if (!parsed.success) for (const issue of parsed.error.issues) fields[String(issue.path[0])] ??= issue.message;
        return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'The request payload is invalid.', fields } });
      }
      try { await service.save(key.data, parsed.data); }
      catch (error) {
        await service.metric('waitlist_submit_error', source, error instanceof AppError ? 'validation' : 'persistence');
        throw error;
      }
      return reply.send({ saved: true });
    });
    scoped.post('/public/mcp-waitlist', { bodyLimit: 1024 }, async (request, reply) => {
      const parsed = mcpWaitlistSchema.safeParse(request.body);
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const issue of parsed.error.issues) fields[String(issue.path[0])] ??= issue.message;
        return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'The request payload is invalid.', fields } });
      }
      await service.joinMcpWaitlist(parsed.data);
      return reply.send({ saved: true });
    });
    done();
  });
}
