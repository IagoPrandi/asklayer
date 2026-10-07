import type { FastifyInstance } from 'fastify';
import type { IdentityWindowService } from './service.js';
import { readFile } from 'node:fs/promises';
import { checkoutPage } from './checkout-page.js';

export function registerIdentityWindowRoutes(app: FastifyInstance, service?: IdentityWindowService): void {
  const rate = new Map<string, { count: number; resetAt: number }>();
  app.register((scoped, _options, done) => {
    // Fastify's default AJV silently removes additional properties. Reject them
    // here: callers never get to provide payment terms or signatures.
    scoped.addHook('preValidation', (request, reply, next) => {
      if (Object.keys(request.query ?? {}).some(key => request.method !== 'GET' || key !== 'icon' ||
          !request.routeOptions.url?.startsWith('/identity-windows/pay/'))) {
        void reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'The request payload is invalid' } });
        return;
      }
      if (request.method === 'POST' && request.body && typeof request.body === 'object' &&
          Object.keys(request.body).some(key => key !== 'account')) {
        void reply.code(400).send({ error: { code: 'VALIDATION_ERROR', message: 'The request payload is invalid' } });
        return;
      }
      next();
    });
    scoped.addHook('onRequest', async (request, reply) => {
      reply.header('Access-Control-Allow-Origin', '*');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      reply.header('Access-Control-Allow-Headers', 'Content-Type');
      reply.header('Cache-Control', 'no-store');
      const now = Date.now();
      let item = rate.get(request.ip);
      if (!item || now >= item.resetAt) {
        if (rate.size >= 10000) rate.delete(rate.keys().next().value!);
        item = { count: 0, resetAt: now + 60000 }; rate.set(request.ip, item);
      }
      if (++item.count > 120) return reply.code(429).send({ error: { code: 'IDENTITY_PAYMENT_RATE_LIMITED', message: 'Too many payment requests; retry shortly' } });
      if (!service) return reply.code(503).send({ error: { code: 'IDENTITY_PAYMENTS_UNAVAILABLE', message: 'Identity window payments are unavailable' } });
    });
    const params = { type: 'object', required: ['requestId'], additionalProperties: false,
      properties: { requestId: { type: 'string', maxLength: 100 } } };
    scoped.get('/identity-windows/checkout.js', async (_request, reply) => {
      reply.header('X-Content-Type-Options', 'nosniff');
      return reply.type('application/javascript').send(await readFile(new URL('../../dist/identity-windows/checkout.js', import.meta.url), 'utf8'));
    });
    scoped.get<{ Params: { requestId: string } }>('/identity-windows/checkout/:requestId', { schema: { params } }, async (request, reply) => {
      await service!.checkout(request.params.requestId);
      reply.header('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' https://api.devnet.solana.com; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
      reply.header('Referrer-Policy', 'no-referrer');
      reply.header('X-Content-Type-Options', 'nosniff');
      reply.header('X-Frame-Options', 'DENY');
      return reply.type('text/html; charset=utf-8').send(checkoutPage(request.params.requestId));
    });
    scoped.get<{ Params: { requestId: string } }>('/identity-windows/checkout/:requestId/status', { schema: { params } },
      request => service!.checkout(request.params.requestId));
    scoped.options('/identity-windows/pay/:requestId', async (_request, reply) => reply.code(204).send());
    scoped.get<{ Params: { requestId: string }; Querystring: { icon?: string } }>('/identity-windows/pay/:requestId', {
      schema: { params, querystring: { type: 'object', additionalProperties: false, properties: { icon: { type: 'string', const: '1' } } } },
    }, async (request, reply) => {
      if (!request.query.icon && request.headers.accept?.startsWith('text/html')) {
        await service!.checkout(request.params.requestId);
        return reply.header('Vary', 'Accept').redirect(`/identity-windows/checkout/${request.params.requestId}`);
      }
      reply.header('Vary', 'Accept');
      const metadata = await service!.metadata(request.params.requestId);
      if (request.query.icon === '1') return reply.type('image/svg+xml').send(
        '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#142a35"/><path d="M16 17h32v23H33l-9 9v-9h-8z" fill="#89e8c0"/><path d="M24 25h16M24 32h11" stroke="#142a35" stroke-width="3"/></svg>',
      );
      return metadata;
    });
    scoped.post<{ Params: { requestId: string }; Body: { account: string } }>('/identity-windows/pay/:requestId', {
      bodyLimit: 512, schema: { params, body: { type: 'object', additionalProperties: false, required: ['account'],
        properties: { account: { type: 'string', minLength: 32, maxLength: 44 } } } },
    }, request => service!.transaction(request.params.requestId, request.body.account));
    done();
  });
}
