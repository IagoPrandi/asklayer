import { isAddress } from '@solana/kit';
import { DEVNET_GENESIS_HASH } from '../../solana/network.js';
import { commandSchema, quoteDigest, receiptSchema, type FinancialCommand, type FinancialReceipt } from './schema.js';
import { FinancialError } from './providers.js';

export interface SandboxContractConfig {
  network: 'devnet';
  genesisHash: string;
  mint: string;
  program: string;
}

/** Offline contract harness only. No durable journal, SDK, signing or runtime integration.
 * E0/M3 must implement persistent claims and reconciliation before using real adapters. */
export class OfflineContractBoundary {
  private readonly requests = new Map<string, { digest: string; result: Promise<FinancialReceipt> }>();
  private readonly config: SandboxContractConfig;

  constructor(config: SandboxContractConfig, private readonly now = () => Date.now()) {
    if (config.network !== 'devnet' || config.genesisHash !== DEVNET_GENESIS_HASH)
      throw new FinancialError('NETWORK_MISMATCH');
    if (!isAddress(config.mint) || !isAddress(config.program))
      throw new FinancialError('INVALID_PAYLOAD');
    this.config = { ...config };
  }

  execute(input: unknown,
    handler: (command: FinancialCommand, signal: AbortSignal) => Promise<unknown>,
    timeoutMs = 1000): Promise<FinancialReceipt> {
    const parsed = commandSchema.safeParse(input);
    if (!parsed.success) return Promise.reject(new FinancialError('INVALID_PAYLOAD'));
    const command = parsed.data;
    if (command.network !== this.config.network || command.genesis_hash !== this.config.genesisHash)
      return Promise.reject(new FinancialError('NETWORK_MISMATCH'));
    if (('token' in command && command.token.mint !== this.config.mint)
      || ('program' in command && command.program !== this.config.program))
      return Promise.reject(new FinancialError('ASSET_MISMATCH'));
    const { quote_digest: suppliedDigest, ...terms } = command;
    if (quoteDigest(terms) !== suppliedDigest)
      return Promise.reject(new FinancialError('DIGEST_MISMATCH'));
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000)
      return Promise.reject(new FinancialError('INVALID_PAYLOAD'));
    // Boundary instance belongs to exactly one adapter/environment. One key cannot
    // switch operation, even under concurrent requests or after expiry/timeout.
    const key = `${command.wallet_owner_id}:${command.request_id}`;
    const previous = this.requests.get(key);
    if (previous) return previous.digest === suppliedDigest ? previous.result.then(value => structuredClone(value))
      : Promise.reject(new FinancialError('IDEMPOTENCY_CONFLICT'));
    if (Date.parse(command.expires_at) <= this.now())
      return Promise.reject(new FinancialError('QUOTE_EXPIRED'));
    if ('deadline' in command && Date.parse(command.deadline) <= Date.parse(command.expires_at))
      return Promise.reject(new FinancialError('INVALID_PAYLOAD'));
    if ('fee_amount' in command && BigInt(command.token.amount) + BigInt(command.fee_amount) > 9_223_372_036_854_775_807n)
      return Promise.reject(new FinancialError('INVALID_PAYLOAD'));
    if (command.operation === 'refund' && (command.refund_wallet !== command.buyer_wallet
      || BigInt(command.refund_amount) > BigInt(command.token.amount) + BigInt(command.fee_amount)))
      return Promise.reject(new FinancialError('INVALID_PAYLOAD'));
    const result = this.invoke(command, handler, timeoutMs);
    this.requests.set(key, { digest: suppliedDigest, result });
    return result.then(value => structuredClone(value));
  }

  private async invoke(command: FinancialCommand,
    handler: (command: FinancialCommand, signal: AbortSignal) => Promise<unknown>,
    timeoutMs: number): Promise<FinancialReceipt> {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const raw = await Promise.race([
        // Defer invocation until the idempotency claim has been installed.
        Promise.resolve().then(() => handler(structuredClone(command), abort.signal)),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            abort.abort();
            reject(new FinancialError('TIMEOUT'));
          }, timeoutMs);
        }),
      ]);
      const parsed = receiptSchema.safeParse(raw);
      if (!parsed.success || parsed.data.request_id !== command.request_id
        || parsed.data.operation !== command.operation)
        throw new FinancialError('INVALID_PROVIDER_RESPONSE');
      return parsed.data;
    } catch (error) {
      if (error instanceof FinancialError) throw error;
      throw new FinancialError('PROVIDER_UNAVAILABLE');
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
}
