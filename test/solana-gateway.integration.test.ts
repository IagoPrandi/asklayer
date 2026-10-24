import { syntheticPrivacy, createTestPaymentService } from './helpers/privacy.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { z } from 'zod';
import {
  address,
  generateKeyPairSigner,
  getProgramDerivedAddress,
  type KeyPairSigner,
  type Address,
  writeKeyPairSigner,
  getTransactionDecoder,
  getCompiledTransactionMessageDecoder,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  signTransaction,
} from '@solana/kit';
import {
  TOKEN_PROGRAM_ADDRESS,
  AccountState,
  findAssociatedTokenPda,
  getMintEncoder,
  getTokenEncoder,
  getCreateAssociatedTokenIdempotentInstruction,
} from '@solana-program/token';
import { getTransferSolInstruction } from '@solana-program/system';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  SolanaEscrowGateway,
  callIdBytes,
} from '../src/payments/solana-gateway.js';
import { type RoundRow } from '../src/payments/service.js';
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
  DEVNET_GENESIS_HASH,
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
  EscrowStatus,
} from '../src/solana/generated/index.js';
import { SolanaBuyer } from '../src/solana/buyer.js';
import { readEscrow } from '../src/solana/escrow-client.js';
import { connectCodexMcp } from './helpers/codex-mcp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createAskHumanMcpServer } from '../src/mcp/server.js';
import { HttpAskHumanApi } from '../src/mcp/api-client.js';
import { SolanaIdentityWindowGateway } from '../src/identity-windows/solana-gateway.js';
import { IdentityWindowService } from '../src/identity-windows/service.js';
import type { PaymentRequestRow } from '../src/preferences/service.js';
import { waitForFinalized } from '../src/solana/transactions.js';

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
      totalBudget: 550_000_000n, budgetScope: 'test:local-solana',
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
      buyer = await generateKeyPairSigner(true);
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
    }, 30_000);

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

    // Test-only genesis proxy. All accounts and transactions remain on the local
    // validator; production's devnet-only buyer has no cluster bypass.
    async function buyerEnvironment(apiUrl: string, totalBudget: bigint) {
      const keyPath = path.join(directory, `mcp-buyer-${randomUUID()}.json`);
      await writeKeyPairSigner(buyer, keyPath);
      const proxy = createServer((request, response) => {
        const chunks: Buffer[] = [];
        request.on('data', (chunk: Buffer) => chunks.push(chunk));
        request.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          const payload = z.object({ id: z.union([z.string(), z.number()]), method: z.string() }).parse(JSON.parse(raw));
          if (payload.method === 'getGenesisHash') {
            response.writeHead(200, { 'content-type': 'application/json' });
            response.end(JSON.stringify({ jsonrpc: '2.0', id: payload.id, result: DEVNET_GENESIS_HASH }));
            return;
          }
          void fetch(network.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw })
            .then(async (result) => { response.writeHead(result.status, { 'content-type': 'application/json' }); response.end(await result.text()); })
            .catch(() => { response.writeHead(503); response.end(); });
        });
      });
      await new Promise<void>((resolve, reject) => {
        proxy.once('error', reject);
        proxy.listen(0, '127.0.0.1', resolve);
      });
      const bound = proxy.address();
      if (!bound || typeof bound === 'string') throw new Error('RPC test proxy did not start');
      return { proxy, keyPath, env: { ASKHUMAN_API_URL: apiUrl, PAYMENTS_ENABLED: 'true', SOLANA_CLUSTER: 'devnet',
        SOLANA_RPC_URL: `http://127.0.0.1:${bound.port}`, SOLANA_PROGRAM_ID: PROGRAM,
        SOLANA_TEST_MINT: mint, SOLANA_FEE_RECIPIENT: fee, SOLANA_BUYER_KEYPAIR: keyPath,
        ASKHUMAN_TOTAL_BUDGET: totalBudget.toString(), SOLANA_AUTHORITY_KEYPAIR: path.join(directory, 'does-not-exist.json'),
        SOLANA_KEYPAIR_DIR: directory } };
    }

    it('validates privacy M6 through Codex CLI: anonymous free, paid identity, mixed billing, expiry and a new window', async () => {
      await pool.query('TRUNCATE budget_accounts, consultation_sessions, budget_rounds, telegram_updates, telegram_messages, messages, calls, experts CASCADE');
      const deliveries: number[] = [];
      const notices: string[] = [];
      const logs: string[] = [];
      const messenger: ExpertMessenger = {
        sendMessage: () => { const id = 600 + deliveries.length; deliveries.push(id); return Promise.resolve(id); },
        sendNotice: (_user, content) => { notices.push(content); return Promise.resolve(); },
      };
      const liveConfig = { ...config, totalBudget: 11_000_000n, depositWindowMs: 60_000, responseTimeoutMs: 60_000 };
      const payments = createTestPaymentService(pool, messenger, liveConfig, gateway, undefined, telemetry);
      let identityNow = new Date();
      const windows = new IdentityWindowService(pool, messenger,
        { price: 1_000_000n, periodSeconds: 60, requestTtlSeconds: 600, publicUrl: 'https://local-test.example', cluster: 'localnet' },
        new SolanaIdentityWindowGateway(rpc), telemetry, () => identityNow);
      const app = buildApp({ privacy: syntheticPrivacy, pool, payments, identityWindows: windows, clock: () => identityNow,
        telegram: { messenger, webhookSecret: 'm6-local-secret' },
        logger: { level: 'info', redact: [], stream: { write(line) { logs.push(line); } } } });
      // Provision one fixture only; all subsequent state changes use authenticated
      // webhook commands, wallet transactions and production service operations.
      const { id: expertId, alias } = (await pool.query<{ id: string; alias: string }>(
        "INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('Protected M6 Specialist','M6 Research',66101,$1) RETURNING id,alias",
        [buyer.address])).rows[0]!;
      const apiUrl = await app.listen({ port: 0, host: '127.0.0.1' });
      const { proxy, env } = await buyerEnvironment(apiUrl, liveConfig.totalBudget);
      let codex: Awaited<ReturnType<typeof connectCodexMcp>> | undefined;
      let updateId = 661000;
      const webhook = async (text: string, replyTo?: number) => {
        const response = await app.inject({ method: 'POST', url: '/telegram/webhook',
          headers: { 'x-telegram-bot-api-secret-token': 'm6-local-secret' }, payload: {
            update_id: ++updateId, message: { message_id: updateId, from: { id: 66101 },
              chat: { id: 66101, type: 'private' }, text,
              ...(replyTo === undefined ? {} : { reply_to_message: { message_id: replyTo } }) },
          } });
        expect(response.statusCode).toBe(200);
      };
      const call = async (tool: string, args: Record<string, unknown> = {}) => {
        if (!codex) throw new Error('Codex is not connected');
        const result = await codex.callTool(tool, args);
        expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
        // Verify both serialized MCP surfaces, including optional field omission.
        const text = z.object({ type: z.literal('text'), text: z.string() }).parse(result.content[0]).text;
        expect(JSON.parse(text.slice(text.indexOf('\n\n') + 2))).toEqual(result.structuredContent);
        return result;
      };
      const hidden = (result: unknown) => {
        expect(JSON.stringify(result)).not.toMatch(/Protected M6 Specialist|m6-contact@example\.com|telegramUserId|telegram_user_id|identity_window|windowExpiresAt/);
      };
      const counts = async () => (await pool.query<{ escrows: number; budgets: number; payouts: number; dispatches: number }>(
        `SELECT (SELECT count(*)::int FROM call_escrows) escrows,
                (SELECT count(*)::int FROM budget_rounds) budgets,
                (SELECT count(*)::int FROM payouts) payouts,
                (SELECT count(*)::int FROM payment_dispatches) dispatches`)).rows[0]!;
      const [feeToken] = await findAssociatedTokenPda({ owner: fee, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
      await sendPreparedTransaction(rpc, await prepareAndSimulateTransaction(rpc, buyer, [
        getCreateAssociatedTokenIdempotentInstruction({ payer: buyer, owner: fee, mint, ata: feeToken }),
      ]));
      const balances = async () => ({
        payer: (await rpc.getTokenAccountBalance(buyerToken, { commitment: 'finalized' }).send()).value.amount,
        recipient: (await rpc.getTokenAccountBalance(feeToken, { commitment: 'finalized' }).send()).value.amount,
      });
      const buyWindow = async () => {
        await webhook('/unlock');
        const request = (await pool.query<PaymentRequestRow>(
          "SELECT * FROM expert_identity_payment_requests WHERE expert_id=$1 AND status='pending'", [expertId])).rows[0]!;
        const response = await app.inject({ method: 'POST', url: `/identity-windows/pay/${request.id}`, payload: { account: buyer.address } });
        expect(response.statusCode).toBe(200);
        const { transaction } = z.object({ transaction: z.string() }).parse(response.json());
        const before = await balances();
        const signed = await signTransaction([buyer.keyPair], getTransactionDecoder().decode(Buffer.from(transaction, 'base64')));
        const signature = getSignatureFromTransaction(signed);
        await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
        await waitForFinalized(rpc, signature);
        await windows.runBatch();
        const credited = await windows.confirm(request.id);
        expect(credited).toMatchObject({ status: 'credited', effect: 'already_credited' });
        if (credited.status !== 'credited') throw new Error('Identity purchase was not credited');
        const after = await balances();
        expect(BigInt(before.payer) - BigInt(after.payer)).toBe(1_000_000n);
        expect(BigInt(after.recipient) - BigInt(before.recipient)).toBe(1_000_000n);
        return { requestId: request.id, signature, windowId: credited.windowId, expiresAt: credited.windowExpiresAt.toISOString(), before, after };
      };
      const evidence: Record<string, unknown> = { cluster: 'isolated localnet', transport: 'actual Codex CLI app-server to production MCP stdio', syntheticTelegram: true, injectedIdentityClock: true, expertId, alias };
      try {
        codex = await connectCodexMcp(env);
        await webhook('/charge off');
        await webhook('/contact m6-contact@example.com');
        await webhook('/identity name');
        expect(notices.at(-1)).toContain('/unlock');
        const context = await call('get_consultation_context');
        expect(context.structuredContent).toMatchObject({ experts: [{ id: expertId, alias, identity: 'hidden', billing: { mode: 'free' }, paymentReady: null }] });
        hidden(context);
        const initial = await call('ask_expert', { question: 'Anonymous free baseline', topic: 'M6 Research', expertId });
        const baselineId = z.object({ callId: z.string() }).parse(initial.structuredContent).callId;
        expect(initial.structuredContent).toMatchObject({ status: 'open', billing: 'free', expert: { identity: 'hidden' } });
        hidden(initial);
        await webhook('Free baseline answer', deliveries[0]);
        const baseline = await call('get_answer', { callId: baselineId });
        expect(baseline.structuredContent).toMatchObject({ messages: [{ billing: 'free', content: 'Free baseline answer' }] });
        hidden(baseline);
        expect(await counts()).toEqual({ escrows: 0, budgets: 0, payouts: 0, dispatches: 0 });
        await call('stop_responses', { callId: baselineId });
        const firstWindow = await buyWindow();
        evidence.firstWindow = firstWindow;
        expect((await call('get_consultation_context')).structuredContent).toMatchObject({ experts: [{ identity: 'name_and_contact', name: 'Protected M6 Specialist', contact: 'm6-contact@example.com' }] });
        await webhook('/identity name');
        const nameOnly = await call('get_consultation_context');
        expect(nameOnly.structuredContent).toMatchObject({ experts: [{ identity: 'name', name: 'Protected M6 Specialist' }] });
        expect(JSON.stringify(nameOnly)).not.toContain('m6-contact@example.com');
        await webhook('/charge on');
        const session = await call('start_session', { requestId: randomUUID(), objective: 'M6 mixed billing', budgetAmount: '11000000', maxWaitSeconds: 3600 });
        const sessionId = z.object({ sessionId: z.string() }).parse(session.structuredContent).sessionId;
        const created = await call('ask_expert', { sessionId, requestId: randomUUID(), question: 'Paid initial question', topic: 'M6 Research', expertId });
        const callId = z.object({ callId: z.string() }).parse(created.structuredContent).callId;
        await webhook('/identity hidden');
        hidden(await call('get_consultation_context'));
        await webhook('/identity name_and_contact', deliveries[1]);
        expect((await call('get_answer', { callId })).structuredContent).toMatchObject({ expert: { identity: 'name_and_contact', contact: 'm6-contact@example.com' } });
        const receipts: { round: number; escrow: string; depositSignature: string; settleSignature: string | null }[] = [];
        const settle = async (result: Awaited<ReturnType<typeof call>>, round: number, prompt: number) => {
          const { payment } = z.object({ payment: z.object({ round: z.number(), escrow: z.string(), depositSignature: z.string() }) }).parse(result.structuredContent);
          expect(payment.round).toBe(round);
          await webhook(`Paid answer ${round}`, prompt);
          const held = await call('get_answer', { callId });
          expect(held.structuredContent).toMatchObject({ messages: [], payment: { round, status: 'settling' } });
          expect(JSON.stringify(held)).not.toContain(`Paid answer ${round}`);
          await payments.advance(callId);
          const summary = await payments.getSummary(callId);
          await finalized({ callId, round, buyerWallet: buyer.address, expertWallet: buyer.address,
            fundAmount: liveConfig.fundAmount, feeAmount: liveConfig.feeAmount, deadline: new Date(summary.deadlineAt) }, 'settled');
          await payments.advance(callId);
          const released = await call('get_answer', { callId });
          expect(released.structuredContent).toMatchObject({ messages: [{ billing: 'paid', round, content: `Paid answer ${round}` }], payment: { round, status: 'settled' } });
          receipts.push({ ...payment, settleSignature: (await payments.getSummary(callId)).settleSignature });
        };
        await settle(created, 1, deliveries[1]!);
        await webhook('/charge off', deliveries[1]);
        const budgetBefore = (await call('get_session', { sessionId })).structuredContent;
        const balanceBefore = await balances();
        const free = await call('send_followup', { callId, message: 'Free middle question' });
        expect(free.structuredContent).toMatchObject({ billing: 'free', status: 'open' });
        expect(free.structuredContent).not.toHaveProperty('payment');
        await webhook('Free middle answer', deliveries[2]);
        const freeAnswer = await call('get_answer', { callId });
        expect(freeAnswer.structuredContent).toMatchObject({ billing: 'free', messages: [{ billing: 'free', content: 'Free middle answer' }] });
        expect(freeAnswer.structuredContent).not.toHaveProperty('payment');
        expect(z.object({ messages: z.array(z.record(z.string(), z.unknown())) }).parse(freeAnswer.structuredContent).messages[0]).not.toHaveProperty('round');
        expect((await pool.query("SELECT release_status FROM messages WHERE content='Free middle answer'")).rows).toEqual([{ release_status: 'not_required' }]);
        expect(await counts()).toEqual({ escrows: 1, budgets: 1, payouts: 1, dispatches: 1 });
        expect((await call('get_session', { sessionId })).structuredContent).toEqual(budgetBefore);
        expect(await balances()).toEqual(balanceBefore);
        const freeBalanceAfter = await balances();
        await webhook('/charge default', deliveries[2]);
        const paidAgain = await call('send_followup', { callId, sessionId, requestId: randomUUID(), message: 'Paid final question' });
        await settle(paidAgain, 2, deliveries[3]!);
        expect(receipts[0]!.escrow).not.toBe(receipts[1]!.escrow);
        expect(receipts[0]!.depositSignature).not.toBe(receipts[1]!.depositSignature);
        expect(receipts[0]!.settleSignature).not.toBe(receipts[1]!.settleSignature);
        expect(await counts()).toEqual({ escrows: 2, budgets: 2, payouts: 2, dispatches: 2 });
        expect((await call('get_session', { sessionId })).structuredContent).toMatchObject({ spentAmount: '11000000', reservedAmount: '0', general: { spentAmount: '11000000', reservedAmount: '0' } });
        evidence.mixed = { callId, sessionId, receipts, freeBalanceBefore: balanceBefore, freeBalanceAfter };
        // At the exact boundary reads hide identity while the worker is stopped.
        identityNow = new Date(firstWindow.expiresAt);
        hidden(await call('get_consultation_context'));
        hidden(await call('get_answer', { callId }));
        const http = await app.inject({ url: `/calls/${callId}` });
        expect(http.statusCode).toBe(200); hidden(http.json());
        const expiredState = (await pool.query<{ identity_window_id: string | null }>('SELECT identity_window_id FROM experts WHERE id=$1', [expertId])).rows[0];
        expect(expiredState).toEqual({ identity_window_id: firstWindow.windowId });
        await webhook('/settings'); // Lazy materialization without an expiry worker.
        expect((await pool.query('SELECT identity_disclosure,identity_window_id FROM experts WHERE id=$1', [expertId])).rows[0])
          .toEqual({ identity_disclosure: 'hidden', identity_window_id: null });
        expect((await pool.query('SELECT identity_override FROM calls WHERE id=$1', [callId])).rows[0]).toEqual({ identity_override: null });
        await webhook('/identity name', deliveries[3]);
        expect(notices.at(-1)).toContain('/unlock');
        const nextWindow = await buyWindow();
        expect(nextWindow.windowId).not.toBe(firstWindow.windowId);
        evidence.nextWindow = nextWindow;
        // New purchase applies D7; old per-call choices never return.
        expect((await call('get_answer', { callId })).structuredContent).toMatchObject({ expert: { identity: 'name_and_contact', contact: 'm6-contact@example.com' } });
        await webhook('/identity name', deliveries[3]);
        expect((await call('get_answer', { callId })).structuredContent).toMatchObject({ expert: { identity: 'name' } });
        const events = (await pool.query<{ setting: string; new_value: string; origin: string; call_id: string | null; payment_request_id: string | null; window_id: string | null }>(
          'SELECT setting,new_value,origin,call_id,payment_request_id,window_id FROM expert_preference_events WHERE expert_id=$1 ORDER BY created_at,id', [expertId])).rows;
        expect(events.filter(event => event.new_value === 'started')).toHaveLength(2);
        expect(events.filter(event => event.new_value === 'expired')).toHaveLength(1);
        expect(JSON.stringify(events)).not.toContain('m6-contact@example.com');
        // update_id is an allowed audit correlation ID; a numeric prefix within
        // it is not the specialist's distinct Telegram ID.
        expect(logs.join('')).not.toMatch(/Protected M6 Specialist|m6-contact@example\.com|:66101[,}]|"66101"|telegramUserId|telegram_user_id|m6-local-secret/);
        await call('stop_responses', { callId });
        await call('end_session', { sessionId });
        evidence.audit = events;
        const output = path.join(directory, 'privacy-m6-evidence.json');
        await writeFile(output, JSON.stringify(evidence, null, 2), 'utf8');
        console.log(`Privacy M6 local evidence: ${output}`);
      } finally {
        await codex?.close();
        await app.close();
        await new Promise<void>((resolve, reject) => proxy.close(error => error ? reject(error) : resolve()));
      }
    }, 180_000);

    it('buys an identity window end to end, rejects a wallet payment and abandons an issued transaction without moving tokens', async () => {
      const [feeToken] = await findAssociatedTokenPda({ owner: fee, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
      await sendPreparedTransaction(rpc, await prepareAndSimulateTransaction(rpc, buyer, [
        getCreateAssociatedTokenIdempotentInstruction({ payer: buyer, owner: fee, mint, ata: feeToken }),
      ]));
      const balance = async () => ({
        payerTokens: (await rpc.getTokenAccountBalance(buyerToken, { commitment: 'finalized' }).send()).value.amount,
        recipientTokens: (await rpc.getTokenAccountBalance(feeToken, { commitment: 'finalized' }).send()).value.amount,
        payerLamports: String((await rpc.getBalance(buyer.address, { commitment: 'finalized' }).send()).value),
      });
      const messenger: ExpertMessenger = { sendMessage: () => Promise.resolve(1), sendNotice: () => Promise.resolve() };
      const identityGateway = new SolanaIdentityWindowGateway(rpc);
      let clock = new Date();
      const windows = new IdentityWindowService(pool, messenger, { price: 1000000n, periodSeconds: 60, requestTtlSeconds: 600, publicUrl: 'https://local-test.example' }, identityGateway, telemetry, () => clock);
      const app = buildApp({ privacy: syntheticPrivacy, pool, identityWindows: windows, telegram: { messenger, webhookSecret: 'local-identity-secret' } });
      let next = 99000;
      const create = async (user: number) => {
        await pool.query("INSERT INTO experts (name,specialty,telegram_user_id,wallet_address) VALUES ('Hidden local specialist','Identity Test',$1,$2)", [user, buyer.address]);
        const result = await app.inject({ method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': 'local-identity-secret' }, payload: {
          update_id: ++next, message: { message_id: 1, from: { id: user }, chat: { id: user, type: 'private' }, text: '/unlock' },
        } });
        expect(result.statusCode).toBe(200);
        return (await pool.query<PaymentRequestRow>("SELECT r.* FROM expert_identity_payment_requests r JOIN experts e ON e.id=r.expert_id WHERE e.telegram_user_id=$1 AND r.status='pending'", [user])).rows[0]!;
      };
      const deliver = async (request: PaymentRequestRow) => {
        const url = `/identity-windows/pay/${request.id}`;
        expect((await app.inject({ url })).statusCode).toBe(200);
        const response = await app.inject({ method: 'POST', url, payload: { account: buyer.address } });
        expect(response.statusCode).toBe(200);
        const data = z.object({ transaction: z.string() }).parse(response.json());
        expect(z.object({ transaction: z.string() }).parse((await app.inject({ method: 'POST', url, payload: { account: buyer.address } })).json()).transaction).toBe(data.transaction);
        return data.transaction;
      };
      const evidence: Record<string, unknown> = { cluster: 'isolated localnet', payer: buyer.address, mint, recipient: fee };
      try {
        const bought = await create(99101);
        const before = await balance(); const unsigned = await deliver(bought);
        expect(await balance()).toEqual(before); // Backend builds/simulates; it never signs.
        const tx = getTransactionDecoder().decode(Buffer.from(unsigned, 'base64'));
        const decoded = getCompiledTransactionMessageDecoder().decode(tx.messageBytes);
        if (decoded.version !== 'legacy') throw new Error('Expected legacy Solana Pay transaction');
        expect(decoded.instructions).toHaveLength(3); // Fixed budget, zero priority price, one transfer.
        const signed = await signTransaction([buyer.keyPair], tx);
        const signature = getSignatureFromTransaction(signed);
        const wire = getBase64EncodedWireTransaction(signed);
        await rpc.sendTransaction(wire, { encoding: 'base64', preflightCommitment: 'confirmed' }).send();
        await waitForFinalized(rpc, signature);
        await windows.runBatch();
        expect((await pool.query('SELECT status,signature FROM expert_identity_payment_requests WHERE id=$1', [bought.id])).rows[0]).toEqual({ status: 'credited', signature });
        expect(await windows.confirm(bought.id)).toMatchObject({ status: 'credited', effect: 'already_credited' });
        const after = await balance();
        expect(BigInt(before.payerTokens)-BigInt(after.payerTokens)).toBe(1000000n);
        expect(BigInt(after.recipientTokens)-BigInt(before.recipientTokens)).toBe(1000000n);
        evidence.purchase = { requestId: bought.id, signature, before, after };

        const refused = await create(99102); const refusalBefore = await balance();
        await deliver(refused); // Wallet declines signing/submission.
        await windows.runBatch();
        expect((await pool.query<{ identity_window_id: string | null }>('SELECT identity_window_id FROM experts WHERE id=$1', [refused.expert_id])).rows[0]!.identity_window_id).toBeNull();
        expect(await balance()).toEqual(refusalBefore);
        evidence.refused = { requestId: refused.id, signature: null, before: refusalBefore, after: await balance() };

        const simulationBefore = await balance();
        const failingSimulation = new IdentityWindowService(pool, messenger,
          { price: 2000000000n, periodSeconds: 60, requestTtlSeconds: 600, publicUrl: 'https://local-test.example' }, identityGateway);
        const simulationRequest = await failingSimulation.preferences.createPaymentRequest(refused.expert_id, {
          reference: (await generateKeyPairSigner()).address, mint, destinationOwner: fee,
          amount: 2000000000n, periodSeconds: 60, requestTtlSeconds: 600,
        });
        // Use a separate expert, because /unlock must keep the existing pending terms.
        const simulationExpert = (await pool.query<{ id: string }>(
          "INSERT INTO experts (name,specialty,telegram_user_id,wallet_address) VALUES ('Simulation test','Identity Test',99104,$1) RETURNING id", [buyer.address])).rows[0]!;
        const unaffordable = await failingSimulation.preferences.createPaymentRequest(simulationExpert.id, {
          reference: (await generateKeyPairSigner()).address, mint, destinationOwner: fee,
          amount: 2000000000n, periodSeconds: 60, requestTtlSeconds: 600,
        });
        expect(simulationRequest.id).toBe(refused.id);
        await expect(failingSimulation.transaction(unaffordable.id, buyer.address)).rejects.toThrow('IDENTITY_SIMULATION_FAILED');
        expect((await pool.query<{ tx_message: string | null }>('SELECT tx_message FROM expert_identity_payment_requests WHERE id=$1', [unaffordable.id])).rows[0]!.tx_message).toBeNull();
        expect(await balance()).toEqual(simulationBefore);
        evidence.simulationRejected = { requestId: unaffordable.id, signature: null, before: simulationBefore, after: await balance() };

        const rpcBefore = await balance();
        const unavailableRpc = new IdentityWindowService(pool, messenger, { price: 1000000n, periodSeconds: 60, requestTtlSeconds: 600 },
          new SolanaIdentityWindowGateway(createSafeRpc({ ...network, rpcUrl: 'http://127.0.0.1:1' })));
        await expect(unavailableRpc.confirm(refused.id)).rejects.toThrow('could not be verified');
        expect(await balance()).toEqual(rpcBefore);
        evidence.rpcUnavailable = { requestId: refused.id, signature: null, before: rpcBefore, after: await balance() };

        const abandoned = await create(99103); const abandonBefore = await balance();
        await deliver(abandoned);
        clock = new Date(clock.getTime()+601000);
        expect(await windows.confirm(abandoned.id)).toEqual({ status: 'pending' });
        const stored = (await pool.query<PaymentRequestRow>('SELECT * FROM expert_identity_payment_requests WHERE id=$1', [abandoned.id])).rows[0]!;
        const deadline = Date.now()+90000;
        while (!await identityGateway.isBlockhashExpired(stored.tx_last_valid_block_height!)) {
          if (Date.now()>deadline) throw new Error('Local blockhash did not expire');
          await delay(500);
        }
        await windows.runBatch();
        expect((await pool.query<{ status: string }>('SELECT status FROM expert_identity_payment_requests WHERE id=$1', [abandoned.id])).rows[0]!.status).toBe('expired');
        expect((await pool.query<{ identity_window_id: string | null }>('SELECT identity_window_id FROM experts WHERE id=$1', [abandoned.expert_id])).rows[0]!.identity_window_id).toBeNull();
        expect(await balance()).toEqual(abandonBefore);
        evidence.abandoned = { requestId: abandoned.id, signature: null, before: abandonBefore, after: await balance() };
        const output = path.join(directory, 'identity-window-evidence.json');
        await writeFile(output, JSON.stringify(evidence, null, 2), 'utf8');
        console.log(`Identity window local evidence: ${output}\n${JSON.stringify(evidence)}`);
      } finally { await app.close(); }
    }, 150000);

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
      ).rejects.toThrow('RPC_UNAVAILABLE');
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
        'TRUNCATE budget_accounts, consultation_sessions, budget_rounds, telegram_updates, telegram_messages, messages, calls, experts CASCADE',
      );
      const deliveries: number[] = [];
      const notices: string[] = [];
      const questions: string[] = [];
      const messenger: ExpertMessenger = {
        sendMessage: async (_user, content) => {
          const id = 500 + deliveries.length;
          deliveries.push(id);
          questions.push(content);
          await Promise.resolve();
          return id;
        },
        sendNotice: async (_user, content) => {
          notices.push(content);
          await Promise.resolve();
        },
      };
      let now = new Date(Number(await chainTime(rpc)) * 1000);
      const baseline = Date.now();
      const payments = createTestPaymentService(
        pool,
        messenger,
        config,
        gateway,
        () => new Date(now.getTime() + Date.now() - baseline),
        telemetry,
      );
      const calls = new CallService(pool, messenger, payments);
      await pool.query(
        `INSERT INTO experts(name,specialty,telegram_user_id) VALUES ('Local expert','Research',12345)`,
      );
      const app = buildApp({ privacy: syntheticPrivacy,
        pool,
        payments,
        telegram: { messenger, webhookSecret: 'localnet_webhook_secret' },
      });
      const worker = new PaymentWorker(payments, telemetry, 20);
      try {
        const registered = await app.inject({
          method: 'POST', url: '/telegram/webhook',
          headers: { 'x-telegram-bot-api-secret-token': 'localnet_webhook_secret' },
          payload: { update_id: 54, message: { message_id: 54, from: { id: 12345 }, chat: { id: 12345, type: 'private' }, text: `/wallet ${expert}` } },
        });
        expect(registered.statusCode).toBe(200);
        expect(notices).toHaveLength(1);
        expect(notices[0]).toContain(`Wallet saved: ${expert}`);
        const created = await app.inject({
          method: 'POST',
          url: '/calls',
          payload: {
            question: 'Local integration?',
            topic: 'Research',
            buyerWallet: buyer.address, sessionId: (await payments.consultations.start({ buyerWallet: buyer.address, requestId: randomUUID(), objective: 'Local integration', budgetAmount: '550000000', maxWaitSeconds: 86400 })).sessionId, requestId: randomUUID(),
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
        expect(questions[0]).toContain('Reward: 5.000000 test tokens');
        expect(questions[0]).toContain('Reply in 5s (1/2)');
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
        expect(notices).toHaveLength(1);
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
        expect(notices).toHaveLength(2);
        expect(notices[1]).toContain('Payment finalized: 5.000000 test tokens');
        expect(notices[1]).toContain(`Transaction (localnet): ${(await payments.getSummary(body.callId)).settleSignature}`);
        expect(notices[1]).not.toContain('explorer.solana.com');
        expect(notices[1]).not.toContain('Held local answer');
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

    it('settles two paid MCP rounds with independent real escrows and finalized payouts', async () => {
      await pool.query('TRUNCATE budget_accounts, consultation_sessions, budget_rounds, telegram_updates, telegram_messages, messages, calls, experts CASCADE');
      const deliveries: number[] = [];
      const messenger: ExpertMessenger = {
        sendMessage: async () => { const id = 900 + deliveries.length; deliveries.push(id); await Promise.resolve(); return id; },
        sendNotice: async () => { await Promise.resolve(); },
      };
      const liveConfig = { ...config, totalBudget: 11_000_000n, depositWindowMs: 60_000, responseTimeoutMs: 60_000 };
      const payments = createTestPaymentService(pool, messenger, liveConfig, gateway, () => new Date(), telemetry);
      const calls = new CallService(pool, messenger, payments);
      await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('M7 expert','Research',12345,$1)`, [expert]);
      const app = buildApp({ privacy: syntheticPrivacy, pool, payments, telegram: { messenger, webhookSecret: 'localnet_webhook_secret' } });
      const baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
      const signer = new SolanaBuyer(rpc, { network, keypairPath: path.join(directory, 'unused-m7.json'), mint, feeRecipient: fee, totalBudget: 11_000_000n }, buyer);
      await signer.initialize();
      const server = createAskHumanMcpServer(new HttpAskHumanApi({ baseUrl, buyer: signer }));
      const client = new Client({ name: 'm7-real-rounds', version: '1.0.0' });
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const evidence: { round: number; escrow: string; depositSignature: string; settleSignature: string | null }[] = [];
      try {
        await server.connect(serverTransport);
        await client.connect(clientTransport);
        let sessionId = (await payments.consultations.start({ buyerWallet: buyer.address, requestId: randomUUID(), objective: 'Local MCP rounds', budgetAmount: '5500000', maxWaitSeconds: 86400 })).sessionId;
        const created = await client.callTool({ name: 'ask_expert', arguments: { sessionId, requestId: randomUUID(), question: 'First paid question', topic: 'Research' } });
        expect(created.isError).not.toBe(true);
        const callId = z.object({ callId: z.string() }).parse(created.structuredContent).callId;
        for (const round of [1, 2]) {
          if (round === 2) {
            const ended = await client.callTool({ name: 'end_session', arguments: { sessionId } });
            expect(ended.structuredContent).toMatchObject({ general: { spentAmount: '5500000', availableAmount: '5500000' } });
            const resumed = await client.callTool({ name: 'start_session', arguments: { requestId: randomUUID(), objective: 'Clarify the initial answer', budgetAmount: '5500000', maxWaitSeconds: 3600 } });
            expect(resumed.isError).not.toBe(true);
            sessionId = z.object({ sessionId: z.string().uuid() }).parse(resumed.structuredContent).sessionId;
          }
          const result = round === 1 ? created : await client.callTool({ name: 'send_followup', arguments: { callId, sessionId, requestId: randomUUID(), message: 'Second paid question' } });
          expect(result.isError).not.toBe(true);
          const paid = z.object({ payment: z.object({ round: z.number(), escrow: z.string(), depositSignature: z.string() }) }).parse(result.structuredContent);
          expect(paid.payment.round).toBe(round);
          expect(JSON.stringify(result.content)).toContain(paid.payment.depositSignature);
          expect(deliveries).toHaveLength(round);
          if (round === 2) {
            expect(await calls.recordTelegramReply({ updateId: 90, telegramUserId: '12345', replyToMessageId: deliveries[0]!, content: 'Old-round answer', receivedAt: new Date() })).toBe('ignored_payment_round');
          }
          await calls.recordTelegramReply({ updateId: 90 + round, telegramUserId: '12345', replyToMessageId: deliveries[round - 1]!, content: `Held M7 answer ${round}`, receivedAt: new Date() });
          const held = await client.callTool({ name: 'get_answer', arguments: { callId } });
          expect(held.structuredContent).toMatchObject({ messages: [], payment: { round, status: 'settling' } });
          expect(JSON.stringify(held)).not.toContain(`Held M7 answer ${round}`);
          await payments.advance(callId);
          const summary = await payments.getSummary(callId);
          await finalized({ callId, round, buyerWallet: buyer.address, expertWallet: expert, fundAmount: liveConfig.fundAmount, feeAmount: liveConfig.feeAmount, deadline: new Date(summary.deadlineAt) }, 'settled');
          await payments.advance(callId);
          const released = await client.callTool({ name: 'get_answer', arguments: { callId } });
          expect(released.structuredContent).toMatchObject({ messages: [{ round, content: `Held M7 answer ${round}`, replyTo: { kind: round === 1 ? 'initial_question' : 'follow_up' } }], payment: { round, status: 'settled' } });
          const settled = await payments.getSummary(callId);
          evidence.push({ ...paid.payment, settleSignature: settled.settleSignature });
        }
        expect(evidence[0]!.escrow).not.toBe(evidence[1]!.escrow);
        expect(evidence[0]!.depositSignature).not.toBe(evidence[1]!.depositSignature);
        expect(evidence[0]!.settleSignature).not.toBe(evidence[1]!.settleSignature);
        expect((await pool.query('SELECT * FROM payouts')).rowCount).toBe(2);
        expect((await payments.consultations.get(sessionId)).general.spentAmount).toBe('11000000');
        const exhausted = await client.callTool({ name: 'ask_expert', arguments: { sessionId, requestId: randomUUID(), question: 'Unauthorized third round', topic: 'Research' } });
        expect(exhausted.isError).toBe(true);
        expect(JSON.stringify(exhausted)).toContain('SESSION_BUDGET_EXCEEDED');
        expect(deliveries).toHaveLength(2);
        await client.callTool({ name: 'end_session', arguments: { sessionId } });
        const over = await client.callTool({ name: 'start_session', arguments: { requestId: randomUUID(), objective: 'Another session', budgetAmount: '5500000', maxWaitSeconds: 3600 } });
        expect(over.isError).toBe(true);
        expect(JSON.stringify(over)).toContain('GENERAL_BUDGET_EXCEEDED');
        await writeFile(path.join(directory, 'm7-evidence.json'), JSON.stringify(evidence, null, 2), 'utf8');
      } finally {
        await client.close();
        await server.close();
        await app.close();
      }
    }, 120_000);

    it('signs paid deposits through stdio and Codex CLI, holds answers, and refunds with only the buyer', async () => {
      await pool.query('TRUNCATE budget_accounts, consultation_sessions, budget_rounds, telegram_updates, telegram_messages, messages, calls, experts CASCADE');
      const deliveries: number[] = [];
      const messenger: ExpertMessenger = {
        sendMessage: async () => { const id = 800 + deliveries.length; deliveries.push(id); await Promise.resolve(); return id; },
        sendNotice: async () => { await Promise.resolve(); },
      };
      const liveConfig = { ...config, depositWindowMs: 60_000, responseTimeoutMs: 60_000 };
      const payments = createTestPaymentService(pool, messenger, liveConfig, gateway, () => new Date(), telemetry);
      const calls = new CallService(pool, messenger, payments);
      await pool.query(`INSERT INTO experts(name,specialty,telegram_user_id,wallet_address) VALUES ('MCP expert','Research',12345,$1)`, [expert]);
      const app = buildApp({ privacy: syntheticPrivacy, pool, payments, telegram: { messenger, webhookSecret: 'localnet_webhook_secret' } });
      const apiUrl = await app.listen({ port: 0, host: '127.0.0.1' });
      const { proxy, keyPath, env } = await buyerEnvironment(apiUrl, config.totalBudget);
      const transport = new StdioClientTransport({ command: process.execPath,
        args: ['dist/mcp/stdio.js'], cwd: process.cwd(), env, stderr: 'pipe' });
      const client = new Client({ name: 'm5-real-payment-test', version: '1.0.0' });
      let codex: Awaited<ReturnType<typeof connectCodexMcp>> | undefined;
      try {
        await client.connect(transport);
        const sessionId = (await payments.consultations.start({ buyerWallet: buyer.address, requestId: randomUUID(), objective: 'Stdio and Codex rounds', budgetAmount: '550000000', maxWaitSeconds: 86400 })).sessionId;
        const summary = z.object({ callId: z.string(), payment: z.object({ escrow: z.string(), depositSignature: z.string() }) });
        const created = await client.callTool({ name: 'ask_expert', arguments: { sessionId, requestId: randomUUID(), question: 'MCP paid question', topic: 'Research' } });
        expect(created.isError).not.toBe(true);
        const paid = summary.parse(created.structuredContent);
        expect(JSON.stringify(created.content)).toContain(paid.payment.depositSignature);
        expect(deliveries).toHaveLength(1);
        expect((await payments.getSummary(paid.callId)).depositSignature).toBe(paid.payment.depositSignature);
        expect(await calls.recordTelegramReply({ updateId: 71, telegramUserId: '12345',
          replyToMessageId: deliveries[0]!, content: 'Held MCP answer', receivedAt: new Date() })).toBe('accepted');
        const held = await client.callTool({ name: 'get_answer', arguments: { callId: paid.callId } });
        expect(held.structuredContent).toMatchObject({ payment: { status: 'settling' }, messages: [] });
        expect(JSON.stringify(held)).not.toContain('Held MCP answer');
        await payments.advance(paid.callId);
        await finalized({ callId: paid.callId, round: 1, buyerWallet: buyer.address, expertWallet: expert,
          fundAmount: liveConfig.fundAmount, feeAmount: liveConfig.feeAmount,
          deadline: new Date((await payments.getSummary(paid.callId)).deadlineAt) }, 'settled');
        await payments.advance(paid.callId);
        const released = await client.callTool({ name: 'get_answer', arguments: { callId: paid.callId } });
        expect(released.structuredContent).toMatchObject({ payment: { status: 'settled' }, messages: [{ content: 'Held MCP answer' }] });
        expect(JSON.stringify(released.content)).toContain('Held MCP answer');
        const followup = await client.callTool({ name: 'send_followup', arguments: { callId: paid.callId, sessionId, requestId: randomUUID(), message: 'Follow-up' } });
        expect(followup.isError).not.toBe(true);
        const followupPayment = z.object({ payment: z.object({ round: z.literal(2), escrow: z.string(), depositSignature: z.string() }) }).parse(followup.structuredContent);
        expect(followupPayment.payment.escrow).not.toBe(paid.payment.escrow);
        expect(deliveries).toHaveLength(2);
        await calls.recordTelegramReply({ updateId: 73, telegramUserId: '12345', replyToMessageId: deliveries[1]!, content: 'Held stdio follow-up', receivedAt: new Date() });
        await payments.advance(paid.callId);
        const followupSummary = await payments.getSummary(paid.callId);
        await finalized({ callId: paid.callId, round: 2, buyerWallet: buyer.address, expertWallet: expert,
          fundAmount: liveConfig.fundAmount, feeAmount: liveConfig.feeAmount,
          deadline: new Date(followupSummary.deadlineAt) }, 'settled');
        await payments.advance(paid.callId);
        expect((await client.callTool({ name: 'get_answer', arguments: { callId: paid.callId } })).structuredContent)
          .toMatchObject({ messages: [{ content: 'Held stdio follow-up' }], payment: { round: 2, status: 'settled' } });

        // Codex's actual CLI loads the project's stdio configuration and invokes tools
        // directly through app-server. No model turn, delegation or private key at backend.
        codex = await connectCodexMcp(env);
        const codexCall = await codex.callTool('ask_expert', { sessionId, requestId: randomUUID(), question: 'Codex paid question', topic: 'Research' });
        expect(codexCall.isError).not.toBe(true);
        const second = summary.parse(codexCall.structuredContent);
        expect(deliveries).toHaveLength(3);
        await calls.recordTelegramReply({ updateId: 72, telegramUserId: '12345', replyToMessageId: deliveries[2]!,
          content: 'Codex held answer', receivedAt: new Date() });
        const codexHeld = await codex.callTool('get_answer', { callId: second.callId });
        expect(codexHeld.structuredContent).toMatchObject({ payment: { status: 'settling' }, messages: [] });
        expect(JSON.stringify(codexHeld)).not.toContain('Codex held answer');
        await payments.advance(second.callId);
        const secondSummary = await payments.getSummary(second.callId);
        await finalized({ callId: second.callId, round: 1, buyerWallet: buyer.address, expertWallet: expert,
          fundAmount: liveConfig.fundAmount, feeAmount: liveConfig.feeAmount,
          deadline: new Date(secondSummary.deadlineAt) }, 'settled');
        await payments.advance(second.callId);
        expect((await codex.callTool('get_answer', { callId: second.callId })).structuredContent)
          .toMatchObject({ messages: [{ content: 'Codex held answer' }], payment: { status: 'settled' } });
        await codex.close(); codex = undefined;
        await client.close();
        await app.close(); // Subsequent refund has no running backend.

        const q = await quote();
        const refundQuote = { ...q, deadline: new Date(Number(await chainTime(rpc) + 2n) * 1000) };
        await deposit(refundQuote);
        const escrow = address(await gateway.deriveEscrow(refundQuote));
        const localBuyer = new SolanaBuyer(rpc, { network, keypairPath: keyPath, mint, feeRecipient: fee, totalBudget: 550_000_000n }, buyer);
        await localBuyer.initialize();
        await expect(localBuyer.prepareRefund(escrow)).rejects.toThrow('REFUND_TOO_EARLY');
        while ((await chainTime(rpc)) <= BigInt(refundQuote.deadline.getTime() / 1000) + 300n) await delay(1000);
        const result = await localBuyer.executeRefund(escrow);
        expect(result.refundedAmount).toBe('5500000');
        const refundTx = await rpc.getTransaction(result.signature, { commitment: 'finalized', encoding: 'json', maxSupportedTransactionVersion: 0 }).send();
        expect(refundTx?.transaction.message.header.numRequiredSignatures).toBe(1);
        expect(refundTx?.transaction.message.accountKeys[0]).toBe(buyer.address);
        expect((await readEscrow(rpc, escrow)).status).toBe(EscrowStatus.Refunded);
        await writeFile(path.join(directory, 'm5-evidence.json'), JSON.stringify({
          stdio: paid, codex: second, refund: result, buyerOnlyRefund: true, backendStoppedBeforeRefund: true,
        }, null, 2), 'utf8');
      } finally {
        await codex?.close();
        await client.close();
        await app.close();
        await new Promise<void>((resolve, reject) => proxy.close((error) => error ? reject(error) : resolve()));
      }
    }, 480_000);
  },
);
