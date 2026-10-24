import { afterEach, describe, expect, it, vi } from 'vitest';
import { WhatsAppClient } from '../src/whatsapp/client.js';
import { loadWhatsAppConfig, type WhatsAppConfig } from '../src/whatsapp/config.js';
import { parseWhatsAppEvents } from '../src/whatsapp/events.js';
import { TelegramClient } from '../src/telegram/client.js';
export const whatsappFixture: WhatsAppConfig = { graphApiVersion: 'v25.0', accessToken: 'synthetic-token',
    appSecret: 'synthetic-app-secret-only', verifyToken: 'synthetic-verify-token-only', wabaId: '100001', phoneNumberId: '200001' };
const input = { destination: { channel: 'whatsapp' as const, businessAccountId: '200001', externalUserId: '55000000001' }, purpose: 'question' as const, content: 'Synthetic question. Use Reply on this question to submit your answer.' };
afterEach(() => vi.unstubAllGlobals());
describe('WhatsApp transport configuration', () => {
    it('requires a separate explicit paid Baileys capability', () => {
        const base = { WHATSAPP_ENABLED: 'true' };
        const disabled = loadWhatsAppConfig(base);
        expect(disabled && 'provider' in disabled ? disabled.paidEnabled : undefined).toBeUndefined();
        expect(loadWhatsAppConfig({ ...base, WHATSAPP_PAID_ENABLED: 'true' })).toMatchObject({ provider: 'baileys', paidEnabled: true });
        expect(() => loadWhatsAppConfig({ ...base, WHATSAPP_PAID_ENABLED: 'yes' })).toThrow('WHATSAPP_PAID_ENABLED');
    });
    it('is disabled by default and validates every required setting when enabled', () => {
        expect(loadWhatsAppConfig({})).toBeUndefined();
        expect(() => loadWhatsAppConfig({ WHATSAPP_ENABLED: 'yes' })).toThrow('true or false');
        const baileys = loadWhatsAppConfig({ WHATSAPP_ENABLED: 'true' });
        expect(baileys && 'provider' in baileys ? baileys.provider : undefined).toBe('baileys');
        expect(() => loadWhatsAppConfig({ WHATSAPP_ENABLED: 'true', WHATSAPP_PROVIDER: 'unknown' })).toThrow('WHATSAPP_PROVIDER');
        const env = { WHATSAPP_ENABLED: 'true', WHATSAPP_PROVIDER: 'cloud_api', WHATSAPP_GRAPH_API_VERSION: 'v25.0', WHATSAPP_ACCESS_TOKEN: 'synthetic-token',
            WHATSAPP_APP_SECRET: whatsappFixture.appSecret, WHATSAPP_VERIFY_TOKEN: whatsappFixture.verifyToken, WHATSAPP_WABA_ID: '100001', WHATSAPP_PHONE_NUMBER_ID: '200001' };
        expect(loadWhatsAppConfig(env)).toEqual(whatsappFixture);
        for (const key of Object.keys(env).filter(k => k !== 'WHATSAPP_ENABLED'))
            expect(() => loadWhatsAppConfig({ ...env, [key]: '' })).toThrow(key);
        expect(() => loadWhatsAppConfig({ ...env, WHATSAPP_GRAPH_API_VERSION: 'latest' })).toThrow('explicit Graph version');
        expect(() => loadWhatsAppConfig({ ...env, WHATSAPP_PHONE_NUMBER_ID: '../messages' })).toThrow('numeric');
    });
});
describe('provider-independent transport', () => {
    it('preserves opaque WhatsApp acceptance IDs and sends exact text once to the configured endpoint', async () => {
        const fetcher = vi.fn(() => Promise.resolve(Response.json({ messages: [{ id: 'wamid.synthetic-opaque==' }] })));
        vi.stubGlobal('fetch', fetcher);
        expect(await new WhatsAppClient(whatsappFixture).send(input)).toEqual({ state: 'accepted', externalMessageId: 'wamid.synthetic-opaque==' });
        const call = fetcher.mock.calls[0] as unknown as [
            string,
            RequestInit
        ];
        expect(call[0]).toBe('https://graph.facebook.com/v25.0/200001/messages');
        expect(JSON.parse(call[1].body as string)).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', to: '55000000001', type: 'text', text: { preview_url: false, body: input.content } });
        expect(fetcher).toHaveBeenCalledTimes(1);
    });
    it('validates the complete envelope and exact destination before any network activity', async () => {
        const fetcher = vi.fn();
        vi.stubGlobal('fetch', fetcher);
        const client = new WhatsAppClient(whatsappFixture);
        await expect(client.send({ ...input, content: 'x'.repeat(4097) })).rejects.toMatchObject({ code: 'WHATSAPP_MESSAGE_TOO_LONG' });
        await expect(client.send({ ...input, destination: { ...input.destination, businessAccountId: 'foreign' } })).rejects.toMatchObject({ code: 'WHATSAPP_DESTINATION_INVALID' });
        await expect(client.send({ ...input, destination: { ...input.destination, externalUserId: '+55 000' } })).rejects.toMatchObject({ code: 'WHATSAPP_ID_UNSUPPORTED' });
        expect(fetcher).not.toHaveBeenCalled();
    });
    it.each([
        ['network', () => Promise.reject(new Error('untrusted transport details')), 'delivery_unknown'],
        ['server', () => Promise.resolve(Response.json({ error: { code: 1 } }, { status: 500 })), 'delivery_unknown'],
        ['malformed success', () => Promise.resolve(Response.json({ messages: [] })), 'delivery_unknown'],
        ['HTML rejection', () => Promise.resolve(new Response('sensitive response', { status: 403 })), 'delivery_unknown'],
        ['Graph rejection', () => Promise.resolve(Response.json({ error: { code: 190, message: 'sensitive response' } }, { status: 401 })), 'failed'],
    ] as const)('classifies %s without retrying or exposing response content', async (_name, fetcher, outcome) => {
        const mock = vi.fn(fetcher);
        vi.stubGlobal('fetch', mock);
        await expect(new WhatsAppClient(whatsappFixture).send(input)).rejects.toMatchObject({ outcome });
        expect(mock).toHaveBeenCalledTimes(1);
    });
    it('keeps numeric Telegram IDs behind the same string-based acceptance contract', async () => {
        vi.stubGlobal('fetch', () => Promise.resolve(Response.json({ ok: true, result: { message_id: 42 } })));
        expect(await new TelegramClient('123:synthetic').send({ destination: { channel: 'telegram', businessAccountId: 'legacy', externalUserId: '12345' }, content: 'Synthetic notice', purpose: 'notice' }))
            .toEqual({ state: 'accepted', externalMessageId: '42' });
    });
});
describe('WhatsApp batch parser', () => {
    const value = { messaging_product: 'whatsapp', metadata: { phone_number_id: '200001' }, messages: [{ id: 'wamid.in', from: '55000000001', type: 'text', timestamp: '1700000000', text: { body: 'Reply' }, context: { id: 'wamid.out' } }] };
    it('reads every entry/change and separates messages from status evidence', () => {
        const events = parseWhatsAppEvents({ object: 'whatsapp_business_account', entry: [{ id: '100001', changes: [{ field: 'messages', value },
                        { field: 'messages', value: { ...value, messages: [], statuses: [{ id: 'wamid.out', recipient_id: '55000000001', status: 'read', timestamp: '1700000001' }] } }] },
                { id: '100001', changes: [{ field: 'messages', value: { ...value, messages: [{ type: 'image', image: { id: 'private-image' } }] } }] }] }, whatsappFixture);
        expect(events).toHaveLength(3);
        expect(events[0]).toMatchObject({ kind: 'text', replyTo: 'wamid.out', content: 'Reply' });
        expect(events[1]).toMatchObject({ kind: 'status', status: 'read' });
        expect(events[2]).toMatchObject({ kind: 'unsupported', reason: 'unsupported_message' });
        expect(JSON.stringify(events)).not.toContain('private-image');
    });
    it('rejects an unauthorized asset anywhere in the batch', () => {
        expect(() => parseWhatsAppEvents({ object: 'whatsapp_business_account', entry: [{ id: '100001', changes: [{ field: 'messages', value }] },
                { id: 'foreign', changes: [{ field: 'messages', value }] }] }, whatsappFixture)).toThrow('not authorized');
    });
});
