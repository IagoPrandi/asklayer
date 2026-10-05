import { isAddress } from '@solana/kit';
import type { DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import { PreferenceService, identityRequest, type PaymentRequestRow } from '../preferences/service.js';
import { TelegramNoticeService } from '../telegram/notices.js';
import type { ExpertMessenger } from '../telegram/client.js';
import type { PaymentTelemetry } from '../payments/telemetry.js';
import type { IdentityWindowConfig } from './config.js';
import type { IdentityWindowGateway } from './gateway.js';
import { identityReference } from './solana-gateway.js';
import type { CheckoutDetails } from './checkout-types.js';
import { parseContact, resolveIdentity } from '../preferences/domain.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const unavailable = () => new NotFoundError('IDENTITY_PAYMENT_REQUEST_UNAVAILABLE', 'This identity payment request is unavailable');

export class IdentityWindowService {
  readonly preferences: PreferenceService;
  readonly notices: TelegramNoticeService;
  private publicUrl: string | undefined;
  constructor(private readonly pool: DatabasePool, messenger: ExpertMessenger,
    private readonly config?: IdentityWindowConfig,
    private readonly gateway?: IdentityWindowGateway,
    private readonly telemetry?: PaymentTelemetry,
    private readonly now?: () => Date) {
    this.publicUrl = config?.publicUrl;
    this.notices = new TelegramNoticeService(pool, messenger);
    this.preferences = new PreferenceService(pool, {
      paymentsEnabled: !!config && !!gateway, notices: this.notices,
      ...(gateway ? { verifier: gateway } : {}), ...(now ? { now } : {}), ...(telemetry ? { telemetry } : {}),
    });
  }

  /** Used by the local demo launcher after its restricted tunnel is reachable. */
  setPublicUrl(origin: string): void {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash)
      throw new Error('Identity payment URL must be an HTTPS origin');
    this.publicUrl = url.origin;
  }

  async unlock(context: { updateId: number; telegramUserId: string; reply: boolean; valid: boolean }): Promise<string> {
    if ((await this.pool.query('SELECT 1 FROM telegram_updates WHERE telegram_update_id=$1', [context.updateId])).rowCount)
      return 'ignored_duplicate_update';
    const expert = (await this.pool.query<{ id: string; wallet_address: string | null; contact: string | null; identity_window_expires_at: Date | null }>(
      'SELECT id,wallet_address,contact,identity_window_expires_at FROM experts WHERE telegram_user_id=$1', [context.telegramUserId])).rows[0];
    if (!expert) return 'ignored_unknown_sender';
    let content: string;
    if (!context.valid) content = 'Use /unlock without arguments in your private chat with the bot.';
    else if (context.reply) content = 'Identity window purchases are global. Send /unlock without replying to a call.';
    else if (!this.config || !this.gateway) content = 'Identity window purchases are unavailable because payments are disabled.';
    else if (!this.publicUrl) content = 'Identity window purchases are unavailable because the public payment URL is not configured.';
    else if (!expert.wallet_address || !isAddress(expert.wallet_address))
      content = 'Add your wallet with /wallet before unlocking identity controls.';
    else {
      const pending = (await this.pool.query<{ id: string }>(
        "SELECT id FROM expert_identity_payment_requests WHERE expert_id=$1 AND status='pending'", [expert.id])).rows[0];
      if (pending) await this.confirm(pending.id);
      const terms = await this.gateway.terms();
      const request = await this.preferences.createPaymentRequest(expert.id, {
        ...terms, reference: await identityReference(), amount: this.config.price,
        periodSeconds: this.config.periodSeconds, requestTtlSeconds: this.config.requestTtlSeconds,
      });
      this.telemetry?.({ stage: pending?.id === request.id ? 'identity_request_reused' : 'identity_request_created' });
      const payUrl = `${this.publicUrl}/identity-windows/pay/${request.id}`;
      const amount = `${BigInt(request.amount) / 1_000_000n}.${String(BigInt(request.amount) % 1_000_000n).padStart(6, '0')}`;
      const state = (await this.pool.query<{
        contact: string | null; identity_disclosure: string; identity_window_expires_at: Date | null; now: Date;
      }>(`SELECT contact,identity_disclosure,identity_window_expires_at,
           COALESCE($2::timestamptz,clock_timestamp()) AS now FROM experts WHERE id=$1`,
        [expert.id, this.now?.() ?? null])).rows[0]!;
      const identity = resolveIdentity({ identityDisclosure: state.identity_disclosure,
        identityWindowExpiresAt: state.identity_window_expires_at, contact: state.contact,
        charges: true, walletAddress: null }, null, state.now);
      content = [
        `Identity window payment: ${amount} test tokens (mint: ${request.mint}).`,
        `Recipient: ${request.destination_owner}. Duration: ${request.period_seconds} seconds.`,
        'A new paid window immediately reveals your registered name and your registered contact, if present, to agents. An active window is extended and preserves your current identity choices.',
        identity.windowActive
          ? `Your current window ends at ${state.identity_window_expires_at!.toISOString()} UTC. Renewal adds ${request.period_seconds} seconds. Current global visibility: ${identity.identity}.`
          : `You have no active window. On confirmation, agents will see your alias, specialty and registered name${parseContact(state.contact).ok ? ' and registered contact' : '; no contact is registered'}.`,
        'You pay the network fee in SOL. A failed on-chain transaction may still cost this fee, but never the token payment.',
        'Your wallet is public on Solana. Your stable alias can link your identity across calls even after you hide it. Data already delivered cannot be recalled.',
        'Use only this request link. Manual transfers do not unlock identity controls. Sign in your own wallet; do not send keys or a signature to the bot.',
        `Payment request expires at ${request.request_expires_at.toISOString()} UTC.`,
        `Pay with Phantom in your browser: ${this.publicUrl}/identity-windows/checkout/${request.id}`,
        'Solana Pay link for a compatible wallet app:',
        `solana:${payUrl}`,
      ].join('\n');
    }
    const sent = await withTransaction(this.pool, async client => {
      const claimed = await client.query('INSERT INTO telegram_updates (telegram_update_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING telegram_update_id', [context.updateId]);
      if (!claimed.rowCount) return false;
      await this.notices.enqueue(client, { key: `identity-unlock:${context.updateId}`, userId: context.telegramUserId, content, updateId: context.updateId });
      return true;
    });
    await this.notices.flush();
    return sent ? 'identity_unlock_processed' : 'ignored_duplicate_update';
  }

  async metadata(id: string) {
    const request = await this.availableRequest(id);
    if (request.tx_last_valid_block_height && await this.chain().isBlockhashExpired(request.tx_last_valid_block_height)) throw unavailable();
    if (!this.publicUrl) throw new ServiceUnavailableError('IDENTITY_INGRESS_UNAVAILABLE', 'The identity payment ingress is unavailable');
    return { label: 'AskHuman identity window', icon: `${this.publicUrl}/identity-windows/pay/${id}?icon=1` };
  }

  async transaction(id: string, account: string) {
    const request = await this.availableRequest(id);
    if (!isAddress(account) || account !== request.payer_wallet) throw unavailable();
    if (request.tx_message) {
      if (await this.chain().isBlockhashExpired(request.tx_last_valid_block_height!)) throw unavailable();
      this.telemetry?.({ stage: 'identity_transaction_delivered' });
      return { transaction: request.tx_message, message: 'Pay for an AskHuman identity window. Your wallet pays the SOL network fee.' };
    }
    // Build/simulate outside the transaction; persist exactly one winner under the
    // request lock. Concurrent POSTs all receive that same blockhash and message.
    const prepared = await this.chain().build(identityRequest(request));
    const wire = await withTransaction(this.pool, async client => {
      const locked = (await client.query<PaymentRequestRow>('SELECT * FROM expert_identity_payment_requests WHERE id=$1 FOR UPDATE', [id])).rows[0]!;
      const now = this.now?.() ?? (await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now;
      if (locked.status !== 'pending' || now >= locked.request_expires_at || locked.payer_wallet !== account) throw unavailable();
      if (locked.tx_message) return locked.tx_message;
      await client.query(`UPDATE expert_identity_payment_requests SET tx_message=$2,tx_blockhash=$3,tx_last_valid_block_height=$4 WHERE id=$1`,
        [id, prepared.transaction, prepared.blockhash, prepared.lastValidBlockHeight]);
      return prepared.transaction;
    });
    this.telemetry?.({ stage: 'identity_transaction_delivered' });
    return { transaction: wire, message: 'Pay for an AskHuman identity window. Your wallet pays the SOL network fee.' };
  }

  async checkout(id: string): Promise<CheckoutDetails> {
    if (!UUID.test(id)) throw unavailable();
    this.chain();
    if (this.config?.cluster === 'localnet')
      throw new ServiceUnavailableError('IDENTITY_CHECKOUT_DEVNET_ONLY', 'Browser checkout is available only on Devnet');
    const request = (await this.pool.query<PaymentRequestRow & { now: Date; window_expires_at: Date | null; signature: string | null }>(
      `SELECT r.*,COALESCE($2::timestamptz,clock_timestamp()) AS now,w.expires_at AS window_expires_at
       FROM expert_identity_payment_requests r LEFT JOIN expert_identity_windows w ON w.id=r.window_id
       WHERE r.id=$1`, [id, this.now?.() ?? null])).rows[0];
    if (!request) throw unavailable();
    const status = request.status === 'pending' && !request.tx_message && request.now >= request.request_expires_at
      ? 'expired' : request.status;
    return {
      id: request.id, cluster: 'devnet', payerWallet: request.payer_wallet, mint: request.mint,
      destinationOwner: request.destination_owner, reference: request.reference, amount: request.amount,
      periodSeconds: request.period_seconds, requestExpiresAt: request.request_expires_at.toISOString(), status,
      canPay: status === 'pending' && request.now < request.request_expires_at,
      signature: request.signature, windowExpiresAt: request.window_expires_at?.toISOString() ?? null,
    };
  }

  async confirm(id: string) {
    const outcome = await this.preferences.confirmPaymentRequest(id);
    if (outcome.status === 'credited' && outcome.effect !== 'already_credited')
      this.telemetry?.({ stage: 'identity_purchase_confirmed' });
    if (outcome.status === 'rejected') this.telemetry?.({ stage: 'identity_purchase_rejected', code: outcome.code });
    return outcome;
  }

  async runBatch(limit = 20): Promise<void> {
    if (this.gateway) {
      const pending = await this.pool.query<{ id: string }>(
        "SELECT id FROM expert_identity_payment_requests WHERE status='pending' ORDER BY last_checked_at NULLS FIRST,created_at LIMIT $1", [limit]);
      const results = await Promise.allSettled(pending.rows.map(async ({ id }) => {
        try { await this.confirm(id); }
        finally { await this.pool.query('UPDATE expert_identity_payment_requests SET last_checked_at=clock_timestamp() WHERE id=$1', [id]); }
      }));
      for (const result of results) {
        if (result.status === 'rejected')
          this.telemetry?.({ stage: 'identity_verification_failed', code: 'IDENTITY_PAYMENT_VERIFICATION_FAILED' });
      }
    }
    await this.preferences.materializeExpiredWindows(limit);
    await this.notices.flush(limit);
  }

  private chain(): IdentityWindowGateway {
    if (!this.gateway) throw new ServiceUnavailableError('IDENTITY_PAYMENTS_UNAVAILABLE', 'Identity window payments are unavailable');
    return this.gateway;
  }

  private async availableRequest(id: string): Promise<PaymentRequestRow> {
    if (!UUID.test(id)) throw unavailable();
    const request = (await this.pool.query<PaymentRequestRow & { now: Date }>(
      'SELECT *,COALESCE($2::timestamptz,clock_timestamp()) AS now FROM expert_identity_payment_requests WHERE id=$1', [id, this.now?.() ?? null])).rows[0];
    if (!request || request.status !== 'pending' || request.now >= request.request_expires_at) throw unavailable();
    this.chain();
    return request;
  }
}
