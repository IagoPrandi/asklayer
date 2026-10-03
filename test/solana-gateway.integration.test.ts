import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
  address,
  generateKeyPairSigner,
  getProgramDerivedAddress,
  type KeyPairSigner,
  type Address,
} from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  AccountState,
  findAssociatedTokenPda,
  getMintEncoder,
  getTokenEncoder,
} from '@solana-program/token';
import { getTransferSolInstruction } from '@solana-program/system';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  SolanaEscrowGateway,
  callIdBytes,
} from '../src/payments/solana-gateway.js';
import { PaymentService, type RoundRow } from '../src/payments/service.js';
import { CallService } from '../src/services/call-service.js';
import { buildApp } from '../src/app.js';
import { PaymentWorker } from '../src/payments/worker.js';
import type { PaymentQuote } from '../src/payments/gateway.js';
import type { PaymentConfig } from '../src/payments/config.js';
import type { PaymentEvent } from '../src/payments/telemetry.js';
import type { ExpertMessenger } from '../src/telegram/client.js';
import {
  createSafeRpc,
  type SafeSolanaRpc,
  type SolanaScriptConfig,
} from '../src/solana/network.js';
import {
  configAddress,
  roundAddresses,
  chainTime,
} from '../src/solana/escrow-client.js';
import {
  prepareAndSimulateTransaction,
  sendPreparedTransaction,
} from '../src/solana/transactions.js';
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS as PROGRAM,
  getConfigEncoder,
  getOpenCallInstruction,
} from '../src/solana/generated/index.js';

