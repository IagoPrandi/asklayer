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
}
export interface ChannelAcceptance {
    state: 'accepted';
    externalMessageId: string;
}
export interface ChannelTransport {
    send(input: ChannelSend): Promise<ChannelAcceptance>;
}
