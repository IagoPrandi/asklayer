import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { AppError, ServiceUnavailableError } from '../domain/errors.js';
import { ChannelIdentityService } from '../channels/identities.js';
import type { ExpertMessenger } from './client.js';

const uuid = '[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}';
const review = new RegExp(`^/link_review\\s+(${uuid})$`, 'i');
const confirm = new RegExp(`^/link_confirm\\s+(${uuid})\\s+([a-f0-9]{64})$`, 'i');
const usage = 'Use /link to connect WhatsApp, /link_review <reference> to review the claimed destination, then the exact /link_confirm command shown in that review. Use /link_status to check a completed link. Send these commands without Reply in your private bot chat.';

/** Only the authenticated Telegram webhook calls this boundary; buyer HTTP/MCP cannot link accounts. */
export class TelegramChannelLinkService {
  private readonly identities: ChannelIdentityService;
  constructor(private readonly pool: DatabasePool, private readonly messenger: ExpertMessenger) {
    this.identities = new ChannelIdentityService(pool);
  }
  async handle(context: { updateId: number; telegramUserId: string; privateChat: boolean; reply: boolean; text: string }): Promise<boolean> {
    if (!/^\/link(?:_review|_confirm|_status)?(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(context.text)) return false;
    if (!context.privateChat) return true;
    const text = context.text.replace(/^(\/link(?:_review|_confirm|_status)?)@[A-Za-z0-9_]+(?=\s|$)/, '$1').trim();
    const source = { channel: 'telegram' as const, businessAccountId: 'legacy', externalUserId: context.telegramUserId };
    const content = await withTransaction(this.pool, async client => {
      const claimed = await client.query(`INSERT INTO telegram_updates(telegram_update_id) VALUES($1)
        ON CONFLICT DO NOTHING RETURNING telegram_update_id`, [context.updateId]);
      if (!claimed.rowCount) return null;
      if (context.reply) return usage;
      // Expected domain rejection must not discard the idempotency claim or leave partial linking work.
      await client.query('SAVEPOINT channel_link_command');
      try {
        if (text === '/link_status') {
          const linked = await this.identities.linkedChannels(source, client);
          return linked.length ? linked.map(row => `Linked ${row.channel === 'whatsapp' ? 'WhatsApp' : 'Telegram'} destination: ${row.maskedDestination}.`).join('\n')
            : 'No other channel is linked. Use /link to connect WhatsApp.';
        }
        if (text === '/link') {
          const pending = await this.identities.beginLink(source, {}, client);
          return [`Send this exact message from the WhatsApp account you want to link to the AskHuman linked account:`,
            `LINK ${pending.code}`, `Expires: ${pending.expiresAt}. Do not share this code.`,
            `Then return here and send /link_review ${pending.challengeId}.`,
            'Linking does not enable invitations, change your channel preference or change charging.'].join('\n\n');
        }
        const requestedReview = review.exec(text);
        if (requestedReview) {
          const result = await this.identities.reviewLink(source, requestedReview[1]!, client);
          return [`Review WhatsApp destination: ${result.maskedDestination}.`,
            'Confirm only if you sent the LINK message from that account.',
            `/link_confirm ${requestedReview[1]} ${result.confirmationDigest}`,
            'Invitations, preference, profile, wallet and charging remain unchanged.'].join('\n\n');
        }
        const requestedConfirmation = confirm.exec(text);
        if (requestedConfirmation) {
          await this.identities.confirmLink(source, requestedConfirmation[1]!, requestedConfirmation[2]!, client);
          return 'WhatsApp identity linked. Invitations remain disabled until separate consent. Your channel preference, existing consultations and charging have not changed.';
        }
        return usage;
      } catch (error) {
        if (!(error instanceof AppError)) throw error;
        await client.query('ROLLBACK TO SAVEPOINT channel_link_command');
        return `${error.message}\n\n${usage}`;
      }
    });
    // A linking capability must never enter the durable notice table. One delivery attempt,
    // outside the transaction. A failed/uncertain delivery requires a new /link update,
    // which revokes the old challenge; webhook replay never regenerates or resends it.
    if (content !== null) {
      try { await this.messenger.sendNotice(context.telegramUserId, content); }
      catch { throw new ServiceUnavailableError('TELEGRAM_NOTICE_UNCERTAIN',
        'The link operation was saved, but Telegram delivery is uncertain. Use /link_status to check completion, /link_review <reference> to inspect a claim, or a new /link to replace an incomplete challenge.', 502); }
    }
    return true;
  }
}
