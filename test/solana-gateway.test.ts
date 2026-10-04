import { beforeEach, describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import {
  address,
  generateKeyPairSigner,
  getBase58Decoder,
  type KeyPairSigner,
} from '@solana/kit';
import {
  AccountState,
  TOKEN_PROGRAM_ADDRESS,
  getTokenEncoder,
} from '@solana-program/token';
import {
  SolanaEscrowGateway,
  callIdBytes,
} from '../src/payments/solana-gateway.js';
import type { PaymentQuote } from '../src/payments/gateway.js';
import type { DatabasePool } from '../src/db/pool.js';
import type { SafeSolanaRpc } from '../src/solana/network.js';
import { roundAddresses } from '../src/solana/escrow-client.js';
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS as PROGRAM,
  getEscrowEncoder,
  EscrowStatus,
  OPEN_CALL_DISCRIMINATOR,
  type EscrowArgs,
} from '../src/solana/generated/index.js';

describe('Solana account trust boundary', () => {
  let quote: PaymentQuote;
  let signer: KeyPairSigner;
  let gateway: SolanaEscrowGateway;
  let escrowAddress: string;
  let state: EscrowArgs;
  let escrowOwner: string;
  let vaultOwner: string;
  let vaultMint: string;
  let tokenOwner: string;
  let tokenAmount: bigint;
  let tokenState: AccountState;
  let delegate: string | null;
  let invalidDiscriminator: boolean;
  let truncated: boolean;
  const accountInfo = vi.fn();
  const transactionInfo = vi.fn();
  const publicKey = address('11111111111111111111111111111112');
  const other = address('11111111111111111111111111111113');
  beforeEach(async () => {
    signer = await generateKeyPairSigner();
    quote = {
      callId: randomUUID(),
      round: 1,
      buyerWallet: signer.address,
      expertWallet: other,
      fundAmount: 5n,
      feeAmount: 1n,
      deadline: new Date('2026-10-03T12:00:00Z'),
    };
    const addresses = await roundAddresses(callIdBytes(quote.callId), 1);
    escrowAddress = addresses.escrow;
    state = {
      buyer: signer.address,
      mint: publicKey,
      callId: callIdBytes(quote.callId),
      round: 1,
      fund: 5n,
      fee: 1n,
      deadline: 1791028800n,
      experts: [other],
      status: EscrowStatus.Open,
      payouts: [0n, 0n, 0n],
      feePaid: 0n,
      refundedAmount: 0n,
      closedAt: 0n,
      bump: 1,
      vaultBump: 1,
    };
    state.deadline = BigInt(quote.deadline.getTime() / 1000);
    escrowOwner = PROGRAM;
    vaultOwner = TOKEN_PROGRAM_ADDRESS;
    vaultMint = publicKey;
    tokenOwner = escrowAddress;
    tokenAmount = 6n;
    tokenState = AccountState.Initialized;
    delegate = null;
    invalidDiscriminator = false;
    truncated = false;
    accountInfo.mockReset();
    transactionInfo.mockReset();
    accountInfo.mockImplementation(() => ({
      send: () => {
        const bytes = Buffer.alloc(267);
        bytes.set(getEscrowEncoder().encode(state));
        if (invalidDiscriminator) bytes[0] = 0;
        const vault = getTokenEncoder().encode({
          mint: address(vaultMint),
          owner: address(tokenOwner),
          amount: tokenAmount,
          delegate: delegate === null ? null : address(delegate),
          state: tokenState,
          isNative: null,
          delegatedAmount: 0n,
          closeAuthority: null,
        });
        return Promise.resolve({
          context: { slot: 1n },
          value: [
            {
              owner: escrowOwner,
              executable: false,
              data: [
                (truncated ? bytes.subarray(0, 150) : bytes).toString('base64'),
                'base64',
              ],
            },
            {
              owner: vaultOwner,
              executable: false,
              data: [Buffer.from(vault).toString('base64'), 'base64'],
            },
          ],
        });
      },
    }));
    // Raw RPC test double supplies account bytes, not domain payment observations.
    const rpc = {
      getMultipleAccounts: accountInfo,
      getTransaction: transactionInfo,
    } as unknown as SafeSolanaRpc;
    gateway = new SolanaEscrowGateway(
      rpc,
      {
        cluster: 'localnet',
        rpcUrl: 'http://127.0.0.1:8899',
        keypairDirectory: 'unused',
      },
      signer,
      publicKey,
      other,
      {} as DatabasePool,
    );
  });

  it('verifies the canonical escrow and vault and permits refundable surplus', async () => {
    expect(await gateway.read(quote, escrowAddress)).toEqual({
      status: 'open',
    });
    tokenAmount = 9n;
    expect(await gateway.read(quote, escrowAddress)).toEqual({
      status: 'open',
    });
  });
  it.each(['owner', 'discriminator', 'length'])(
    'rejects invalid escrow %s',
    async (kind) => {
      if (kind === 'owner') escrowOwner = TOKEN_PROGRAM_ADDRESS;
      if (kind === 'discriminator') invalidDiscriminator = true;
      if (kind === 'length') truncated = true;
      await expect(gateway.read(quote, escrowAddress)).rejects.toThrow(
        'ESCROW_ACCOUNT_INVALID',
      );
    },
  );
  it.each(['buyer', 'mint', 'call', 'round'])(
    'rejects substituted escrow identity: %s',
    async (kind) => {
      if (kind === 'buyer') state.buyer = other;
      if (kind === 'mint') state.mint = other;
      if (kind === 'call') state.callId = callIdBytes(randomUUID());
      if (kind === 'round') state.round = 2;
      await expect(gateway.read(quote, escrowAddress)).rejects.toThrow(
        'ESCROW_IDENTITY_MISMATCH',
      );
    },
  );
  it.each(['fund', 'fee', 'deadline', 'expert', 'balance'])(
    'reports refundable divergent terms: %s',
    async (kind) => {
      if (kind === 'fund') state.fund = 4n;
      if (kind === 'fee') state.fee = 0n;
      if (kind === 'deadline')
        state.deadline = BigInt(quote.deadline.getTime() / 1000) - 1n;
      if (kind === 'expert') state.experts = [signer.address];
      if (kind === 'balance') tokenAmount = 5n;
      expect(await gateway.read(quote, escrowAddress)).toEqual({
        status: 'divergent',
      });
    },
  );
  it.each(['program', 'owner', 'mint', 'frozen', 'delegate'])(
    'rejects unsafe vault %s',
    async (kind) => {
      if (kind === 'program') vaultOwner = PROGRAM;
      if (kind === 'owner') tokenOwner = signer.address;
      if (kind === 'mint') vaultMint = other;
      if (kind === 'frozen') tokenState = AccountState.Frozen;
      if (kind === 'delegate') delegate = signer.address;
      await expect(gateway.read(quote, escrowAddress)).rejects.toThrow(
        'VAULT_INVALID',
      );
    },
  );
  it('never interpolates an RPC exception into an error', async () => {
    accountInfo.mockImplementation(() => ({
      send: () =>
        Promise.reject(new Error('http://credential@rpc/?secret=PRIVATE')),
    }));
    await expect(gateway.read(quote, escrowAddress)).rejects.toThrow(
      /^PAYMENT_READ_FAILED$/,
    );
  });
  it('rejects non-UUID call IDs', () => {
    expect(() => callIdBytes('invalid')).toThrow('CALL_ID_INVALID');
  });
  it('rejects a deposit signature that mentions the escrow only as an extra account', async () => {
    const instructions = [
      {
        programIdIndex: 1,
        accounts: [0, 0, 2, 3],
        data: getBase58Decoder().decode(OPEN_CALL_DISCRIMINATOR),
      },
    ];
    transactionInfo.mockImplementation(() => ({
      send: () =>
        Promise.resolve({
          meta: { err: null },
          transaction: {
            message: {
              accountKeys: [
                signer.address,
                PROGRAM,
                other,
                address(escrowAddress),
              ],
              header: { numRequiredSignatures: 1 },
              instructions,
            },
          },
        }),
    }));
    await expect(
      gateway.verifyDeposit(quote, escrowAddress, '1'.repeat(64)),
    ).rejects.toThrow('DEPOSIT_NOT_VERIFIED');
    instructions[0]!.accounts[2] = 3;
    await expect(
      gateway.verifyDeposit(quote, escrowAddress, '1'.repeat(64)),
    ).resolves.toBeUndefined();
  });
});
