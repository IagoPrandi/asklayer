import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyError } from 'fastify';
import { secretsMatch } from '../telegram/webhook.js';
import type { WhatsAppWebhookConfig } from './config.js';
import { parseWhatsAppEvents } from './events.js';
import type { WhatsAppInbox } from './inbox.js';
export function registerWhatsAppWebhook(app: FastifyInstance, config: WhatsAppWebhookConfig, inbox: WhatsAppInbox): void {
    void app.register((scoped, _options, done) => {
        scoped.setErrorHandler((error: FastifyError, _request, reply) => {
            if (error.code === 'FST_ERR_CTP_BODY_TOO_LARGE')
                return reply.code(413).send({ error: { code: 'WHATSAPP_BODY_TOO_LARGE' } });
            if (error.code === 'FST_ERR_CTP_INVALID_MEDIA_TYPE')
                return reply.code(415).send({ error: { code: 'WHATSAPP_CONTENT_TYPE_INVALID' } });
            throw error;
        });
        // Encapsulated parser: Telegram/API JSON parsing is unaffected. Verify exact bytes before JSON.parse.
        scoped.removeContentTypeParser('application/json');
        scoped.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 256 * 1024 }, (_request, body, done) => done(null, body));
        scoped.get<{
            Querystring: Record<string, string>;
        }>('/whatsapp/webhook', { logLevel: 'silent' }, async (request, reply) => {
            const query = request.query;
            if (query['hub.mode'] !== 'subscribe' || typeof query['hub.verify_token'] !== 'string' ||
                !secretsMatch(query['hub.verify_token'], config.verifyToken) || !/^\d{1,128}$/.test(query['hub.challenge'] ?? ''))
                return reply.code(403).send({ error: { code: 'WHATSAPP_VERIFICATION_FAILED' } });
            return reply.type('text/plain').send(query['hub.challenge']);
        });
        scoped.post<{
            Body: Buffer;
        }>('/whatsapp/webhook', { logLevel: 'silent', bodyLimit: 256 * 1024 }, async (request, reply) => {
            const signature = request.headers['x-hub-signature-256'];
            if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature) || !Buffer.isBuffer(request.body))
                return reply.code(401).send({ error: { code: 'WHATSAPP_SIGNATURE_INVALID' } });
            const expected = createHmac('sha256', config.appSecret).update(request.body).digest();
            if (!timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex')))
                return reply.code(401).send({ error: { code: 'WHATSAPP_SIGNATURE_INVALID' } });
            let payload: unknown;
            try {
                payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(request.body));
            }
            catch {
                return reply.code(400).send({ error: { code: 'WHATSAPP_JSON_INVALID' } });
            }
            const result = await inbox.persist(parseWhatsAppEvents(payload, config));
            if (result.unsupported)
                app.log.warn({ code: 'WHATSAPP_UNSUPPORTED_EVENT', count: result.unsupported }, 'WhatsApp events require operational review');
            return reply.code(200).send({ ok: true, ...result });
        });
        done();
    });
}
