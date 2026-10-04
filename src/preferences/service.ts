import { isAddress } from '@solana/kit';
import type { QueryResultRow } from 'pg';
import type { DatabaseClient, DatabasePool } from '../db/pool.js';
import { withTransaction } from '../db/pool.js';
import { NotFoundError, ServiceUnavailableError } from '../domain/errors.js';
import {
  isWindowActive,
  matchIdentityPayment,
  parseContact,
  resolveBilling,
  resolveIdentity,
  type CallPreferenceState,
  type EffectiveBilling,
  type EffectiveIdentity,
  type ExpertPreferenceState,
  type IdentityDisclosure,
  type IdentityPaymentMismatch,
  type ObservedIdentityPayment,
} from './domain.js';

/** Chain reader for identity-window payments. Runs outside any database transaction. */
export interface IdentityPaymentVerifier {
  /** Throws when the chain cannot be read conclusively; nothing is granted then (D13). */
  findByReference(
    reference: string,
  ): Promise<{ status: 'absent' } | { status: 'found'; payment: ObservedIdentityPayment }>;
}

export interface PreferenceServiceOptions {
  paymentsEnabled: boolean;
  verifier?: IdentityPaymentVerifier;
  /** Test clock. Production uses the database clock. */
  now?: () => Date;
}

/** Expert identity comes only from the authenticated Telegram sender; `callId` from a Reply. */
export interface PreferenceCommandContext {
  updateId: number;
  telegramUserId: string;
  callId?: string;
}

export type PreferenceCommand =
  | { setting: 'identity'; value: IdentityDisclosure | 'default' }
  | { setting: 'charges'; value: 'on' | 'off' | 'default' }
  | { setting: 'contact'; value: string | null };

export type PreferenceRejection =
  | 'IDENTITY_LOCKED'
  | 'DEFAULT_REQUIRES_CALL'
  | 'GLOBAL_ONLY'
  | 'CALL_NOT_FOUND'
  | 'CALL_CLOSED'
  | 'CONTACT_INVALID'
  | 'WALLET_REQUIRED';

export interface ResolvedPreferences {
  identity: EffectiveIdentity;
  billing: EffectiveBilling;
  windowExpiresAt: Date | null;
  contactSet: boolean;
}

export type PreferenceOutcome =
  | { status: 'duplicate' }
  | { status: 'unknown_sender' }
  | { status: 'rejected'; code: PreferenceRejection }
  | {
      status: 'applied';
      setting: PreferenceCommand['setting'];
      scope: 'global' | 'call';
      changed: boolean;
      settings: ResolvedPreferences;
    };

export type IdentityPaymentOutcome =
  | { status: 'pending' }
  | { status: 'expired' }
  | { status: 'rejected'; code: IdentityPaymentMismatch | 'SIGNATURE_REUSED' }
  | {
      status: 'credited';
      effect: 'started' | 'extended' | 'already_credited';
      windowId: string;
      windowExpiresAt: Date;
    };

interface ExpertRow extends QueryResultRow {
  id: string;
  wallet_address: string | null;
  contact: string | null;
  identity_disclosure: IdentityDisclosure;
  identity_window_id: string | null;
  identity_window_expires_at: Date | null;
  charges: boolean;
}

interface CallRow extends QueryResultRow {
  id: string;
  status: string;
  identity_override: IdentityDisclosure | null;
  charges_override: boolean | null;
}

interface PaymentRequestRow extends QueryResultRow {
  id: string;
  expert_id: string;
  payer_wallet: string;
  reference: string;
  mint: string;
  amount: string;
  destination_owner: string;
  period_seconds: number;
  status: 'pending' | 'credited' | 'expired';
  window_id: string | null;
}

interface PreferenceEvent {
  expertId: string;
  setting: 'identity' | 'charges' | 'contact' | 'identity_window';
  oldValue?: string | null;
  newValue: string;
  origin: 'expert' | 'system';
  at: Date;
  callId?: string;
  updateId?: number;
  windowId?: string;
  paymentRequestId?: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Identity and charging preferences. Every write locks the expert's calls before the
 * expert row (the follow-up order), materializes a due window expiry first, and records
 * an append-only event. Chain reads happen outside transactions; effects happen inside.
 */
export class PreferenceService {
  constructor(
    private readonly pool: DatabasePool,
    private readonly options: PreferenceServiceOptions,
  ) {}

