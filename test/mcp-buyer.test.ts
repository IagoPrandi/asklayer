import { randomUUID } from 'node:crypto';
import { mkdtemp, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  address,
  generateKeyPairSigner,
  signature,
  type KeyPairSigner,
  type Address,
} from '@solana/kit';
import { LOADER_V3_PROGRAM_ADDRESS } from '@solana-program/loader-v3';
import { AccountState, TOKEN_PROGRAM_ADDRESS, getMintEncoder, getTokenEncoder, findAssociatedTokenPda } from '@solana-program/token';
import {
  SolanaBuyer,
  loadBuyerConfig,
  loadBuyerKeypair,
  BuyerPaymentError,
  type BuyerConfig,
  type BuyerQuote,
  type BuyerPaymentSigner,
} from '../src/solana/buyer.js';
import { HttpAskHumanApi, publicToolError } from '../src/mcp/api-client.js';
import { DEVNET_GENESIS_HASH, type SafeSolanaRpc } from '../src/solana/network.js';
import { configAddress, roundAddresses } from '../src/solana/escrow-client.js';
import { callIdBytes } from '../src/payments/solana-gateway.js';
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS as PROGRAM,
  getConfigEncoder,
  getOpenCallInstructionDataDecoder,
  getEscrowEncoder,
  EscrowStatus,
} from '../src/solana/generated/index.js';
import { prepareAndSimulateTransaction, waitForCommitment } from '../src/solana/transactions.js';
import type * as TransactionModule from '../src/solana/transactions.js';

vi.mock('../src/solana/transactions.js', async (importOriginal) => ({
  ...(await importOriginal<typeof TransactionModule>()),
  prepareAndSimulateTransaction: vi.fn(),
  waitForCommitment: vi.fn(),
}));

const mint = address('11111111111111111111111111111112');
const feeRecipient = address('11111111111111111111111111111113');
const expertWallet = '11111111111111111111111111111114';
const tx = signature('1'.repeat(64));
const prepare = vi.mocked(prepareAndSimulateTransaction);
const wait = vi.mocked(waitForCommitment);
let keypair: KeyPairSigner;
let buyer: SolanaBuyer;
let quote: BuyerQuote;
let callId: string;
let config: BuyerConfig;
let genesis: string;
let accountOwner: string;
let configMint: Address = mint;
let mintDecimals = 6;
let refundState: EscrowStatus;
let refundBuyer: string;
let refundDeadline: bigint;
let onChainNow: bigint;
let corruptDiscriminator: boolean;
let solBalance: bigint;
let testTokenBalance: bigint;
const send = vi.fn();
const registerIntent = vi.fn(async () => { await Promise.resolve(); });
const requestId = randomUUID();

