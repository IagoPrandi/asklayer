import { ServiceUnavailableError, InputError } from '../domain/errors.js';
import type { ChannelTransport, ChannelSend, ChannelAcceptance } from '../channels/transport.js';
import type { WhatsAppConfig } from './config.js';
export class WhatsAppSendError extends ServiceUnavailableError {
    constructor(readonly outcome: 'failed' | 'delivery_unknown') {
        super(outcome === 'failed' ? 'WHATSAPP_SEND_REJECTED' : 'WHATSAPP_DELIVERY_UNKNOWN', outcome === 'failed' ? 'WhatsApp rejected the message' : 'WhatsApp acceptance is unknown; reconcile before sending again', 502);
    }
}
export function validateWhatsAppText(content: string): void {
    if (!content.trim())
        throw new InputError('WHATSAPP_MESSAGE_EMPTY', 'The WhatsApp envelope must contain text');
    if (content.length > 4096)
        throw new InputError('WHATSAPP_MESSAGE_TOO_LONG', 'The complete WhatsApp envelope exceeds 4,096 characters');
}
/** Direct Cloud API adapter. Call only after the durable outbox claim and domain gates. */
export class WhatsAppClient implements ChannelTransport {
    constructor(private readonly config: WhatsAppConfig) { }
    async send(input: ChannelSend): Promise<ChannelAcceptance> {
        validateWhatsAppText(input.content);
        if (input.destination.channel !== 'whatsapp' || input.destination.businessAccountId !== this.config.phoneNumberId)
            throw new InputError('WHATSAPP_DESTINATION_INVALID', 'The destination does not belong to the configured WhatsApp account');
        // MVP deliberately accepts only exact wa_id digit strings; no phone reconstruction or BSUID heuristics.
        if (!/^[1-9][0-9]{4,31}$/.test(input.destination.externalUserId))
            throw new InputError('WHATSAPP_ID_UNSUPPORTED', 'This WhatsApp recipient identifier is not supported');
        let response: Response;
        try {
            response = await fetch(`https://graph.facebook.com/${this.config.graphApiVersion}/${this.config.phoneNumberId}/messages`, {
                method: 'POST', headers: { authorization: `Bearer ${this.config.accessToken}`, 'content-type': 'application/json' },
                body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to: input.destination.externalUserId,
                    type: 'text', text: { preview_url: false, body: input.content } }), signal: AbortSignal.timeout(10000), redirect: 'error',
            });
        }
        catch {
            throw new WhatsAppSendError('delivery_unknown');
        }
        let data: unknown;
        try {
            data = await response.json();
        }
        catch {
            throw new WhatsAppSendError('delivery_unknown');
        }
        // Only an explicit authentication refusal is classified here. Other provider failures need
        // version-specific evidence before any retry policy can be enabled.
        const payload = data as {
            error?: {
                code?: unknown;
            };
            messages?: {
                id?: unknown;
            }[];
        };
        if (!response.ok) {
            throw new WhatsAppSendError(response.status === 401 && payload?.error?.code === 190 ? 'failed' : 'delivery_unknown');
        }
        const id = payload?.messages?.[0]?.id;
        if (typeof id !== 'string' || !id.startsWith('wamid.') || id.length > 512)
            throw new WhatsAppSendError('delivery_unknown');
        return { state: 'accepted', externalMessageId: id };
    }
}
