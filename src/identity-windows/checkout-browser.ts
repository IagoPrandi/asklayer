import { getWallets } from '@wallet-standard/app';
import type { SolanaSignTransactionFeature } from '@solana/wallet-standard-features';
import { blockhash, createSolanaRpc, devnet, getBase64Decoder } from '@solana/kit';
import type { Base64EncodedWireTransaction } from '@solana/kit';
import { CheckoutError, payForCheckout } from './checkout-payment.js';
import type { CheckoutDetails } from './checkout-types.js';

type Wallet = ReturnType<ReturnType<typeof getWallets>['get']>[number];
type Account = Wallet['accounts'][number];
type ConnectFeature = { connect(): Promise<{ accounts: readonly Account[] }> };
type EventsFeature = { on(event: 'change', listener: (event: { accounts?: readonly Account[] }) => void): () => void };
const rpc = createSolanaRpc(devnet('https://api.devnet.solana.com'));
const DEVNET_GENESIS = 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';

function element<T extends HTMLElement>(id: string): T {
  const value = document.getElementById(id);
  if (!value) throw new Error('Checkout element missing');
  return value as T;
}
const connect = element<HTMLButtonElement>('connect'), pay = element<HTMLButtonElement>('pay');
const consent = element<HTMLInputElement>('consent'), status = element('status');
const requestId = document.querySelector<HTMLElement>('main')!.dataset.requestId!;
const stateUrl = `/identity-windows/checkout/${requestId}/status`;
const storageKey = `askhuman:identity-payment:${requestId}`;
let details: CheckoutDetails | undefined, wallet: Wallet | undefined, account: Account | undefined;
let busy = false, submitted = false, refreshing = false, unlisten: (() => void) | undefined, timer: ReturnType<typeof setTimeout> | undefined;