  /** Idempotent by Telegram update ID: a replayed update changes nothing. */
  async apply(context: PreferenceCommandContext, command: PreferenceCommand): Promise<PreferenceOutcome> {
    return withTransaction(this.pool, async (client) => {
      const claimed = await client.query(
        'INSERT INTO telegram_updates (telegram_update_id) VALUES ($1) ON CONFLICT DO NOTHING RETURNING telegram_update_id',
        [context.updateId],
      );
      if (!claimed.rowCount) return { status: 'duplicate' };
      const owner = (
        await client.query<{ id: string }>('SELECT id FROM experts WHERE telegram_user_id = $1', [
          context.telegramUserId,
        ])
      ).rows[0];
      if (!owner) return { status: 'unknown_sender' };

      const callScoped = context.callId !== undefined;
      const callId = context.callId !== undefined && UUID.test(context.callId) ? context.callId : undefined;
      let { expert, call } = await this.lockExpert(client, owner.id, callId);
      const now = await this.clock(client);
      if (await this.materializeIfDue(client, expert, now))
        ({ expert, call } = await this.readLocked(client, owner.id, callId));

      const rejection = this.validate(command, expert, call, callScoped, now);
      if (rejection) return { status: 'rejected', code: rejection };

      const event = { expertId: expert.id, origin: 'expert' as const, at: now, updateId: context.updateId };
      let changed: boolean;
      if (command.setting === 'contact') {
        const parsed = command.value === null ? undefined : parseContact(command.value);
        if (parsed && !parsed.ok) throw new Error('A validated contact failed to parse');
        const contact = parsed ? parsed.contact : null;
        changed = contact !== expert.contact;
        if (changed) {
          await client.query(
            'UPDATE experts SET contact = $2, contact_updated_at = $3, preferences_updated_at = $3 WHERE id = $1',
            [expert.id, contact, now],
          );
          await this.recordEvent(client, {
            ...event,
            setting: 'contact',
            oldValue: expert.contact === null ? 'cleared' : 'set',
            newValue: contact === null ? 'cleared' : 'set',
          });
        }
      } else if (call) {
        const column = command.setting === 'identity' ? 'identity_override' : 'charges_override';
        const previous = callValue(command.setting, call);
        const next = command.value === 'default' ? null : command.setting === 'identity' ? command.value : command.value === 'on';
        changed = previous !== command.value;
        if (changed) {
          await client.query(`UPDATE calls SET ${column} = $2 WHERE id = $1`, [call.id, next]);
          await this.recordEvent(client, {
            ...event,
            callId: call.id,
            setting: command.setting,
            oldValue: previous,
            newValue: command.value,
          });
        }
      } else {
        const column = command.setting === 'identity' ? 'identity_disclosure' : 'charges';
        const previous = command.setting === 'identity' ? expert.identity_disclosure : expert.charges ? 'on' : 'off';
        const next = command.setting === 'identity' ? command.value : command.value === 'on';
        changed = previous !== command.value;
        if (changed) {
          await client.query(`UPDATE experts SET ${column} = $2, preferences_updated_at = $3 WHERE id = $1`, [
            expert.id,
            next,
            now,
          ]);
          await this.recordEvent(client, {
            ...event,
            setting: command.setting,
            oldValue: previous,
            newValue: command.value,
          });
        }
      }

      const fresh = await this.readLocked(client, expert.id, call?.id);
      return {
        status: 'applied',
        setting: command.setting,
        scope: call ? 'call' : 'global',
        changed,
        settings: this.resolve(fresh.expert, fresh.call ?? null, now),
      };
    });
  }

