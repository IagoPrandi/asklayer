import { address } from '@solana/kit';
import { SolanaBuyer, BuyerPaymentError } from '../../src/solana/buyer.js';
import { requireInteractiveConfirmation, reportSolanaScriptFailure } from './io.js';

async function main() {
  const args = process.argv.slice(2);
  const positional = args.filter((value) => !value.startsWith('--'));
  if (
    positional.length !== 1 ||
    args.some((value) => value.startsWith('--') && value !== '--execute') ||
    args.filter((value) => value === '--execute').length > 1
  )
    throw new Error('Usage: npm run solana:refund -- <escrow-address> [--execute]');
  const escrow = address(positional[0]!);
  const buyer = await SolanaBuyer.create(process.env);
  const { state, prepared } = await buyer.prepareRefund(escrow);
  console.log(
    JSON.stringify(
      {
        cluster: 'devnet',
        program: process.env.SOLANA_PROGRAM_ID,
        escrow,
        recipient: buyer.wallet,
        mint: state.mint,
        feePayer: buyer.wallet,
        fundAmount: state.fund.toString(),
        feeAmount: state.fee.toString(),
        refund: 'Entire vault balance, including any surplus; no platform fee',
        estimatedNetworkFeeLamports: prepared.estimatedFeeLamports,
        simulation: 'passed',
        mode: args.includes('--execute') ? 'execute after confirmation' : 'preview only',
      },
      null,
      2,
    ),
  );
  if (!args.includes('--execute')) return;
  await requireInteractiveConfirmation('devnet');
  console.log(JSON.stringify(await buyer.executeRefund(escrow), null, 2));
}

await main().catch((error: unknown) => {
  // Only public IDs survive ambiguous submission; never print RPC errors or wire bytes.
  if (error instanceof BuyerPaymentError && error.recovery)
    console.error(JSON.stringify({ code: error.code, recovery: error.recovery }));
  reportSolanaScriptFailure('Buyer refund failed', error);
});