function message(text: string, error = false) { status.textContent = text; status.classList.toggle('error', error); }
function rejection(error: unknown): boolean { return typeof error === 'object' && error !== null && 'code' in error && error.code === 4001; }
function failure(error: unknown) {
  message(submitted ? 'Submission or confirmation is uncertain. Check the displayed transaction and Telegram; do not pay again.'
    : rejection(error) ? 'You declined the wallet request. No payment was sent.'
    : error instanceof CheckoutError ? error.message : 'The operation failed. Check Phantom, Devnet and your connection, then try again.', true);
}
function controls() {
  connect.disabled = busy || submitted || !details?.canPay || details.status !== 'pending';
  consent.disabled = connect.disabled;
  pay.disabled = connect.disabled || !consent.checked || !account || account.address !== details?.payerWallet;
}
function receipt(signature: string) {
  const link = element<HTMLAnchorElement>('transaction-link');
  link.href = `https://explorer.solana.com/tx/${encodeURIComponent(signature)}?cluster=devnet`;
  link.textContent = `View transaction ${signature.slice(0, 8)}…${signature.slice(-8)} on Explorer`;
  element('receipt').hidden = false;
}
async function json<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(12000), headers: { accept: 'application/json', ...options?.headers } });
  if (!response.ok) throw new CheckoutError(response.status === 404
    ? 'This payment request is unavailable or expired. Send /unlock to the bot for a current request.'
    : 'The payment service is unavailable. No new payment was sent; try again later.');
  return await response.json() as T;
}
function render(value: CheckoutDetails) {
  details = value;
  const amount = BigInt(value.amount);
  const fraction = String(amount % 1_000_000n).padStart(6, '0').replace(/0+$/, '');
  element('amount').textContent = `${amount / 1_000_000n}${fraction ? '.' + fraction : ''} test token${amount === 1_000_000n ? '' : 's'}`;
  element('duration').textContent = `${value.periodSeconds / 3600} hours of identity visibility`;
  for (const [id, text] of [['payer', value.payerWallet], ['mint', value.mint], ['recipient', value.destinationOwner]]) element(id!).textContent = text!;
  element('expires').textContent = new Date(value.requestExpiresAt).toLocaleString('en-GB', { timeZone: 'UTC' }) + ' UTC';
  if (value.signature) { submitted = true; receipt(value.signature); }
  if (value.status === 'credited') message(`Payment confirmed. Your identity window ends at ${new Date(value.windowExpiresAt!).toUTCString()}.`);
  else if (value.status === 'expired') message('This payment request expired. Send /unlock to the bot for a new request.', true);
  else if (!value.canPay && !submitted) message('The signing period ended. Verification is still pending. Wait for Telegram before requesting another payment.', true);
  controls();
}
async function refresh() {
  if (refreshing) return;
  refreshing = true; clearTimeout(timer);
  try { render(await json<CheckoutDetails>(stateUrl)); }
  catch (error) { details = undefined; controls(); failure(error); }
  finally {
    refreshing = false;
    if (!document.hidden && (!details || details.status === 'pending')) timer = setTimeout(() => { void refresh(); }, 5000);
  }
}
const wallets = getWallets();
connect.addEventListener('click', () => { void (async () => {
  busy = true; controls();
  try {
    wallet = wallets.get().find(value => value.name === 'Phantom');
    if (!wallet) throw new CheckoutError('Phantom was not detected. Install or enable the Phantom extension, then reload this page.');
    const feature = wallet.features['standard:connect'] as ConnectFeature | undefined;
    const signer = wallet.features['solana:signTransaction'] as SolanaSignTransactionFeature['solana:signTransaction'] | undefined;
    if (!feature || !signer || !signer.supportedTransactionVersions.includes('legacy')) throw new CheckoutError('This Phantom version does not support signing this payment. Update Phantom and reload.');
    const result = await feature.connect();
    account = result.accounts[0];
    unlisten?.();
    const events = wallet.features['standard:events'] as EventsFeature | undefined;
    unlisten = events?.on('change', event => {
      if (event.accounts) {
        account = event.accounts[0]; consent.checked = false;
        element('wallet').textContent = account ? `Connected: ${account.address}` : 'Phantom disconnected.';
        controls();
        if (!submitted) message('Wallet changed. Connect the registered wallet and review the purchase again.', true);
      }
    });
    element('wallet').textContent = account ? `Connected: ${account.address}` : 'No account connected.';
    if (!account || account.address !== details?.payerWallet) throw new CheckoutError('Select the registered wallet in Phantom, then connect again.');
    if (!account.chains.includes('solana:devnet')) throw new CheckoutError('Enable Testnet Mode and select Solana Devnet in Phantom.');
    connect.textContent = 'Reconnect Phantom';
    message('Wallet connected. Review the purchase and confirm your consent to continue.');
  } catch (error) { account = undefined; failure(error); }
  finally { busy = false; controls(); }
})(); });
consent.addEventListener('change', controls);
pay.addEventListener('click', () => { void (async () => {
  if (!details || !wallet || !account || pay.disabled) return;
  const selected = account, selectedWallet = wallet, purchase = details;
  busy = true; controls();
  try {
    message('Preparing and checking your payment…');
    const signer = selectedWallet.features['solana:signTransaction'] as SolanaSignTransactionFeature['solana:signTransaction'];
    await payForCheckout(purchase, selected.address, {
      async assertDevnet() {
        if (await rpc.getGenesisHash().send({ abortSignal: AbortSignal.timeout(10000) }) !== DEVNET_GENESIS)
          throw new CheckoutError('The network is not Solana Devnet. Nothing was sent.');
      },
      async issue(address) {
        return (await json<{ transaction: string }>(`/identity-windows/pay/${requestId}`, {
          method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ account: address }),
        })).transaction;
      },
      async sign(transaction) {
        if (account !== selected || !consent.checked) throw new CheckoutError('Your wallet or consent changed. Review the purchase again.');
        message('Review and approve the payment in Phantom.');
        const result = await signer.signTransaction({ transaction, account: selected, chain: 'solana:devnet' });
        if (account !== selected || !consent.checked) throw new CheckoutError('Your wallet or consent changed. Nothing was sent.');
        if (result.length !== 1 || !result[0]) throw new CheckoutError('Phantom did not return one signed transaction. Nothing was sent.');
        return result[0].signedTransaction;
      },
      async assertBlockhash(hash) {
        if (!(await rpc.isBlockhashValid(blockhash(hash), { commitment: 'confirmed' }).send({ abortSignal: AbortSignal.timeout(10000) })).value)
          throw new CheckoutError('The transaction expired while waiting. Nothing was sent. Send /unlock for a current request.');
      },
      beforeSend(signature) {
        if (account !== selected || !consent.checked) throw new CheckoutError('Your wallet or consent changed. Nothing was sent.');
        // Fail closed if browser storage cannot retain the recovery identifier.
        sessionStorage.setItem(storageKey, signature);
        submitted = true; receipt(signature); controls();
        message('Sending your signed payment. Waiting for finalized verification…');
      },
      async send(transaction) {
        return await rpc.sendTransaction(getBase64Decoder().decode(transaction) as Base64EncodedWireTransaction, {
          encoding: 'base64', skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 0n,
        }).send({ abortSignal: AbortSignal.timeout(15000) });
      },
    });
    message('Payment submitted. Waiting for finalized verification and your Telegram confirmation…');
  } catch (error) { failure(error); }
  finally { busy = false; controls(); }
})(); });
document.addEventListener('visibilitychange', () => { clearTimeout(timer); if (!document.hidden) void refresh(); });
window.addEventListener('pagehide', () => { clearTimeout(timer); unlisten?.(); });
try {
  const signature = sessionStorage.getItem(storageKey);
  if (signature) { submitted = true; receipt(signature); message('A payment was already submitted from this tab. Waiting for verification; do not pay again.'); }
  else message('Review your payment and connect Phantom. Use Solana Devnet in the wallet.');
  void refresh();
} catch { message('Browser storage is unavailable. Enable session storage and reload before paying.', true); }