  /**
   * Credits a pending request only from a finalized transaction matching its copied terms.
   * A payment after the window end but before materialization expires the old window first.
   */
  async confirmPaymentRequest(requestId: string): Promise<IdentityPaymentOutcome> {
    const notFound = new NotFoundError('IDENTITY_PAYMENT_REQUEST_NOT_FOUND', 'Identity payment request not found');
    if (!UUID.test(requestId)) throw notFound;
    const request = (
      await this.pool.query<PaymentRequestRow>('SELECT * FROM expert_identity_payment_requests WHERE id = $1', [
        requestId,
      ])
    ).rows[0];
    if (!request) throw notFound;
    if (request.status !== 'pending')
      return withTransaction(this.pool, (client) => this.finishedOutcome(client, request));
    if (!this.options.verifier)
      throw new ServiceUnavailableError('IDENTITY_PAYMENTS_UNAVAILABLE', 'Identity window payments are unavailable');

    let observation: Awaited<ReturnType<IdentityPaymentVerifier['findByReference']>>;
    try {
      observation = await this.options.verifier.findByReference(request.reference);
    } catch {
      throw new ServiceUnavailableError(
        'IDENTITY_PAYMENT_VERIFICATION_FAILED',
        'The identity window payment could not be verified on-chain',
      );
    }
    if (observation.status === 'absent') return { status: 'pending' };
    const payment = observation.payment;
    const match = matchIdentityPayment(
      {
        payerWallet: request.payer_wallet,
        mint: request.mint,
        amount: BigInt(request.amount),
        destinationOwner: request.destination_owner,
      },
      payment,
    );
    if (!match.ok && match.code === 'NOT_FINALIZED') return { status: 'pending' };

    return withTransaction(this.pool, async (client) => {
      let { expert } = await this.lockExpert(client, request.expert_id);
      const locked = (
        await client.query<PaymentRequestRow>(
          'SELECT * FROM expert_identity_payment_requests WHERE id = $1 FOR UPDATE',
          [requestId],
        )
      ).rows[0]!;
      if (locked.status !== 'pending') return this.finishedOutcome(client, locked);
      const now = await this.clock(client);
      if (await this.materializeIfDue(client, expert, now)) ({ expert } = await this.readLocked(client, expert.id));

      let rejection: IdentityPaymentMismatch | 'SIGNATURE_REUSED' | undefined = match.ok ? undefined : match.code;
      if (
        !rejection &&
        (await client.query('SELECT 1 FROM expert_identity_payment_requests WHERE signature = $1', [payment.signature]))
          .rowCount
      )
        rejection = 'SIGNATURE_REUSED';
      if (rejection) {
        await this.recordEvent(
          client,
          {
            expertId: expert.id,
            setting: 'identity_window',
            newValue: `rejected:${rejection}`,
            origin: 'system',
            at: now,
            paymentRequestId: locked.id,
          },
          true,
        );
        return { status: 'rejected', code: rejection };
      }

      const periodMs = locked.period_seconds * 1000;
      let windowId: string;
      let windowExpiresAt: Date;
      const started = !expert.identity_window_id;
      if (expert.identity_window_id && expert.identity_window_expires_at) {
        windowId = expert.identity_window_id;
        windowExpiresAt = new Date(expert.identity_window_expires_at.getTime() + periodMs);
        await client.query('UPDATE expert_identity_windows SET expires_at = $2 WHERE id = $1', [
          windowId,
          windowExpiresAt,
        ]);
        await client.query(
          'UPDATE experts SET identity_window_expires_at = $2, preferences_updated_at = $3 WHERE id = $1',
          [expert.id, windowExpiresAt, now],
        );
      } else {
        windowExpiresAt = new Date(now.getTime() + periodMs);
        windowId = (
          await client.query<{ id: string }>(
            'INSERT INTO expert_identity_windows (expert_id, starts_at, expires_at, created_at) VALUES ($1, $2, $3, $2) RETURNING id',
            [expert.id, now, windowExpiresAt],
          )
        ).rows[0]!.id;
      }
      await client.query(
        "UPDATE expert_identity_payment_requests SET status = 'credited', signature = $2, window_id = $3, credited_at = $4 WHERE id = $1",
        [locked.id, payment.signature, windowId, now],
      );
      const credit = {
        expertId: expert.id,
        origin: 'expert' as const,
        at: now,
        windowId,
        paymentRequestId: locked.id,
      };
      await this.recordEvent(client, { ...credit, setting: 'identity_window', newValue: started ? 'started' : 'extended' });
      if (started) {
        // D7: paying is the consent; the expert becomes non-anonymous immediately.
        const disclosure: IdentityDisclosure = parseContact(expert.contact).ok ? 'name_and_contact' : 'name';
        await client.query(
          `UPDATE experts SET identity_window_id = $2, identity_window_expires_at = $3,
             identity_disclosure = $4, preferences_updated_at = $5 WHERE id = $1`,
          [expert.id, windowId, windowExpiresAt, disclosure, now],
        );
        await this.recordEvent(client, {
          ...credit,
          setting: 'identity',
          oldValue: expert.identity_disclosure,
          newValue: disclosure,
        });
      }
      return { status: 'credited', effect: started ? 'started' : 'extended', windowId, windowExpiresAt };
    });
  }