beforeEach(async () => {
  vi.clearAllMocks();
  keypair = await generateKeyPairSigner();
  solBalance = 1_000_000_000n;
  testTokenBalance = 100_000_000n;
  const buyerToken = (await findAssociatedTokenPda({ owner: keypair.address, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];
  config = {
    network: {
      cluster: 'devnet',
      rpcUrl: 'https://api.devnet.solana.com',
      keypairDirectory: tmpdir(),
    },
    keypairPath: path.join(tmpdir(), 'unused.json'),
    mint,
    feeRecipient,
    totalBudget: 5_500_000n,
  };
  callId = randomUUID();
  quote = {
    round: 1,
    buyerWallet: keypair.address,
    expertWallet,
    status: 'awaiting_deposit',
    fundAmount: '5000000',
    feeAmount: '500000',
    escrow: (await roundAddresses(callIdBytes(callId), 1)).escrow,
    deadlineAt: new Date(Math.ceil(Date.now() / 1000) * 1000 + 600_000).toISOString(),
    depositExpiresAt: new Date(Date.now() + 120_000).toISOString(),
    dispatchAttempt: 0,
    maxDispatchAttempts: 2,
    responseDeadlineAt: null,
    settleSignature: null,
  };
  quote.sessionId = randomUUID();
  quote.sessionBudget = { sessionId: quote.sessionId, buyerWallet: keypair.address, objective: 'Research',
    status: 'active', budgetAmount: '5500000', spentAmount: '0', reservedAmount: '5500000', availableAmount: '0',
    maxWaitSeconds: 3600, createdAt: new Date().toISOString(), waitUntil: new Date(Date.now()+3600000).toISOString(),
    general: { totalAmount: '5500000', spentAmount: '0', reservedAmount: '5500000', availableAmount: '0', overcommitted: false, reconciliationRequired: false } };
  genesis = DEVNET_GENESIS_HASH;
  accountOwner = PROGRAM;
  configMint = mint;
  mintDecimals = 6;
  corruptDiscriminator = false;
  onChainNow = BigInt(Math.floor(Date.now() / 1000));
  refundDeadline = onChainNow - 301n;
  refundState = EscrowStatus.Open;
  refundBuyer = keypair.address;
  const configPda = await configAddress();
  const rpc = {
    getGenesisHash: () => ({ send: () => Promise.resolve(genesis) }),
    getSlot: () => ({ send: () => Promise.resolve(1n) }),
    getBlockTime: () => ({ send: () => Promise.resolve(onChainNow) }),
    getBalance: () => ({ send: () => Promise.resolve({ value: solBalance }) }),
    getMinimumBalanceForRentExemption: () => ({ send: () => Promise.resolve(2_000_000n) }),
    sendTransaction: send,
    getAccountInfo: (pubkey: string) => ({
      send: () => {
        const bytes =
          pubkey === configPda
            ? getConfigEncoder().encode({
                authority: feeRecipient,
                feeRecipient,
                mint: configMint,
                bump: 1,
              })
            : pubkey === mint
              ? getMintEncoder().encode({
                  mintAuthority: null,
                  supply: 1n,
                  decimals: mintDecimals,
                  isInitialized: true,
                  freezeAuthority: null,
                })
              : pubkey === quote.escrow
                ? (() => {
                    const data = Buffer.alloc(267);
                    data.set(
                      getEscrowEncoder().encode({
                        buyer: address(refundBuyer),
                        mint,
                        callId: callIdBytes(callId),
                        round: 1,
                        fund: 5_000_000n,
                        fee: 500_000n,
                        deadline: refundDeadline,
                        experts: [address(expertWallet)],
                        status: refundState,
                        payouts: [0n, 0n, 0n],
                        feePaid: 0n,
                        refundedAmount: 0n,
                        closedAt: 0n,
                        bump: 1,
                        vaultBump: 1,
                      }),
                    );
                    return data;
                  })()
                : pubkey === buyerToken
                  ? getTokenEncoder().encode({ mint, owner: keypair.address, amount: testTokenBalance,
                    state: AccountState.Initialized, delegate: null, isNative: null, delegatedAmount: 0n, closeAuthority: null })
                  : new Uint8Array();
        const data = Uint8Array.from(bytes);
        if (corruptDiscriminator && pubkey === configPda) data[0] = 0;
        return Promise.resolve({
          context: { slot: 1n },
          value: {
            owner:
              pubkey === PROGRAM
                ? LOADER_V3_PROGRAM_ADDRESS
                : pubkey === mint || pubkey === buyerToken
                  ? TOKEN_PROGRAM_ADDRESS
                  : accountOwner,
            executable: pubkey === PROGRAM,
            lamports: 1n,
            space: BigInt(data.length),
            rentEpoch: 0n,
            data: [Buffer.from(data).toString('base64'), 'base64'],
          },
        });
      },
    }),
  } as unknown as SafeSolanaRpc;
  buyer = new SolanaBuyer(rpc, config, keypair);
  prepare.mockResolvedValue({
    wireTransaction: 'wire' as never,
    estimatedFeeLamports: 5000,
    signature: tx,
    lastValidBlockHeight: 100n,
  });
  wait.mockResolvedValue();
  send.mockReturnValue({ send: () => Promise.resolve(tx) });
});

describe('MCP buyer spending boundary', () => {
  it('requires session authorization and matching backend ceiling before signing', async () => {
    const noSession = { ...quote }; delete noSession.sessionBudget;
    await expect(buyer.deposit(callId, noSession, registerIntent)).rejects.toMatchObject({ code: 'SESSION_AUTHORIZATION_REQUIRED' });
    quote.sessionBudget!.general.totalAmount = '5500001';
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toMatchObject({ code: 'BUDGET_CONFIG_MISMATCH' });
    expect(prepare).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it('records intent before broadcast and retains the signature if intent recording fails', async () => {
    const failure = vi.fn(async () => { await Promise.resolve(); throw new BuyerPaymentError('GENERAL_BUDGET_UNAVAILABLE'); });
    await expect(buyer.deposit(callId, quote, failure)).rejects.toMatchObject({ code: 'GENERAL_BUDGET_UNAVAILABLE', recovery: { callId, depositSignature: tx } });
    expect(failure).toHaveBeenCalledWith(tx, '100'); expect(send).not.toHaveBeenCalled();
    await buyer.deposit(callId, quote, registerIntent);
    expect(registerIntent.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[0]!);
  });
  it('refuses a prior deposit intent and an exhausted session without signing again', async () => {
    await expect(buyer.deposit(callId, { ...quote, depositSignature: tx }, registerIntent)).rejects.toMatchObject({ code: 'DEPOSIT_INTENT_EXISTS' });
    quote.sessionBudget!.spentAmount = '5500000';
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toMatchObject({ code: 'SESSION_BUDGET_EXCEEDED' });
    expect(prepare).not.toHaveBeenCalled(); expect(send).not.toHaveBeenCalled();
  });
  it('rejects insufficient SOL including both rents before signing or submitting', async () => {
    solBalance = 4_004_999n;
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toMatchObject({ code: 'BUYER_SOL_INSUFFICIENT' });
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects insufficient test tokens before signing or submitting', async () => {
    testTokenBalance = 5_499_999n;
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toMatchObject({ code: 'BUYER_TEST_TOKENS_INSUFFICIENT' });
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('preserves public recovery IDs with actionable English payment errors', () => {
    for (const code of ['BUYER_SOL_INSUFFICIENT', 'AUTHORITY_SOL_INSUFFICIENT', 'BUYER_TEST_TOKENS_INSUFFICIENT', 'RPC_UNAVAILABLE', 'EXPERT_WALLET_MISSING', 'PAYMENT_QUOTE_EXPIRED']) {
      const result = publicToolError(new BuyerPaymentError(code, { callId, escrow: quote.escrow }));
      const error = z.object({ error: z.object({ code: z.string(), message: z.string(), recovery: z.record(z.string(), z.string()) }) })
        .parse(JSON.parse(result.content[0]!.text)).error;
      expect(error.code).toBe(code);
      expect(error.message).not.toBe(code);
      expect(error.recovery).toEqual({ callId, escrow: quote.escrow });
      expect(error.message).not.toContain('https://');
    }
  });
  it('signs round two with its own derived escrow and the same spending ceiling', async () => {
    const secondQuote = { ...quote, round: 2, escrow: (await roundAddresses(callIdBytes(callId), 2)).escrow };
    expect(await buyer.deposit(callId, secondQuote, registerIntent)).toBe(tx);
    expect(getOpenCallInstructionDataDecoder().decode(prepare.mock.calls[0]![2][0]!.data!)).toMatchObject({ round: 2 });
    expect(secondQuote.escrow).not.toBe(quote.escrow);
    prepare.mockClear();
    await expect(buyer.deposit(callId, { ...secondQuote, feeAmount: '500001' }, registerIntent))
      .rejects.toMatchObject({ code: 'PAYMENT_SPEND_LIMIT_EXCEEDED' });
    expect(prepare).not.toHaveBeenCalled();
  });
  it('constructs only the reviewed open_call and accepts exactly the fund-plus-fee limit', async () => {
    expect(await buyer.deposit(callId, quote, registerIntent)).toBe(tx);
    const instruction = prepare.mock.calls[0]![2][0]!;
    expect(instruction.programAddress).toBe(PROGRAM);
    const decoded = getOpenCallInstructionDataDecoder().decode(instruction.data!);
    expect(decoded).toMatchObject({
      fund: 5_000_000n,
      fee: 500_000n,
      round: 1,
      experts: [expertWallet],
    });
    expect(prepare.mock.calls[0]![1]).toBe(keypair);
    expect(wait).toHaveBeenCalledWith(buyer.rpc, tx, 'confirmed', 40_000);
    expect(send).toHaveBeenCalledOnce();
  });
  it.each([
    ['fundAmount', '5000001', 'PAYMENT_SPEND_LIMIT_EXCEEDED'],
    ['feeAmount', '500001', 'PAYMENT_SPEND_LIMIT_EXCEEDED'],
    ['fundAmount', '0', 'PAYMENT_AMOUNT_INVALID'],
    ['fundAmount', '1e6', 'PAYMENT_AMOUNT_INVALID'],
    ['feeAmount', '-1', 'PAYMENT_AMOUNT_INVALID'],
    ['fundAmount', '9223372036854775808', 'PAYMENT_AMOUNT_INVALID'],
    ['buyerWallet', feeRecipient, 'PAYMENT_QUOTE_INVALID'],
    ['status', 'funded', 'PAYMENT_QUOTE_INVALID'],
    ['round', 0, 'PAYMENT_QUOTE_INVALID'],
    ['round', 1.5, 'PAYMENT_QUOTE_INVALID'],
    ['round', 2147483648, 'PAYMENT_QUOTE_INVALID'],
    ['escrow', feeRecipient, 'PAYMENT_ESCROW_MISMATCH'],
    ['expertWallet', 'invalid', 'DEPOSIT_NOT_CONFIRMED'],
    ['depositExpiresAt', '2000-01-01T00:00:00Z', 'PAYMENT_QUOTE_EXPIRED'],
    ['deadlineAt', 'invalid', 'PAYMENT_QUOTE_EXPIRED'],
    ['deadlineAt', '2000-01-01T00:00:00Z', 'PAYMENT_QUOTE_EXPIRED'],
  ])('rejects unsafe %s before signing', async (field, value, code) => {
    await expect(buyer.deposit(callId, { ...quote, [field]: value }, registerIntent)).rejects.toMatchObject({
      code,
    });
    expect(prepare).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects a deadline beyond the program maximum', async () => {
    quote.deadlineAt = new Date(Math.ceil(Date.now() / 1000) * 1000 + 86_500_000).toISOString();
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toThrow('PAYMENT_DEADLINE_INVALID');
    expect(prepare).not.toHaveBeenCalled();
  });
  it('refuses a wrong genesis, changed Config mint and counterfeit Config owner', async () => {
    genesis = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toThrow('DEPOSIT_NOT_CONFIRMED');
    quote.sessionId = randomUUID();
  quote.sessionBudget = { sessionId: quote.sessionId, buyerWallet: keypair.address, objective: 'Research',
    status: 'active', budgetAmount: '5500000', spentAmount: '0', reservedAmount: '5500000', availableAmount: '0',
    maxWaitSeconds: 3600, createdAt: new Date().toISOString(), waitUntil: new Date(Date.now()+3600000).toISOString(),
    general: { totalAmount: '5500000', spentAmount: '0', reservedAmount: '5500000', availableAmount: '0', overcommitted: false, reconciliationRequired: false } };
  genesis = DEVNET_GENESIS_HASH;
    configMint = feeRecipient;
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toThrow('CONFIG_MISMATCH');
    configMint = mint;
    accountOwner = TOKEN_PROGRAM_ADDRESS;
    await expect(buyer.deposit(callId, quote, registerIntent)).rejects.toThrow('DEPOSIT_NOT_CONFIRMED');
    expect(prepare).not.toHaveBeenCalled();
  });
  it('checks executable program, Config discriminator and six-decimal mint during startup', async () => {
    await buyer.initialize();
    mintDecimals = 9;
    await expect(buyer.initialize()).rejects.toThrow('MINT_INVALID');
    mintDecimals = 6;
    corruptDiscriminator = true;
    await expect(buyer.initialize()).rejects.toThrow('BUYER_STARTUP_FAILED');
  });
  it('never submits a rejected simulation or surfaces nested RPC credentials', async () => {
    prepare.mockRejectedValue(new Error('https://rpc.invalid/SECRET_KEY'));
    const error = await buyer.deposit(callId, quote, registerIntent).catch((error: unknown) => error);
    expect(send).not.toHaveBeenCalled();
    expect(JSON.stringify(publicToolError(error))).not.toContain('SECRET_KEY');
  });
  it('preserves the signature and call identifiers on ambiguous submission without resigning', async () => {
    send.mockReturnValue({ send: () => Promise.reject(new Error('RPC_SECRET')) });
    const error = await buyer.deposit(callId, quote, registerIntent).catch((error: unknown) => error);
    expect(error).toMatchObject({
      code: 'DEPOSIT_NOT_CONFIRMED',
      recovery: { callId, escrow: quote.escrow, depositSignature: tx },
    });
    expect(prepare).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledOnce();
  });
});

describe('buyer startup configuration and refund eligibility', () => {
  const env = () => ({
    SOLANA_CLUSTER: 'devnet',
    SOLANA_RPC_URL: 'https://api.devnet.solana.com',
    SOLANA_PROGRAM_ID: PROGRAM,
    SOLANA_TEST_MINT: mint,
    SOLANA_FEE_RECIPIENT: feeRecipient,
    SOLANA_BUYER_KEYPAIR: path.join(tmpdir(), 'buyer.json'),
    ASKHUMAN_TOTAL_BUDGET: '5500000',
  });
  it('requires a bounded local spending limit and devnet even when payments were enabled', () => {
    expect(loadBuyerConfig(env()).totalBudget).toBe(5_500_000n);
    for (const cluster of ['mainnet', 'testnet', 'localnet'])
      expect(() => loadBuyerConfig({ ...env(), SOLANA_CLUSTER: cluster })).toThrow(
        'BUYER_DEVNET_REQUIRED',
      );
    for (const value of ['', '0', '-1', '5.50', '1e9', '9223372036854775808'])
      expect(() => loadBuyerConfig({ ...env(), ASKHUMAN_TOTAL_BUDGET: value })).toThrow();
    expect(() =>
      loadBuyerConfig({ ...env(), SOLANA_BUYER_KEYPAIR: path.resolve('buyer.json') }),
    ).toThrow('BUYER_CONFIG_INVALID');
  });
  it('rejects missing/malformed keys and a symlink into the repository', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'askhuman-buyer-key-test-'));
    const file = path.join(directory, 'buyer.json');
    await expect(loadBuyerKeypair(file)).rejects.toThrow('BUYER_KEYPAIR_INVALID');
    await writeFile(file, JSON.stringify(Array(64).fill(300)), 'utf8');
    await expect(loadBuyerKeypair(file)).rejects.toThrow('BUYER_KEYPAIR_INVALID');
    // Directory junctions are supported on Windows without symbolic-link privileges.
    const link = path.join(directory, 'repo');
    await symlink(process.cwd(), link, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(loadBuyerKeypair(path.join(link, 'package.json'))).rejects.toThrow(
      'BUYER_KEYPAIR_INVALID',
    );
  });
  it('previews an eligible buyer-only refund without a backend or authority', async () => {
    const result = await buyer.prepareRefund(address(quote.escrow));
    expect(result.instruction.programAddress).toBe(PROGRAM);
    expect(prepare.mock.calls[0]![1]).toBe(keypair);
    expect(prepare.mock.calls[0]![3]).toEqual({ sign: false });
    expect(send).not.toHaveBeenCalled();
  });
  it('rejects refund exactly at grace and permits it only after grace', async () => {
    refundDeadline = onChainNow - 300n;
    await expect(buyer.prepareRefund(address(quote.escrow))).rejects.toThrow('REFUND_TOO_EARLY');
    onChainNow++;
    await buyer.prepareRefund(address(quote.escrow));
  });
  it('rejects the wrong buyer and terminal escrows before signing', async () => {
    refundBuyer = feeRecipient;
    await expect(buyer.prepareRefund(address(quote.escrow))).rejects.toThrow(
      'REFUND_BUYER_MISMATCH',
    );
    refundBuyer = keypair.address;
    refundState = EscrowStatus.Settled;
    await expect(buyer.prepareRefund(address(quote.escrow))).rejects.toThrow(
      'REFUND_ESCROW_CLOSED',
    );
    expect(prepare).not.toHaveBeenCalled();
  });
});

describe('MCP paid API orchestration', () => {
  const createApi = (
    implementation: (url: string, init?: RequestInit) => Promise<Response>,
    signer?: BuyerPaymentSigner,
  ) =>
    new HttpAskHumanApi({
      baseUrl: 'http://127.0.0.1:3000',
      fetchImplementation: (input, init) =>
        implementation(
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
          init,
        ),
      buyer: signer ?? buyer,
    });
  const expert = () => ({ id: randomUUID(), alias: 'Silver Heron', specialty: 'Research', identity: 'hidden' });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  it('funds a follow-up and preserves its message identity and public payment receipt', async () => {
    const second = { ...quote, round: 2, escrow: (await roundAddresses(callIdBytes(callId), 2)).escrow };
    const messageId = randomUUID();
    const deposit = vi.spyOn(buyer, 'deposit').mockResolvedValue(tx);
    const api = createApi((url, init) => {
      if (url.endsWith('/payment'))
        return Promise.resolve(json({ callId, payment: { ...second, status: 'funded' } }));
      expect(url).toContain(`/calls/${callId}/messages`);
      expect(JSON.parse(init!.body as string)).toEqual({ message: 'Follow-up', buyerWallet: buyer.wallet, sessionId: quote.sessionId, requestId });
      return Promise.resolve(json({ messageId, billing: 'paid', status: 'awaiting_deposit', payment: second }));
    });
    expect(await api.sendFollowup(callId, 'Follow-up', { sessionId: quote.sessionId!, requestId })).toMatchObject({ messageId, status: 'open',
      payment: { round: 2, depositSignature: tx, explorerUrl: `https://explorer.solana.com/tx/${tx}?cluster=devnet` } });
    expect(deposit).toHaveBeenCalledWith(callId, expect.objectContaining(second), expect.any(Function));
  });

  it('keeps follow-up recovery identifiers when confirmation is uncertain', async () => {
    vi.spyOn(buyer, 'deposit').mockResolvedValue(tx);
    const second = { ...quote, round: 2 };
    const request = vi.fn((url: string) => Promise.resolve(url.endsWith('/payment')
      ? json({ error: { code: 'BACKEND_UNAVAILABLE', message: 'Unavailable' } }, 503)
      : json({ messageId: randomUUID(), billing: 'paid', status: 'awaiting_deposit', payment: second })));
    await expect(createApi(request).sendFollowup(callId, 'Follow-up', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({
      code: 'BACKEND_UNAVAILABLE', recovery: { callId, escrow: second.escrow, depositSignature: tx } });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    { status: 'open' },
    { status: 'open', payment: { round: 2 } },
  ])('rejects a missing or invalid paid follow-up quote before signing (%j)', async (terms) => {
    const deposit = vi.spyOn(buyer, 'deposit');
    const api = createApi(() => Promise.resolve(json({ messageId: randomUUID(), billing: 'paid', ...terms,
      ...(terms.payment ? { payment: { ...quote, ...terms.payment } } : {}) })));
    await expect(api.sendFollowup(callId, 'Follow-up', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({
      code: terms.payment ? 'PAYMENT_QUOTE_INVALID' : 'PAYMENT_QUOTE_REQUIRED' });
    expect(deposit).not.toHaveBeenCalled();
  });

  it('shares the buyer concurrency guard between follow-ups and new calls', async () => {
    let finish: (() => void) | undefined;
    const request = vi.fn(() => new Promise<Response>(resolve => {
      finish = () => resolve(json({ messageId: randomUUID(), status: 'open', billing: 'paid' }));
    }));
    const api = createApi(request);
    const first = api.sendFollowup(callId, 'Follow-up', { sessionId: quote.sessionId!, requestId });
    await expect(api.askExpert('Q', 'Research', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({ code: 'BUYER_CALL_IN_PROGRESS' });
    await expect(api.sendFollowup(callId, 'Another', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({ code: 'BUYER_CALL_IN_PROGRESS' });
    expect(request).toHaveBeenCalledOnce();
    finish!();
    await expect(first).rejects.toMatchObject({ code: 'PAYMENT_QUOTE_REQUIRED' });
  });

  it('preserves free follow-ups without a signer', async () => {
    const messageId = randomUUID();
    const api = new HttpAskHumanApi({ baseUrl: 'http://localhost:3000',
      fetchImplementation: () => Promise.resolve(json({ messageId, status: 'open', billing: 'free' })) });
    expect(await api.sendFollowup(callId, 'Free', { sessionId: quote.sessionId!, requestId })).toEqual({ messageId, status: 'open', billing: 'free' });
  });
  it.each(['initial', 'followup'])('accepts an explicit free %s with a signer and no session, request or deposit', async operation => {
    const deposit = vi.spyOn(buyer, 'deposit');
    const response = operation === 'initial'
      ? { callId, expert: expert(), status: 'open', billing: 'free' }
      : { messageId: randomUUID(), status: 'open', billing: 'free' };
    const request = vi.fn(() => Promise.resolve(json(response)));
    const api = createApi(request);
    const result = await (operation === 'initial' ? api.askExpert('Free?', 'Research') : api.sendFollowup(callId, 'Free?'));
    expect(result).toMatchObject({ billing: 'free', status: 'open' });
    expect(result).not.toHaveProperty('payment');
    expect(deposit).not.toHaveBeenCalled(); expect(request).toHaveBeenCalledOnce();
  });
  it('funds round one on a follow-up after a free initial question', async () => {
    const deposit = vi.spyOn(buyer, 'deposit').mockResolvedValue(tx);
    const api = createApi(url => Promise.resolve(url.endsWith('/payment')
      ? json({ callId, payment: { ...quote, status: 'funded' } })
      : json({ messageId: randomUUID(), status: 'awaiting_deposit', billing: 'paid', payment: quote })));
    expect(await api.sendFollowup(callId, 'First paid?', { sessionId: quote.sessionId!, requestId })).toMatchObject({ billing: 'paid', payment: { round: 1 } });
    expect(deposit).toHaveBeenCalledOnce();
  });
  it.each([
    { billing: 'free', status: 'open', payment: true },
    { billing: 'free', status: 'awaiting_deposit', payment: false },
    { billing: 'paid', status: 'open', payment: false },
  ])('rejects contradictory billing before signing (%j)', async terms => {
    const deposit = vi.spyOn(buyer, 'deposit');
    const api = createApi(() => Promise.resolve(json({ callId, expert: expert(), ...terms,
      payment: terms.payment ? quote : undefined })));
    await expect(api.askExpert('Invalid?', 'Research')).rejects.toMatchObject({ code: terms.billing === 'paid' ? 'PAYMENT_QUOTE_REQUIRED' : 'PAYMENT_QUOTE_INVALID' });
    expect(deposit).not.toHaveBeenCalled();
  });
  it('quotes with the buyer address, deposits, confirms and mirrors public payment data', async () => {
    const deposit = vi.spyOn(buyer, 'deposit').mockResolvedValue(tx);
    const e = expert();
    const requests: string[] = [];
    const api = createApi((url, init) => {
      requests.push(url);
      const payload: unknown = JSON.parse(init!.body as string);
      if (url.endsWith('/payment')) {
        expect(payload).toEqual({ signature: tx });
        return Promise.resolve(json({ callId, payment: { ...quote, status: 'funded' } }));
      }
      expect(payload).toEqual({ question: 'Q', topic: 'Research', buyerWallet: buyer.wallet, sessionId: quote.sessionId, requestId });
      return Promise.resolve(
        json({ callId, billing: 'paid', expert: e, status: 'awaiting_deposit', payment: quote }),
      );
    });
    expect(await api.askExpert('Q', 'Research', { sessionId: quote.sessionId!, requestId })).toMatchObject({
      callId,
      status: 'open',
      payment: {
        depositSignature: tx,
        explorerUrl: `https://explorer.solana.com/tx/${tx}?cluster=devnet`,
      },
    });
    expect(deposit).toHaveBeenCalledOnce();
    expect(requests).toHaveLength(2); // Never consume an answer by issuing GET after deposit.
  });
  it('rejects a missing paid quote rather than silently making a free call', async () => {
    const deposit = vi.spyOn(buyer, 'deposit');
    const api = createApi(() =>
      Promise.resolve(json({ callId, billing: 'paid', expert: expert(), status: 'open' })),
    );
    await expect(api.askExpert('Q', 'Research', { sessionId: quote.sessionId!, requestId })).rejects.toThrow('paid quote');
    expect(deposit).not.toHaveBeenCalled();
  });
  it('keeps recovery IDs when backend confirmation fails and never creates a replacement call', async () => {
    vi.spyOn(buyer, 'deposit').mockResolvedValue(tx);
    const request = vi.fn((url: string) =>
      Promise.resolve(
        url.endsWith('/payment')
          ? json({ error: { code: 'DEPOSIT_NOT_VERIFIED', message: 'Not confirmed' } }, 503)
          : json({ callId, billing: 'paid', expert: expert(), status: 'awaiting_deposit', payment: quote }),
      ),
    );
    const api = createApi(request);
    await expect(api.askExpert('Q', 'Research', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({
      code: 'DEPOSIT_NOT_VERIFIED',
      recovery: { callId, escrow: quote.escrow, depositSignature: tx },
    });
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('rejects changed terms or a refused deposit in the confirmation response', async () => {
    vi.spyOn(buyer, 'deposit').mockResolvedValue(tx);
    for (const payment of [
      { ...quote, status: 'funded', fundAmount: '1' },
      { ...quote, status: 'refunding' },
    ]) {
      const api = createApi((url) =>
        Promise.resolve(
          url.endsWith('/payment')
            ? json({ callId, payment })
            : json({ callId, billing: 'paid', expert: expert(), status: 'awaiting_deposit', payment: quote }),
        ),
      );
      await expect(api.askExpert('Q', 'Research', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({
        code: 'PAYMENT_NOT_ACCEPTED',
      });
    }
  });
  it('returns settlement payment data and an empty held-message result without a second request', async () => {
    const request = vi.fn(() =>
      Promise.resolve(
        json({
          callId,
          billing: 'paid',
          expert: expert(),
          status: 'open',
          payment: { ...quote, status: 'settling', depositSignature: tx },
          originalQuestion: 'Q',
          topic: 'Research',
          createdAt: new Date().toISOString(),
          messages: [],
        }),
      ),
    );
    const result = await createApi(request).getAnswer(callId);
    expect(result.messages).toEqual([]);
    expect(result.payment?.status).toBe('settling');
    expect(result.payment?.explorerUrl).toContain(tx);
    expect(request).toHaveBeenCalledOnce();
  });
  it('rejects concurrent paid asks before reserving another call', async () => {
    let finish: (() => void) | undefined;
    const request = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          finish = () => resolve(json({ callId, billing: 'paid', expert: expert(), status: 'open' }));
        }),
    );
    const api = createApi(request);
    const first = api.askExpert('Q', 'Research', { sessionId: quote.sessionId!, requestId });
    await expect(api.askExpert('Second Q', 'Research', { sessionId: quote.sessionId!, requestId })).rejects.toMatchObject({
      code: 'BUYER_CALL_IN_PROGRESS',
    });
    expect(request).toHaveBeenCalledOnce();
    finish!();
    await expect(first).rejects.toMatchObject({ code: 'PAYMENT_QUOTE_REQUIRED' });
  });
  it('preserves concurrent free calls when payments are disabled', async () => {
    const request = vi.fn(() =>
      Promise.resolve(json({ callId: randomUUID(), billing: 'free', expert: expert(), status: 'open' })),
    );
    const api = new HttpAskHumanApi({
      baseUrl: 'http://127.0.0.1:3000',
      fetchImplementation: request,
    });
    const result = await Promise.all([
      api.askExpert('Q1', 'Research', { sessionId: quote.sessionId!, requestId }),
      api.askExpert('Q2', 'Research', { sessionId: quote.sessionId!, requestId }),
    ]);
    expect(result).toHaveLength(2);
    expect(request).toHaveBeenCalledTimes(2);
  });
  it('returns a stable code for HTTP signing rejection without leaking unknown errors', () => {
    expect(
      publicToolError(new BuyerPaymentError('PAYMENT_SIGNER_UNAVAILABLE')).content[0]?.text,
    ).toContain('PAYMENT_SIGNER_UNAVAILABLE');
    expect(JSON.stringify(publicToolError(new Error('held SECRET answer')))).not.toContain(
      'SECRET',
    );
  });
});

describe('deposit confirmation commitment', () => {
  const statusRpc = (values: unknown[]) => {
    let index = 0;
    return {
      getSignatureStatuses: () => ({
        send: () =>
          Promise.resolve({
            value: [values[Math.min(index++, values.length - 1)]],
          }),
      }),
    } as unknown as SafeSolanaRpc;
  };
  it('waits past processed and accepts a successful confirmed deposit', async () => {
    const real = await vi.importActual<typeof TransactionModule>('../src/solana/transactions.js');
    await real.waitForCommitment(
      statusRpc([
        { err: null, confirmationStatus: 'processed' },
        { err: null, confirmationStatus: 'confirmed' },
      ]),
      tx,
      'confirmed',
      1500,
    );
  });
  it('never treats confirmed as finalized or missing error metadata as success', async () => {
    const real = await vi.importActual<typeof TransactionModule>('../src/solana/transactions.js');
    await expect(
      real.waitForCommitment(
        statusRpc([{ err: null, confirmationStatus: 'confirmed' }]),
        tx,
        'finalized',
        1,
      ),
    ).rejects.toThrow('not finalized');
    await expect(
      real.waitForCommitment(statusRpc([{ confirmationStatus: 'finalized' }]), tx, 'confirmed', 1),
    ).rejects.toThrow('not confirmed');
  });
  it('rejects an on-chain transaction error despite its reported commitment', async () => {
    const real = await vi.importActual<typeof TransactionModule>('../src/solana/transactions.js');
    await expect(
      real.waitForCommitment(
        statusRpc([
          { err: { InstructionError: [0, { Custom: 6013 }] }, confirmationStatus: 'finalized' },
        ]),
        tx,
        'confirmed',
      ),
    ).rejects.toThrow('failed');
  });
});
