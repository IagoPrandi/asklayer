import { createHash } from 'node:crypto';
import { getAddressDecoder, getBase58Decoder } from '@solana/kit';
import type { DatabasePool } from '../../src/db/pool.js';
import type { PaymentGateway, PaymentObservation } from '../../src/payments/gateway.js';
import type { BuyerPaymentSigner } from '../../src/solana/buyer.js';

/** Only the declared chain boundary is synthetic; the application's money rules stay real. */
export async function createTestPayments(pool: DatabasePool, checkpoint: (stage: string) => Promise<void>,
  event: (kind: string, data: Record<string, unknown>) => void) {
  const signature = (kind: string, escrow: string) => getBase58Decoder().decode(
    createHash('sha512').update(`${kind}:${escrow}`).digest());
  await pool.query(`CREATE TABLE IF NOT EXISTS test_gateway_observations (
    escrow text PRIMARY KEY, observation jsonb NOT NULL
  )`);
  const save = async (escrow: string, observation: Record<string, unknown>) => {
    await pool.query(`INSERT INTO test_gateway_observations VALUES($1,$2)
      ON CONFLICT(escrow) DO UPDATE SET observation=EXCLUDED.observation`, [escrow, JSON.stringify(observation)]);
  };
  const gateway: PaymentGateway = {
    deriveEscrow: quote => Promise.resolve(getAddressDecoder().decode(createHash('sha256')
      .update(`${quote.callId}:${quote.round}`).digest())),
    async read(_quote, escrow) {
      const value = (await pool.query<{ observation: Record<string, unknown> }>(
        'SELECT observation FROM test_gateway_observations WHERE escrow=$1', [escrow])).rows[0]?.observation;
      if (!value) return { status: 'absent' };
      if (value.status === 'settled') {
        const payouts = value.payouts as { wallet: string; amount: string }[];
        return { ...value, payouts: payouts.map(p => ({ ...p, amount: BigInt(p.amount) })) } as PaymentObservation;
      }
      return value as PaymentObservation;
    },
    depositCannotLand: () => Promise.resolve(true),
    async settle(quote, escrow) {
      await checkpoint('simulated_settlement');
      await save(escrow, { status: 'settled', finalized: true, signature: signature('settle', escrow),
        payouts: [{ wallet: quote.expertWallet, amount: quote.fundAmount.toString() }] });
      event('simulated_settlement', { callId: quote.callId, round: quote.round, amount: quote.fundAmount.toString() });
    },
    async refund(quote, escrow) {
      await save(escrow, { status: 'refunded', finalized: true, signature: signature('refund', escrow) });
      event('simulated_refund', { callId: quote.callId, round: quote.round });
    },
  };
  const buyer: BuyerPaymentSigner = {
    wallet: '11111111111111111111111111111112', totalBudget: 6000000n,
    async deposit(callId, quote, registerIntent) {
      await checkpoint('simulated_deposit');
      const depositSignature = signature('deposit', quote.escrow);
      await registerIntent(depositSignature, '10000');
      await save(quote.escrow, { status: 'open' });
      event('simulated_deposit', { callId, round: quote.round, amount: quote.fundAmount });
      return depositSignature;
    },
    explorerUrl: () => null,
  };
  return { gateway, buyer };
}