  /** Worker step. Reads already enforce the window end; this erases the choices. */
  async materializeExpiredWindows(limit = 20): Promise<number> {
    const due = await this.pool.query<{ id: string }>(
      `SELECT id FROM experts
       WHERE identity_window_id IS NOT NULL
         AND identity_window_expires_at <= COALESCE($1::timestamptz, clock_timestamp())
       ORDER BY identity_window_expires_at, id LIMIT $2`,
      [this.options.now?.() ?? null, limit],
    );
    let materialized = 0;
    for (const { id } of due.rows) {
      const done = await withTransaction(this.pool, async (client) => {
        const { expert } = await this.lockExpert(client, id);
        return this.materializeIfDue(client, expert, await this.clock(client));
      });
      if (done) materialized++;
    }
    return materialized;
  }

  private validate(
    command: PreferenceCommand,
    expert: ExpertRow,
    call: CallRow | undefined,
    callScoped: boolean,
    now: Date,
  ): PreferenceRejection | undefined {
    if (command.setting === 'contact') {
      if (callScoped) return 'GLOBAL_ONLY';
      if (command.value !== null && !parseContact(command.value).ok) return 'CONTACT_INVALID';
      return undefined;
    }
    if (command.setting === 'identity' && !isWindowActive(expert.identity_window_expires_at, now))
      return 'IDENTITY_LOCKED';
    if (!callScoped) {
      if (command.value === 'default') return 'DEFAULT_REQUIRES_CALL';
    } else {
      // Another expert's call is indistinguishable from a missing one.
      if (!call) return 'CALL_NOT_FOUND';
      if (call.status === 'closed') return 'CALL_CLOSED';
    }
    if (command.setting === 'charges' && command.value === 'on' && !(expert.wallet_address && isAddress(expert.wallet_address)))
      return 'WALLET_REQUIRED';
    return undefined;
  }

  private resolve(expert: ExpertRow, call: CallRow | null, now: Date): ResolvedPreferences {
    const state: ExpertPreferenceState = {
      identityDisclosure: expert.identity_disclosure,
      identityWindowExpiresAt: expert.identity_window_expires_at,
      contact: expert.contact,
      charges: expert.charges,
      walletAddress: expert.wallet_address,
    };
    const callState: CallPreferenceState | null = call
      ? { status: call.status, identityOverride: call.identity_override, chargesOverride: call.charges_override }
      : null;
    const identity = resolveIdentity(state, callState, now);
    return {
      identity,
      billing: resolveBilling(this.options.paymentsEnabled, state, callState),
      windowExpiresAt: identity.windowActive ? expert.identity_window_expires_at : null,
      contactSet: expert.contact !== null,
    };
  }

  /** Locks the expert's overridden calls (and `callId`) before the expert row, like follow-ups. */
  private async lockExpert(client: DatabaseClient, expertId: string, callId?: string) {
    const calls = await client.query<{ id: string }>(
      `SELECT id FROM calls WHERE expert_id = $1 AND (identity_override IS NOT NULL OR id = $2::uuid)
       ORDER BY id FOR UPDATE`,
      [expertId, callId ?? null],
    );
    await client.query('SELECT id FROM experts WHERE id = $1 FOR UPDATE', [expertId]);
    try {
      // An override committed between both statements is taken without waiting,
      // so the reverse order can never form a deadlock.
      await client.query(
        `SELECT id FROM calls WHERE expert_id = $1 AND identity_override IS NOT NULL
           AND NOT (id = ANY($2::uuid[])) FOR UPDATE NOWAIT`,
        [expertId, calls.rows.map(({ id }) => id)],
      );
    } catch (error) {
      if (isLockNotAvailable(error))
        throw new ServiceUnavailableError('PREFERENCES_BUSY', 'Preferences are being updated; retry shortly');
      throw error;
    }
    return this.readLocked(client, expertId, callId);
  }

