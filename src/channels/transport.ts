import { ServiceUnavailableError } from '../domain/errors.js';

/** External identifiers are opaque strings. API acceptance is not delivery. */
export interface ChannelAddress {
    channel: 'telegram' | 'whatsapp';
    businessAccountId: string;
    externalUserId: string;
}
export interface ChannelSend {
    destination: ChannelAddress;
    content: string;
    purpose: 'question' | 'notice';
    /** Persisted before network I/O by transports with caller-generated IDs. */
    externalMessageId?: string;
}
export interface ChannelAcceptance {
    state: 'accepted';
    externalMessageId: string;
}
export interface ChannelTransport {
    prepareMessageId?(): string;
    send(input: ChannelSend): Promise<ChannelAcceptance>;
}

/** Provider-neutral certainty. Unknown errors never authorize an automatic resend. */
export class ChannelSendError extends ServiceUnavailableError {
    constructor(readonly outcome: 'failed' | 'delivery_unknown',
        code = outcome === 'failed' ? 'CHANNEL_SEND_REJECTED' : 'CHANNEL_DELIVERY_UNKNOWN', message = code) {
        super(code, message, 502);
    }
}