// Explicit localnet suite: creates only ephemeral local-validator funds.
// No devnet key files, remote RPC or real Telegram API are used.
describe.skipIf(process.env.RUN_SOLANA_LOCAL_TESTS !== '1')(
  'real Solana gateway on an isolated local validator',
  () => {
    let pool: DatabasePool;
    let provisioningPool: DatabasePool;
    let databaseName: string;
    let databaseCreated = false;
    let rpc: SafeSolanaRpc;
    let network: SolanaScriptConfig;
    let gateway: SolanaEscrowGateway;
    let buyer: KeyPairSigner;
    let authority: KeyPairSigner;
    let mint: Address;
    let expert: Address;
    let fee: Address;
    let buyerToken: Address;
    let process_: ChildProcess;
    let directory: string;
    let linuxLedger: string;
    const events: PaymentEvent[] = [];
    const telemetry = (event: PaymentEvent) => {
      events.push(event);
    };
    const toLinux = (file: string) =>
      process.platform === 'win32'
        ? `/mnt/${file[0]!.toLowerCase()}${file.slice(2).replaceAll('\\', '/')}`
        : file;
    const shellQuote = (s: string) => `'${s.replaceAll("'", "'\\''")}'`;
    const config: PaymentConfig = {
      fundAmount: 5_000_000n,
      feeAmount: 500_000n,
      depositWindowMs: 20_000,
      responseTimeoutMs: 5_000,
      maxDispatchAttempts: 2,
      settleGraceMs: 300_000,
      maxSettleAttempts: 2,
      retryBackoffMs: 10,
    };

    beforeAll(async () => {
      const databaseUrl = process.env.TEST_DATABASE_URL;
      if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
        throw new Error('A _test database is required');
      provisioningPool = createPool(databaseUrl);
      databaseName = `askhuman_m4_${randomUUID().replaceAll('-', '')}_test`;
      if (!/^askhuman_m4_[a-f0-9]{32}_test$/.test(databaseName))
        throw new Error('Invalid disposable database name');
      await provisioningPool.query(`CREATE DATABASE "${databaseName}"`);
      databaseCreated = true;
      const isolatedUrl = new URL(databaseUrl);
      isolatedUrl.pathname = `/${databaseName}`;
      pool = createPool(isolatedUrl.toString());
      await runMigrations(pool);
      directory = await mkdtemp(path.join(tmpdir(), 'askhuman-m4-'));
      buyer = await generateKeyPairSigner();
      authority = await generateKeyPairSigner();
      mint = (await generateKeyPairSigner()).address;
      expert = (await generateKeyPairSigner()).address;
      fee = (await generateKeyPairSigner()).address;
      buyerToken = (
        await findAssociatedTokenPda({
          owner: buyer.address,
          mint,
          tokenProgram: TOKEN_PROGRAM_ADDRESS,
        })
      )[0];
      const [configPda, bump] = await getProgramDerivedAddress({
        programAddress: PROGRAM,
        seeds: ['config'],
      });
      const accounts: {
        pubkey: Address;
        owner: Address;
        data: Uint8Array | readonly number[];
        lamports?: number;
      }[] = [
        {
          pubkey: buyer.address,
          owner: address('11111111111111111111111111111111'),
          data: [],
          lamports: 10_000_000_000,
        },
        {
          pubkey: authority.address,
          owner: address('11111111111111111111111111111111'),
          data: [],
          lamports: 10_000_000_000,
        },
        {
          pubkey: configPda,
          owner: PROGRAM,
          data: Uint8Array.from(
            getConfigEncoder().encode({
              authority: authority.address,
              mint,
              feeRecipient: fee,
              bump,
            }),
          ),
        },
        {
          pubkey: mint,
          owner: TOKEN_PROGRAM_ADDRESS,
          data: Uint8Array.from(
            getMintEncoder().encode({
              mintAuthority: null,
              freezeAuthority: null,
              supply: 1_000_000_000n,
              decimals: 6,
              isInitialized: true,
            }),
          ),
        },
        {
          pubkey: buyerToken,
          owner: TOKEN_PROGRAM_ADDRESS,
          data: Uint8Array.from(
            getTokenEncoder().encode({
              mint,
              owner: buyer.address,
              amount: 1_000_000_000n,
              delegate: null,
              state: AccountState.Initialized,
              isNative: null,
              delegatedAmount: 0n,
              closeAuthority: null,
            }),
          ),
        },
      ];
      const args = [
        '--rpc-port',
        '18999',
        '--faucet-port',
        '19900',
        '--ticks-per-slot',
        '8',
        '--quiet',
        '--upgradeable-program',
        PROGRAM,
        toLinux(path.resolve('target/deploy/askhuman_escrow.so')),
        'none',
      ];
      for (let index = 0; index < accounts.length; index++) {
        const account = accounts[index]!;
        const file = path.join(directory, `account-${index}.json`);
        await writeFile(
          file,
          JSON.stringify({
            pubkey: account.pubkey,
            account: {
              lamports: account.lamports ?? 10_000_000,
              data: [Buffer.from(account.data).toString('base64'), 'base64'],
              owner: account.owner,
              executable: false,
              rentEpoch: 0,
            },
          }),
          'utf8',
        );
        args.push('--account', account.pubkey, toLinux(file));
      }
      linuxLedger =
        process.platform === 'win32'
          ? `/tmp/askhuman-m4-${randomUUID()}`
          : path.join(directory, 'ledger');
      args.push('--ledger', linuxLedger);
      const command = `echo $$ > ${shellQuote(toLinux(path.join(directory, 'validator.pid')))}; exec env NO_DNA=1 solana-test-validator ${args.map(shellQuote).join(' ')}`;
      process_ =
        process.platform === 'win32'
          ? spawn('wsl', ['-d', 'Ubuntu', '--', 'bash', '-lc', command], {
              windowsHide: true,
            })
          : spawn('bash', ['-lc', command]);
      let output = '';
      process_.stdout?.on('data', (chunk) => {
        output += String(chunk);
      });
      process_.stderr?.on('data', (chunk) => {
        output += String(chunk);
      });
      network = {
        cluster: 'localnet',
        rpcUrl: 'http://127.0.0.1:18999',
        keypairDirectory: directory,
      };
      rpc = createSafeRpc(network);
      let ready = false;
      for (let attempt = 0; attempt < 80; attempt++) {
        if (process_.exitCode !== null)
          throw new Error(`Validator exited: ${output}`);
        try {
          ready = (await rpc.getHealth().send()) === 'ok';
        } catch {
          /* startup is probed, never counted as ready */
        }
        if (ready) break;
        await delay(250);
      }
      if (!ready) throw new Error(`Validator did not start: ${output}`);
      // Health can become ready before a usable confirmed bank exists.
      while ((await rpc.getSlot({ commitment: 'finalized' }).send()) < 2n)
        await delay(100);
      expect(
        (
          await rpc
            .getBalance(buyer.address, { commitment: 'confirmed' })
            .send()
        ).value,
      ).toBe(10_000_000_000n);
      gateway = new SolanaEscrowGateway(
        rpc,
        network,
        authority,
        mint,
        fee,
        pool,
        telemetry,
      );
      await gateway.initialize();
    }, 90_000);

    afterAll(async () => {
      try {
        if (process_ && process_.exitCode === null) {
          const pid = (
            await readFile(path.join(directory, 'validator.pid'), 'utf8')
          ).trim();
          if (!/^\d+$/.test(pid)) throw new Error('Invalid validator PID');
          if (process.platform === 'win32')
            execFileSync('wsl', ['-d', 'Ubuntu', '--', 'kill', pid], {
              windowsHide: true,
            });
          else process_.kill('SIGTERM');
          await writeFile(
            path.join(directory, 'payment-events.json'),
            JSON.stringify(events, null, 2),
            'utf8',
          );
        }
      } finally {
        await pool?.end();
        try {
          if (databaseCreated) {
            await provisioningPool.query(`DROP DATABASE "${databaseName}"`);
          }
        } finally {
          await provisioningPool?.end();
        }
      }
    });

    async function quote(): Promise<PaymentQuote> {
      return {
        callId: randomUUID(),
        round: 1,
        buyerWallet: buyer.address,
        expertWallet: expert,
        fundAmount: config.fundAmount,
        feeAmount: config.feeAmount,
        deadline: new Date(Number((await chainTime(rpc)) + 30n) * 1000),
      };
    }
    async function deposit(
      q: PaymentQuote,
      overrides: Partial<PaymentQuote> = {},
    ) {
      const input = { ...q, ...overrides };
      const addresses = await roundAddresses(callIdBytes(q.callId), q.round);
      const instruction = getOpenCallInstruction({
        buyer,
        config: await configAddress(),
        mint,
        buyerToken,
        ...addresses,
        callId: callIdBytes(q.callId),
        round: q.round,
        fund: input.fundAmount,
        fee: input.feeAmount,
        deadline: BigInt(input.deadline.getTime() / 1000),
        experts: [address(input.expertWallet)],
      });
      return sendPreparedTransaction(
        rpc,
        await prepareAndSimulateTransaction(rpc, buyer, [instruction]),
      );
    }
    async function finalized(q: PaymentQuote, desired: 'settled' | 'refunded') {
      const escrow = await gateway.deriveEscrow(q);
      for (let step = 0; step < 80; step++) {
        const observation = await gateway.read(q, escrow);
        if (observation.status === desired && observation.finalized)
          return observation;
        await delay(200);
      }
      throw new Error(`Escrow did not finalize as ${desired}`);
    }

    it('verifies an actual deposit, simulates settlement, reconciles with a new gateway and checks finalized payouts', async () => {
      const q = await quote();
      const escrow = await gateway.deriveEscrow(q);
      expect(await gateway.read(q, escrow)).toEqual({ status: 'absent' });
      const receipt = await deposit(q);
      await gateway.verifyDeposit(q, escrow, receipt.signature);
      await expect(
        gateway.verifyDeposit(q, escrow, '1'.repeat(88)),
      ).rejects.toThrow('DEPOSIT_NOT_VERIFIED');
      expect(await gateway.read(q, escrow)).toEqual({ status: 'open' });
      await gateway.settle(q, escrow);
      const restarted = new SolanaEscrowGateway(
        rpc,
        network,
        authority,
        mint,
        fee,
        pool,
        telemetry,
      );
      await restarted.settle(q, escrow);
      const result = await finalized(q, 'settled');
      expect(result).toMatchObject({
        payouts: [{ wallet: expert, amount: config.fundAmount }],
        finalized: true,
      });
      expect(
        (
          await pool.query(
            'SELECT * FROM payment_submissions WHERE escrow_address = $1',
            [escrow],
          )
        ).rows,
      ).toHaveLength(1);
    }, 120_000);

    it('refunds a divergent actual deposit and never accepts a different PDA', async () => {
      const q = await quote();
      const escrow = await gateway.deriveEscrow(q);
      await deposit(q, {
        fundAmount: q.fundAmount - 1n,
        deadline: new Date(q.deadline.getTime() - 1000),
      });
      expect(await gateway.read(q, escrow)).toEqual({ status: 'divergent' });
      await expect(gateway.settle(q, escrow)).rejects.toThrow(
        'DEPOSIT_MISMATCH',
      );
      await expect(gateway.read(q, buyer.address)).rejects.toThrow(
        'ESCROW_IDENTITY_MISMATCH',
      );
      await gateway.refund(q, escrow);
      expect(await finalized(q, 'refunded')).toMatchObject({ finalized: true });
    }, 120_000);

    it('keeps a funded escrow open when authority has no SOL', async () => {
      const q = await quote();
      const escrow = await gateway.deriveEscrow(q);
      await deposit(q);
      const balance = (
        await rpc
          .getBalance(authority.address, { commitment: 'confirmed' })
          .send()
      ).value;
      await sendPreparedTransaction(
        rpc,
        await prepareAndSimulateTransaction(rpc, authority, [
          getTransferSolInstruction({
            source: authority,
            destination: buyer.address,
            amount: balance - 5_000n,
          }),
        ]),
      );
      try {
        expect(
          (
            await rpc
              .getBalance(authority.address, { commitment: 'confirmed' })
              .send()
          ).value,
        ).toBe(0n);
        await expect(gateway.settle(q, escrow)).rejects.toThrow(
          'AUTHORITY_SOL_INSUFFICIENT',
        );
        expect(await gateway.read(q, escrow)).toEqual({ status: 'open' });
      } finally {
        await sendPreparedTransaction(
          rpc,
          await prepareAndSimulateTransaction(rpc, buyer, [
            getTransferSolInstruction({
              source: buyer,
              destination: authority.address,
              amount: 1_000_000_000n,
            }),
          ]),
        );
      }
      await gateway.refund(q, escrow);
      await finalized(q, 'refunded');
    }, 120_000);

    it('reports RPC failure without leaking URLs and recovers a real expired transaction', async () => {
      const unavailable = new SolanaEscrowGateway(
        createSafeRpc({
          ...network,
          rpcUrl: 'http://127.0.0.1:18997?credential=SECRET',
        }),
        network,
        authority,
        mint,
        fee,
        pool,
      );
      const q = await quote();
      await expect(
        unavailable.read(q, await gateway.deriveEscrow(q)),
      ).rejects.toThrow('PAYMENT_READ_FAILED');
      const escrow = await gateway.deriveEscrow(q);
      await deposit(q);
      // A signed transaction from an old blockhash is actually simulated by RPC.
      const old = await prepareAndSimulateTransaction(rpc, authority, []);
      for (
        let step = 0;
        step < 300 &&
        (await rpc.getBlockHeight({ commitment: 'finalized' }).send()) <=
          old.lastValidBlockHeight;
        step++
      )
        await delay(200);
      expect(
        await rpc.getBlockHeight({ commitment: 'finalized' }).send(),
      ).toBeGreaterThan(old.lastValidBlockHeight);
      const expired = await rpc
        .simulateTransaction(old.wireTransaction, {
          encoding: 'base64',
          commitment: 'confirmed',
          sigVerify: true,
        })
        .send();
      expect(JSON.stringify(expired.value.err)).toContain('BlockhashNotFound');
      // Store an expired, never-submitted journal entry: recovery must discard it
      // only after finalized block height proves its validity window is over.
      await pool.query(
        `INSERT INTO payment_submissions (escrow_address,kind,signature,wire_transaction,last_valid_block_height)
      VALUES ($1,'settle',$2,$3,$4)`,
        [
          escrow,
          old.signature,
          old.wireTransaction,
          old.lastValidBlockHeight.toString(),
        ],
      );
      await gateway.settle(q, escrow);
      expect(await finalized(q, 'settled')).toMatchObject({ finalized: true });
    }, 120_000);

    it('drives HTTP → real deposit → held reply → scheduled settlement → released answer', async () => {
      await pool.query(
        'TRUNCATE telegram_updates, telegram_messages, messages, calls, experts CASCADE',
      );
      const deliveries: number[] = [];
      const messenger: ExpertMessenger = {
        sendMessage: async () => {
          const id = 500 + deliveries.length;
          deliveries.push(id);
          await Promise.resolve();
          return id;
        },
        sendNotice: async () => {
          await Promise.resolve();
        },
      };
      let now = new Date(Number(await chainTime(rpc)) * 1000);
      const baseline = Date.now();
      const payments = new PaymentService(
        pool,
        messenger,
        config,
        gateway,
        () => new Date(now.getTime() + Date.now() - baseline),
        telemetry,
      );
      const calls = new CallService(pool, messenger, payments);
      await pool.query(
        `INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('Local expert','Research',12345,$1)`,
        [expert],
      );
      const app = buildApp({
        pool,
        payments,
        telegram: { messenger, webhookSecret: 'localnet_webhook_secret' },
      });
      const worker = new PaymentWorker(payments, telemetry, 20);
      try {
        const created = await app.inject({
          method: 'POST',
          url: '/calls',
          payload: {
            question: 'Local integration?',
            topic: 'Research',
            buyerWallet: buyer.address,
          },
        });
        expect(created.statusCode).toBe(201);
        const body = created.json<{ callId: string }>();
        const row = (
          await pool.query<RoundRow>(
            'SELECT * FROM call_escrows WHERE call_id = $1',
            [body.callId],
          )
        ).rows[0]!;
        const q: PaymentQuote = {
          callId: row.call_id,
          round: row.round,
          buyerWallet: row.buyer_wallet,
          expertWallet: row.expert_wallet,
          fundAmount: BigInt(row.fund_amount),
          feeAmount: BigInt(row.fee_amount),
          deadline: row.deadline_at,
        };
        const receipt = await deposit(q);
        const response = await app.inject({
          method: 'POST',
          url: `/calls/${body.callId}/payment`,
          payload: { signature: receipt.signature },
        });
        expect(response.statusCode).toBe(200);
        expect(deliveries).toHaveLength(1);
        const deadline = (
          await pool.query<RoundRow>(
            'SELECT * FROM call_escrows WHERE call_id = $1',
            [body.callId],
          )
        ).rows[0]!.response_deadline_at!;
        now = new Date(deadline.getTime() - 1000);
        expect(
          await calls.recordTelegramReply({
            updateId: 55,
            telegramUserId: '12345',
            replyToMessageId: deliveries[0]!,
            content: 'Held local answer',
            receivedAt: now,
          }),
        ).toBe('accepted');
        expect((await calls.getCall(body.callId)).messages).toEqual([]);
        while ((await chainTime(rpc)) <= BigInt(q.deadline.getTime() / 1000))
          await delay(200);
        now = new Date(q.deadline.getTime() + 1000);
        worker.start();
        for (let step = 0; step < 100; step++) {
          const status = (await payments.getSummary(body.callId)).status;
          if (status === 'settled') break;
          await delay(200);
        }
        await worker.stop();
        expect((await payments.getSummary(body.callId)).status).toBe('settled');
        expect((await calls.getCall(body.callId)).messages[0]?.content).toBe(
          'Held local answer',
        );
        expect((await pool.query('SELECT * FROM payouts')).rows).toHaveLength(
          1,
        );
        expect(events.some((e) => e.stage === 'deposit_confirmed')).toBe(true);
        expect(events.some((e) => e.stage === 'settle_sent')).toBe(true);
        expect(events.some((e) => e.stage === 'settle_finalized')).toBe(true);
        expect(JSON.stringify(events)).not.toMatch(/Held local answer|SECRET/);
      } finally {
        await worker.stop();
        await app.close();
      }
    }, 120_000);
  },
);
