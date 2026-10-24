import { randomBytes } from 'node:crypto';
import { ChannelSendError, type ChannelTransport, type ChannelSend, type ChannelAcceptance } from '../../channels/transport.js';
import { validateWhatsAppText } from '../client.js';
import { individualJid, validateAccount, type BaileysAccount } from './identity.js';
import type { BaileysTestSession } from './session.js';

/** No retries. All network failures are uncertain, regardless of library error wording. */
export class BaileysTransport implements ChannelTransport {
  constructor(private readonly account: BaileysAccount, private readonly session: Pick<BaileysTestSession, 'sendText' | 'status'>) {
    validateAccount(account);
  }
  prepareMessageId(): string { return `AHB${randomBytes(16).toString('hex').toUpperCase()}`; }
  async send(input: ChannelSend): Promise<ChannelAcceptance> {
    try {
      validateWhatsAppText(input.content);
      if (input.destination.channel !== 'whatsapp' || input.destination.businessAccountId !== this.account.namespace ||
          individualJid(input.destination.externalUserId) !== input.destination.externalUserId ||
          !/^AHB[A-F0-9]{32}$/.test(input.externalMessageId ?? '') || this.session.status().connection !== 'connected')
        throw new Error('BAILEYS_DESTINATION_NOT_READY');
    } catch { throw new ChannelSendError('failed'); }
    try {
      const id = await this.session.sendText(input.destination.externalUserId, input.content, input.externalMessageId!);
      if (id !== input.externalMessageId) throw new Error('BAILEYS_ACK_MISSING');
      return { state: 'accepted', externalMessageId: id };
    } catch { throw new ChannelSendError('delivery_unknown'); }
  }
}
