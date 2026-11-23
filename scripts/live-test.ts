import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { access, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { promisify } from 'node:util';
import { z } from 'zod';
import { fetchMaybeToken, findAssociatedTokenPda, TOKEN_PROGRAM_ADDRESS } from '@solana-program/token';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { loadConfig } from '../src/config.js';
import { consultationContextSchema } from '../src/consultations/schema.js';
import { SolanaBuyer, loadBuyerKeypair } from '../src/solana/buyer.js';
import { configAddress, readConfig } from '../src/solana/escrow-client.js';
import { TelegramClient } from '../src/telegram/client.js';
import { formatTokenAmount } from './solana/amount.js';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const EXPECTED_TOOLS = ['ask_expert', 'create_investigation', 'end_session', 'get_answer', 'get_answer_feedback', 'get_consultation_context', 'get_investigation', 'get_investigation_history', 'get_session', 'record_answer_feedback', 'share_answer_feedback', 'start_session', 'stop_responses', 'update_investigation', 'wait_for_answer'];

export function redact(text: string, env: NodeJS.ProcessEnv): string {
  for (const [name, value] of Object.entries(env)) {
    if (value && /TOKEN|SECRET|PASSWORD|DATABASE_URL|RPC_URL/.test(name)) {
      text = text.split(value).join('[REDACTED]');
      if (name.endsWith('_URL')) {
        let url: URL;
        try { url = new URL(value); } catch { continue; }
        let password: string;
        try { password = decodeURIComponent(url.password); } catch { password = url.password; }
        for (const secret of [url.password, password, ...url.searchParams.values()]) {
          if (secret) text = text.split(secret).join('[REDACTED]');
        }
      }
    }
  }
  return text;
}

export function validateLiveEnvironment(env: NodeJS.ProcessEnv) {
  const config = loadConfig(env);
  if (env.SOLANA_CLUSTER !== 'devnet' || !config.payments || !config.telegram) {
    throw new Error('Live testing requires devnet, PAYMENTS_ENABLED=true and both Telegram settings in .env.');
  }
  const database = new URL(config.databaseUrl);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(database.hostname)) {
    throw new Error('Live testing requires a loopback DATABASE_URL; remote databases are not modified.');
  }
  if (decodeURIComponent(database.pathname.slice(1)) !== env.POSTGRES_DB ||
      Number(database.port || 5432) !== Number(env.POSTGRES_PORT || 5432)) {
    throw new Error('DATABASE_URL must match POSTGRES_DB and POSTGRES_PORT for the local Compose database.');
  }
  const apiUrl = `http://127.0.0.1:${config.port}`;
  if (env.ASKHUMAN_API_URL && env.ASKHUMAN_API_URL.replace(/\/$/, '') !== apiUrl) {
    throw new Error(`ASKHUMAN_API_URL must be ${apiUrl} for this launcher.`);
  }
  return { ...config, host: '127.0.0.1', apiUrl };
}

export function updateMcpCwd(text: string, root: string): string {
  const section = /(^\[mcp_servers\.askhuman\]\r?\n)([\s\S]*?)(?=^\[|$(?![\s\S]))/m;
  const match = section.exec(text);
  if (!match || !/^cwd\s*=.*$/m.test(match[2]!)) {
    throw new Error('Missing askhuman cwd in .codex/config.toml. Restore the project MCP configuration.');
  }
  const body = match[2]!.replace(/^cwd\s*=.*$/m, `cwd = ${JSON.stringify(root.replaceAll('\\', '/'))}`);
  return text.slice(0, match.index) + match[1]! + body + text.slice(match.index + match[0].length);
}

export function webhookProxy(apiUrl: string, secret: string): Server {
  const expected = createHash('sha256').update(secret).digest();
  return createServer((req, res) => {
    const webhook = req.method === 'POST' && req.url === '/telegram/webhook';
    const payment = ['GET', 'POST', 'OPTIONS'].includes(req.method ?? '') &&
      /^\/identity-windows\/pay\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\?icon=1)?$/i.test(req.url ?? '');
    const checkout = req.method === 'GET' && (
      req.url === '/identity-windows/checkout.js' ||
      /^\/identity-windows\/checkout\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/status)?$/i.test(req.url ?? '')
    );
    if (!webhook && !payment && !checkout) {
      res.writeHead(404).end();
      return;
    }
    const provided = req.headers['x-telegram-bot-api-secret-token'];
    if (webhook && (typeof provided !== 'string' || !timingSafeEqual(expected, createHash('sha256').update(provided).digest()))) {
      res.writeHead(401).end();
      return;
    }
    const upstream = httpRequest(new URL(req.url!, apiUrl), {
      method: req.method, headers: req.headers, timeout: 10_000,
    }, reply => {
      res.writeHead(reply.statusCode ?? 502, reply.headers);
      reply.pipe(res);
    });
    upstream.on('timeout', () => upstream.destroy(new Error('Webhook upstream timed out')));
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    });
    req.on('aborted', () => upstream.destroy());
    req.on('error', () => upstream.destroy());
    req.pipe(upstream);
  });
}