  private async readLocked(client: DatabaseClient, expertId: string, callId?: string) {
    const expert = (
      await client.query<ExpertRow>(
        `SELECT id, wallet_address, contact, identity_disclosure, identity_window_id,
                identity_window_expires_at, charges
         FROM experts WHERE id = $1`,
        [expertId],
      )
    ).rows[0]!;
    const call = callId
      ? (
          await client.query<CallRow>(
            'SELECT id, status, identity_override, charges_override FROM calls WHERE id = $1 AND expert_id = $2',
            [callId, expertId],
          )
        ).rows[0]
      : undefined;
    return { expert, call };
  }

  /** D8: back to hidden and per-call identity overrides erased. Idempotent per window. */
  private async materializeIfDue(client: DatabaseClient, expert: ExpertRow, now: Date): Promise<boolean> {
    const windowId = expert.identity_window_id;
    if (!windowId || isWindowActive(expert.identity_window_expires_at, now)) return false;
    const cleared = await client.query<{ id: string; previous: IdentityDisclosure }>(
      `WITH previous AS (
         SELECT id, identity_override FROM calls WHERE expert_id = $1 AND identity_override IS NOT NULL
       )
       UPDATE calls c SET identity_override = NULL FROM previous WHERE c.id = previous.id
       RETURNING c.id, previous.identity_override AS previous`,
      [expert.id],
    );
    await client.query('UPDATE expert_identity_windows SET expired_at = $2 WHERE id = $1 AND expired_at IS NULL', [
      windowId,
      now,
    ]);
    await client.query(
      `UPDATE experts SET identity_disclosure = 'hidden', identity_window_id = NULL,
         identity_window_expires_at = NULL, preferences_updated_at = $2 WHERE id = $1`,
      [expert.id, now],
    );
    const system = { expertId: expert.id, origin: 'system' as const, at: now, windowId };
    await this.recordEvent(client, { ...system, setting: 'identity_window', newValue: 'expired' });
    if (expert.identity_disclosure !== 'hidden')
      await this.recordEvent(client, {
        ...system,
        setting: 'identity',
        oldValue: expert.identity_disclosure,
        newValue: 'hidden',
      });
    for (const row of cleared.rows)
      await this.recordEvent(client, {
        ...system,
        callId: row.id,
        setting: 'identity',
        oldValue: row.previous,
        newValue: 'default',
      });
    return true;
  }

  private async finishedOutcome(client: DatabaseClient, request: PaymentRequestRow): Promise<IdentityPaymentOutcome> {
    if (request.status !== 'credited' || !request.window_id) return { status: 'expired' };
    const window = (
      await client.query<{ expires_at: Date }>('SELECT expires_at FROM expert_identity_windows WHERE id = $1', [
        request.window_id,
      ])
    ).rows[0]!;
    return {
      status: 'credited',
      effect: 'already_credited',
      windowId: request.window_id,
      windowExpiresAt: window.expires_at,
    };
  }

  private async clock(client: DatabaseClient): Promise<Date> {
    if (this.options.now) return this.options.now();
    return (await client.query<{ now: Date }>('SELECT clock_timestamp() AS now')).rows[0]!.now;
  }

  private async recordEvent(client: DatabaseClient, event: PreferenceEvent, ignoreDuplicate = false): Promise<void> {
    await client.query(
      `INSERT INTO expert_preference_events
         (expert_id, call_id, setting, old_value, new_value, origin, telegram_update_id,
          window_id, payment_request_id, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)${ignoreDuplicate ? ' ON CONFLICT DO NOTHING' : ''}`,
      [
        event.expertId,
        event.callId ?? null,
        event.setting,
        event.oldValue ?? null,
        event.newValue,
        event.origin,
        event.updateId ?? null,
        event.windowId ?? null,
        event.paymentRequestId ?? null,
        event.at,
      ],
    );
  }
}

function callValue(setting: 'identity' | 'charges', call: CallRow): string {
  if (setting === 'identity') return call.identity_override ?? 'default';
  return call.charges_override === null ? 'default' : call.charges_override ? 'on' : 'off';
}

function isLockNotAvailable(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '55P03';
}
