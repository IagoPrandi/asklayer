import { z } from 'zod';
import { InputError, AppError } from '../domain/errors.js';
import { digest } from '../interactions/privacy.js';
import type { WhatsAppWebhookConfig } from './config.js';
const opaque = z.string().min(1).max(512);
const timestamp = z.string().regex(/^\d{1,12}$/).transform(v => new Date(Number(v) * 1000));
const message = z.object({ id: opaque, from: z.string().regex(/^[1-9][0-9]{4,31}$/), timestamp,
    type: z.literal('text'), text: z.object({ body: z.string().min(1).max(4096) }), context: z.object({ id: opaque }).optional() });
const status = z.object({ id: opaque, recipient_id: z.string().regex(/^[1-9][0-9]{4,31}$/), timestamp,
    status: z.enum(['sent', 'delivered', 'read', 'failed']) });
const envelope = z.object({ object: z.literal('whatsapp_business_account'), entry: z.array(z.object({ id: opaque,
        changes: z.array(z.object({ field: z.string().max(128), value: z.unknown() })).min(1).max(100) })).min(1).max(100) });
const changeValue = z.object({ messaging_product: z.literal('whatsapp'), metadata: z.object({ phone_number_id: opaque }),
    messages: z.array(z.unknown()).max(100).optional(), statuses: z.array(z.unknown()).max(100).optional() });
export interface WhatsAppEvent {
    key: string;
    kind: 'text' | 'status' | 'unsupported';
    messageId?: string;
    userId?: string;
    replyTo?: string;
    replyAuthorJid?: string;
    replyChatJid?: string;
    content?: string;
    status?: 'sent' | 'delivered' | 'read' | 'failed';
    timestamp?: Date;
    reason?: string;
    /** Size in characters of a message refused for its length; the content itself is never kept. */
    length?: number;
}

export function whatsappLinkHash(content?: string): string | undefined {
    const code = /^LINK\s+([A-Za-z0-9_-]{32})$/.exec(content?.trim() ?? '')?.[1];
    return code && digest(code);
}
/** Validate the entire batch before writing any event. Unknown payloads keep only a digest. */
export function parseWhatsAppEvents(payload: unknown, config: Pick<WhatsAppWebhookConfig, 'wabaId' | 'phoneNumberId'>): WhatsAppEvent[] {
    const parsed = envelope.safeParse(payload);
    if (!parsed.success)
        throw new InputError('WHATSAPP_PAYLOAD_INVALID', 'The WhatsApp webhook envelope is invalid');
    const events: WhatsAppEvent[] = [];
    const unsupported = (value: unknown, reason: string) => events.push({ key: `unsupported:${digest(JSON.stringify(value))}`, kind: 'unsupported', reason });
    for (const entry of parsed.data.entry) {
        if (entry.id !== config.wabaId)
            throw new AppError('WHATSAPP_ASSET_MISMATCH', 'The webhook business account is not authorized', 403);
        for (const change of entry.changes) {
            if (change.field !== 'messages') {
                unsupported(change, 'unsupported_change');
                continue;
            }
            const value = changeValue.safeParse(change.value);
            if (!value.success)
                throw new InputError('WHATSAPP_PAYLOAD_INVALID', 'The WhatsApp messages envelope is invalid');
            if (value.data.metadata.phone_number_id !== config.phoneNumberId)
                throw new AppError('WHATSAPP_ASSET_MISMATCH', 'The webhook phone number is not authorized', 403);
            for (const item of value.data.messages ?? []) {
                const m = message.safeParse(item);
                if (!m.success) {
                    unsupported(item, 'unsupported_message');
                    continue;
                }
                events.push({ key: `message:${m.data.id}`, kind: 'text', messageId: m.data.id, userId: m.data.from,
                    content: m.data.text.body, timestamp: m.data.timestamp, ...(m.data.context ? { replyTo: m.data.context.id } : {}) });
            }
            for (const item of value.data.statuses ?? []) {
                const s = status.safeParse(item);
                if (!s.success) {
                    unsupported(item, 'unsupported_status');
                    continue;
                }
                events.push({ key: `status:${digest(JSON.stringify([s.data.id, s.data.recipient_id, s.data.status, s.data.timestamp.toISOString()]))}`,
                    kind: 'status', messageId: s.data.id, userId: s.data.recipient_id, status: s.data.status, timestamp: s.data.timestamp });
            }
            if (!value.data.messages?.length && !value.data.statuses?.length)
                unsupported(change, 'empty_messages_change');
        }
    }
    if (events.length > 1000)
        throw new InputError('WHATSAPP_BATCH_TOO_LARGE', 'The webhook contains too many events');
    return events;
}