export async function runLiveTest(args = process.argv.slice(2)) {
  if (args.some(arg => arg !== '--check')) throw new Error('Usage: npm run test:live [-- --check]');
  const checkOnly = args.includes('--check');
  process.chdir(ROOT);
  const config = validateLiveEnvironment(process.env);
  const env: NodeJS.ProcessEnv = { ...process.env, HOST: config.host, ASKHUMAN_API_URL: config.apiUrl };
  const children: ChildProcess[] = [];
  let proxy: Server | undefined;
  let stopping = false;
  let failRuntime: (error: Error) => void = () => {};
  const runtimeFailure = new Promise<never>((_, reject) => { failRuntime = reject; });
  // Observe failures immediately, including during startup, without swallowing them.
  void runtimeFailure.catch(() => {});
  const log = (message: string) => console.log(redact(message, env));
  const start = (command: string, args: string[], label: string) => {
    if (stopping) throw new Error('Startup interrupted.');
    const child = spawn(command, args, { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    child.on('error', () => failRuntime(new Error(`${label} could not start. Check its installation and PATH.`)));
    child.on('exit', code => { if (!stopping) failRuntime(new Error(`${label} exited (${code}).`)); });
    return child;
  };
  const run = (command: string, args: string[], label: string) => new Promise<void>((resolve, reject) => {
    if (stopping) { reject(new Error('Startup interrupted.')); return; }
    const child = spawn(command, args, { cwd: ROOT, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(child);
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`${label} timed out after two minutes.`));
    }, 120000);
    createInterface({ input: child.stdout }).on('line', log);
    createInterface({ input: child.stderr }).on('line', log);
    child.on('error', () => { clearTimeout(timer); reject(new Error(`${label} could not start. Check its installation and PATH.`)); });
    child.on('exit', code => { clearTimeout(timer); if (code === 0) resolve(); else reject(new Error(`${label} failed (${code}).`)); });
  });
  const healthy = async () => {
    let response: Response;
    try { response = await fetch(`${config.apiUrl}/health`, { signal: AbortSignal.timeout(3000) }); }
    catch (error) {
      if (error instanceof Error && (error.cause as { code?: string } | undefined)?.code === 'ECONNREFUSED') return false;
      throw new Error('API health check failed; check the local server and port.', { cause: error });
    }
    const payload: unknown = await response.json();
    if (!response.ok || !payload || typeof payload !== 'object' || !('status' in payload) || payload.status !== 'ok') {
      throw new Error('The API port is occupied by a service that is not a healthy AskHuman API.');
    }
    return true;
  };
  const verifyApi = async (buyer: SolanaBuyer) => {
    const response = await fetch(`${config.apiUrl}/consultation-context?buyerWallet=${buyer.wallet}`, { signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`Consultation context failed (HTTP ${response.status}).`);
    const context = consultationContextSchema.parse(await response.json());
    if (!context.paymentsEnabled || !context.budget || context.budget.totalAmount !== config.payments!.totalBudget.toString() ||
        context.pricing?.fundAmount !== config.payments!.fundAmount.toString() || context.pricing.feeAmount !== config.payments!.feeAmount.toString()) {
      throw new Error('The running API configuration differs from .env. Restart that API before using test:live.');
    }
    if (context.budget.reconciliationRequired || context.budget.overcommitted) throw new Error('Budget reconciliation is required before new paid work. Existing commitments were preserved.');
    if (context.timing?.responseWindowSeconds !== config.payments!.responseTimeoutMs / 1000 || context.timing.maxDispatchAttempts !== config.payments!.maxDispatchAttempts) {
      throw new Error('The running API response windows differ from .env. Restart that API before using test:live.');
    }
    log(`General budget: ${formatTokenAmount(BigInt(context.budget.availableAmount), 6)} test tokens available; ${formatTokenAmount(BigInt(context.budget.spentAmount), 6)} spent; ${formatTokenAmount(BigInt(context.budget.reservedAmount), 6)} reserved.`);
    if (BigInt(context.budget.availableAmount) < config.payments!.fundAmount + config.payments!.feeAmount) {
      log('No full round fits in the unused general allowance. Resume an existing session or explicitly review the local budget; startup never raises it.');
    }
    const ready = context.experts.filter(expert => expert.available && expert.paymentReady);
    if (ready.length === 0) log('Expert setup required: register in the specialist portal (/expert), link the number, then use /wallet <devnet-address> for paid answers or /charge off for free answers; existing experts may need to finish their pending call.');
    else log(`Available paid experts: ${ready.map(expert => `${expert.alias} (${expert.specialty})`).join(', ')}.`);
    return context;
  };
  const verifyMcp = async () => {
    const configured = z.object({ enabled: z.literal(true), transport: z.object({
      type: z.literal('stdio'), command: z.string(), args: z.array(z.string()), cwd: z.string(),
      env: z.record(z.string(), z.string()).nullable(),
    }) }).parse(JSON.parse((await promisify(execFile)('codex', ['mcp', 'get', 'askhuman', '--json'], {
      cwd: ROOT, env, windowsHide: true, timeout: 15000,
    })).stdout));
    if (!path.isAbsolute(configured.transport.cwd) || path.resolve(configured.transport.cwd) !== path.resolve(ROOT)) {
      throw new Error('Codex MCP cwd must be the absolute checkout path. Run test:live without --check to repair it.');
    }
    const client = new Client({ name: 'askhuman_live_preflight', version: '1.0.0' });
    const transport = new StdioClientTransport({ command: configured.transport.command, args: configured.transport.args, cwd: configured.transport.cwd, env: { ...Object.fromEntries(Object.entries(env).filter((entry): entry is [string, string] => entry[1] !== undefined)), ...configured.transport.env }, stderr: 'pipe' });
    try {
      const connection = client.connect(transport, { timeout: 60000 });
      if (transport.stderr) createInterface({ input: transport.stderr as Readable }).on('line', log);
      await connection;
      const tools = (await client.listTools()).tools.map(tool => tool.name).sort();
      if (JSON.stringify(tools) !== JSON.stringify(EXPECTED_TOOLS)) throw new Error('MCP tool catalog differs from the expected interaction tools. Rebuild the project.');
      log('MCP stdio: connected, eight tools verified.');
    } finally { await client.close(); }
  };
  const waitFor = async (operation: () => Promise<boolean>, label: string) => {
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (stopping) throw new Error('Startup interrupted.');
      if (await Promise.race([operation(), runtimeFailure, interrupted.then(() => { throw new Error('Startup interrupted.'); })])) return;
      await Promise.race([delay(1000), runtimeFailure, interrupted.then(() => { throw new Error('Startup interrupted.'); })]);
    }
    throw new Error(`${label} did not become ready within 60 seconds.`);
  };
  const stop = () => {
    stopping = true;
    for (const child of children) if (child.exitCode === null) child.kill();
    proxy?.closeAllConnections();
    proxy?.close();
  };
  let resolveInterrupt: () => void = () => {};
  const interrupted = new Promise<void>(resolve => { resolveInterrupt = resolve; });
  const interrupt = () => { stop(); resolveInterrupt(); };
  process.once('SIGINT', interrupt);
  process.once('SIGTERM', interrupt);
  try {
    log('Checking live devnet configuration and prerequisites...');
    await run('docker', ['compose', 'version'], 'Docker Compose');
    await run('cloudflared', ['--version'], 'cloudflared');
    await run('codex', ['--version'], 'Codex CLI');
    const buyer = await SolanaBuyer.create(env);
    const authority = await loadBuyerKeypair(env.SOLANA_AUTHORITY_KEYPAIR!);
    const chainConfig = await readConfig(buyer.rpc, await configAddress());
    if (chainConfig.authority !== authority.address) throw new Error('The authority key does not match the deployed Config.');
    const [ata] = await findAssociatedTokenPda({ owner: buyer.wallet, mint: buyer.config.mint, tokenProgram: TOKEN_PROGRAM_ADDRESS });
    const tokens = await fetchMaybeToken(buyer.rpc, ata, { commitment: 'finalized' });
    const buyerSol = (await buyer.rpc.getBalance(buyer.wallet).send()).value;
    const authoritySol = (await buyer.rpc.getBalance(authority.address).send()).value;
    if (!tokens.exists || tokens.programAddress !== TOKEN_PROGRAM_ADDRESS || tokens.data.owner !== buyer.wallet || tokens.data.mint !== buyer.config.mint || tokens.data.amount < config.payments!.fundAmount + config.payments!.feeAmount) {
      throw new Error('Buyer lacks the configured test tokens for one round. Fund the existing devnet wallet explicitly; no automatic bootstrap is performed.');
    }
    if (buyerSol === 0n || authoritySol === 0n) throw new Error('Buyer and authority both need devnet SOL for fees and account rent.');
    log(`Devnet verified. Buyer: ${formatTokenAmount(tokens.data.amount, 6)} test tokens, ${formatTokenAmount(buyerSol, 9)} SOL. Authority: ${formatTokenAmount(authoritySol, 9)} SOL. Actual fees/rent are checked before deposits.`);
    log(`Price per round: ${formatTokenAmount(config.payments!.fundAmount, 6)} test tokens + ${formatTokenAmount(config.payments!.feeAmount, 6)} platform fee. SOL costs are separate.`);
    if (checkOnly) {
      await access(path.join(ROOT, 'dist/mcp/stdio.js'));
      await verifyMcp();
      if (await healthy()) await verifyApi(buyer);
      else log('API is not running. Run npm run test:live to start the environment.');
      log('Preflight complete. No persistent services started, webhook changed or payment submitted.');
      return;
    }
    const configFile = path.join(ROOT, '.codex/config.toml');
    const original = await readFile(configFile, 'utf8');
    const updated = updateMcpCwd(original, ROOT);
    if (updated !== original) await writeFile(configFile, updated, 'utf8');
    log('Starting PostgreSQL and building the application...');
    await run('docker', ['compose', 'up', '-d', '--wait', 'postgres'], 'PostgreSQL');
    if (!process.env.npm_execpath) throw new Error('Run this launcher through npm run test:live.');
    await run(process.execPath, [process.env.npm_execpath, 'run', 'build'], 'Build');
    await run(process.execPath, ['--env-file=.env', '--import', 'tsx', 'src/db/migrate.ts'], 'Database migrations');
    await run(process.execPath, ['--env-file=.env', '--import', 'tsx', 'src/db/seed.ts'], 'Expert seed');
    if (!await healthy()) {
      const api = start(process.execPath, ['--env-file=.env', 'dist/server.js'], 'API');
      createInterface({ input: api.stdout }).on('line', log);
      createInterface({ input: api.stderr }).on('line', log);
      await waitFor(healthy, 'API');
    } else log('Reusing the existing API; its configuration will be verified.');
    await verifyApi(buyer);
    await verifyMcp();
    proxy = webhookProxy(config.apiUrl, config.telegram!.webhookSecret);
    await new Promise<void>((resolve, reject) => { proxy!.once('error', reject); proxy!.listen(0, '127.0.0.1', resolve); });
    proxy.on('error', () => failRuntime(new Error('Webhook proxy failed.')));
    const location = proxy.address();
    if (!location || typeof location === 'string') throw new Error('Webhook proxy did not obtain a local port.');
    const tunnel = start('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${location.port}`, '--no-autoupdate'], 'Cloudflare tunnel');
    let output = '';
    let publicUrl: string | undefined;
    const readTunnel = (chunk: Buffer) => {
      output = (output + chunk.toString()).slice(-8192);
      publicUrl ??= /https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/.exec(output)?.[0];
    };
    tunnel.stdout.on('data', readTunnel);
    tunnel.stderr.on('data', readTunnel);
    try { await waitFor(() => Promise.resolve(Boolean(publicUrl)), 'Cloudflare tunnel'); }
    catch (error) { log(output); throw error; }
    // Prove public ingress reaches this restricted proxy before replacing the webhook.
    await waitFor(async () => {
      try {
        const blocked = await fetch(`${publicUrl}/health`, { signal: AbortSignal.timeout(5000) });
        const webhook = await fetch(`${publicUrl}/telegram/webhook`, { method: 'POST', signal: AbortSignal.timeout(5000) });
        return blocked.status === 404 && webhook.status === 401;
      } catch { return false; } // Tunnel propagation is bounded by waitFor; never report readiness on failure.
    }, 'Public webhook route');
    const identityIngress = await fetch(`${config.apiUrl}/internal/identity-window-ingress`, {
      method: 'PUT', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': config.telegram!.webhookSecret },
      body: JSON.stringify({ origin: publicUrl }), signal: AbortSignal.timeout(5000),
    });
    if (!identityIngress.ok) throw new Error('The API could not configure the identity payment ingress. Rebuild and restart the API.');
    await new TelegramClient(config.telegram!.botToken).setWebhook(`${publicUrl}/telegram/webhook`, config.telegram!.webhookSecret);
    log(`Telegram webhook registered: ${publicUrl}/telegram/webhook`);
    log('Live environment ready. Keep this terminal open; open another terminal in this project and run codex.');
    log('In Codex, use /mcp, then ask for get_consultation_context before authorizing a paid session.');
    log('No test call or payment was created. Existing .env budgets and wallet identities were preserved.');
    await Promise.race([interrupted, runtimeFailure]);
  } finally {
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    stop();
    if (!checkOnly) log('Launcher services stopped; PostgreSQL and any reused API were preserved. Pending escrows are not refunded by stopping. Restart the API for financial recovery.');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void runLiveTest().catch(error => {
    console.error(redact(`Live test startup failed: ${error instanceof Error ? error.message : 'Unknown error'}`, process.env));
    process.exitCode = 1;
  });
}
