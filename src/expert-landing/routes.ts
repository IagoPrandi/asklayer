import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import type { FastifyInstance, FastifyError } from 'fastify';
import { AppError } from '../domain/errors.js';
import type { DatabasePool } from '../db/pool.js';
import { PRIVACY_PATH, type LandingConfig } from './config.js';
import { landingPage } from './page.js';
import { privacyPage } from './privacy.js';
import { campaignSources, registrationSchema } from './schema.js';
import { LandingService } from './service.js';

export function registerLandingRoutes(app: FastifyInstance, pool: DatabasePool, config: LandingConfig, assets?: URL): void {
  const service = new LandingService(pool, config);
  const page = landingPage(config);
  const assetRoot = assets ?? (import.meta.url.includes('/dist/') ? new URL('./assets/', import.meta.url) : new URL('../../dist/expert-landing/assets/', import.meta.url));
  app.register((scoped, _options, done) => {
    scoped.addHook('onRequest', async (request, reply) => {
      reply.header('Cache-Control', 'no-store').header('X-Content-Type-Options', 'nosniff')
        .header('Referrer-Policy', 'no-referrer').header('X-Frame-Options', 'DENY')
        .header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'")
        .header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
      if (config.origin.startsWith('https:')) reply.header('Strict-Transport-Security', 'max-age=31536000');
      if (request.method === 'POST') {
        if (request.headers.origin !== config.origin || (request.headers['sec-fetch-site'] && request.headers['sec-fetch-site'] !== 'same-origin'))
          return reply.code(403).send({ error: { code: 'ORIGIN_FORBIDDEN', message: 'Submit from the AskHuman landing page.' } });
        if (Object.keys(request.query as object).length)
          return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'Query parameters are not accepted.' } });
        const retry = await service.rate(request.ip, request.routeOptions.url === '/public/expert-pre-registrations' ? 'submit' : 'event');
        if (retry) {
          await service.metric('waitlist_submit_error', 'direct', 'rate_limit');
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
    scoped.get('/experts', async (request, reply) => {
      const param = (request.query as Record<string, unknown>).utm_source;
      const source = campaignSources.find(value => value === param) ?? 'direct';
      await service.metric('landing_view', source);
      return reply.type('text/html; charset=utf-8').send(page);
    });
    scoped.get(PRIVACY_PATH, async (_request, reply) => reply.type('text/html; charset=utf-8').send(privacyPage(config)));
    for (const [file, type] of [['landing.js', 'application/javascript'], ['landing.css', 'text/css'], ['askhuman-wordmark.svg', 'image/svg+xml'], ['askhuman-logo.svg', 'image/svg+xml']] as const) {
      scoped.get(`/experts/assets/${file}`, async (_request, reply) => reply.type(`${type}; charset=utf-8`).send(await readFile(new URL(file, assetRoot))));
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
    done();
  });
}
