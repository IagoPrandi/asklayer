import { describe, expect, it } from 'vitest';

import { formatTokenAmount, parseTokenAmount } from '../scripts/solana/amount.js';
import { formatRpcError } from '../scripts/solana/transactions.js';

import {
  assertPathOutsideRepository,
  assertSafeSolanaRpc,
  describeRpcEndpoint,
  DEVNET_GENESIS_HASH,
  loadSolanaScriptConfig,
  type SolanaScriptConfig,
} from '../scripts/solana/config.js';

describe('RPC error serialization', () => {
  it('preserves SDK bigint instruction and custom error codes', () => {
    expect(formatRpcError({ InstructionError: [0n, { Custom: 6013n }] }))
      .toBe('{"InstructionError":[0,{"Custom":6013}]}');
    expect(formatRpcError({ large: 9007199254740993n }))
      .toBe('{"large":"9007199254740993"}');
  });
});

describe('Solana script network guard', () => {
  it('accepts devnet only when the RPC reports the devnet genesis hash', async () => {
    const config = loadSolanaScriptConfig({
      SOLANA_CLUSTER: 'devnet',
      SOLANA_RPC_URL: 'https://rpc.example.test',
    });

    await expect(assertSafeSolanaRpc(
      { getGenesisHash: () => ({ send: () => Promise.resolve(DEVNET_GENESIS_HASH) }) },
      config,
    )).resolves.toBe(DEVNET_GENESIS_HASH);
  });

  it('rejects mainnet configuration before connecting', () => {
    expect(() => loadSolanaScriptConfig({
      SOLANA_CLUSTER: 'mainnet-beta',
      SOLANA_RPC_URL: 'https://api.mainnet-beta.solana.com',
    })).toThrow(/Mainnet and testnet are forbidden/);
  });

  it('rejects an RPC that claims to be devnet but reports another genesis hash', async () => {
    const config = loadSolanaScriptConfig({
      SOLANA_CLUSTER: 'devnet',
      SOLANA_RPC_URL: 'https://rpc.example.test',
    });

    await expect(assertSafeSolanaRpc(
      { getGenesisHash: () => ({ send: () => Promise.resolve('unexpected-genesis') }) },
      config,
    )).rejects.toThrow(/RPC is not Solana devnet/);
  });

  it('requires localnet RPCs to use a loopback address', () => {
    expect(() => loadSolanaScriptConfig({
      SOLANA_CLUSTER: 'localnet',
      SOLANA_RPC_URL: 'http://192.168.1.10:8899',
    })).toThrow(/loopback/);
  });

  it('rejects key storage inside the repository', () => {
    expect(() => loadSolanaScriptConfig({
      SOLANA_CLUSTER: 'devnet',
      SOLANA_RPC_URL: 'https://rpc.example.test',
      SOLANA_KEYPAIR_DIR: '.solana-keys',
    })).toThrow(/outside the repository/);
  });

  it('rejects overridden private output paths inside the repository', () => {
    expect(() => assertPathOutsideRepository('direct-transfer-result.json', 'metrics'))
      .toThrow(/outside the repository/);
  });

  it('rejects a public cluster genesis hash from a localnet endpoint', async () => {
    const config: SolanaScriptConfig = {
      cluster: 'localnet',
      rpcUrl: 'http://127.0.0.1:8899',
      keypairDirectory: 'ignored',
    };

    await expect(assertSafeSolanaRpc(
      { getGenesisHash: () => ({ send: () => Promise.resolve(DEVNET_GENESIS_HASH) }) },
      config,
    )).rejects.toThrow(/public-cluster genesis hash/);
  });

  it('never exposes RPC URLs or credentials in display output', () => {
    const config = loadSolanaScriptConfig({
      SOLANA_CLUSTER: 'devnet',
      SOLANA_RPC_URL: 'https://private.example.test/v2/secret-api-key?token=secret-token',
    });

    const display = describeRpcEndpoint(config);
    expect(display).toBe('devnet RPC endpoint (URL and credentials redacted)');
    expect(display).not.toContain('secret-api-key');
    expect(display).not.toContain('secret-token');
  });
});

describe('SPL token amount conversion', () => {
  it('converts six-decimal UI amounts without floating-point arithmetic', () => {
    expect(parseTokenAmount('5.25', 6)).toBe(5_250_000n);
    expect(formatTokenAmount(5_250_000n, 6)).toBe('5.25');
  });

  it('rejects precision loss and non-positive amounts', () => {
    expect(() => parseTokenAmount('0.0000001', 6)).toThrow(/more than 6 decimal places/);
    expect(() => parseTokenAmount('0', 6)).toThrow(/greater than zero/);
  });
});
