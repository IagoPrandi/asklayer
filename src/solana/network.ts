import { homedir } from 'node:os';
import path from 'node:path';
import { SolanaOperationError } from './errors.js';

import {
  createDefaultRpcTransport,
  createSolanaRpcFromTransport,
  devnet,
} from '@solana/kit';

export const DEVNET_GENESIS_HASH =
  'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG';
const MAINNET_GENESIS_HASH = '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d';
const TESTNET_GENESIS_HASH = '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY';
const PUBLIC_GENESIS_HASHES = new Set([
  DEVNET_GENESIS_HASH,
  MAINNET_GENESIS_HASH,
  TESTNET_GENESIS_HASH,
]);

export type SafeCluster = 'devnet' | 'localnet';

export interface SolanaScriptConfig {
  cluster: SafeCluster;
  rpcUrl: string;
  keypairDirectory: string;
  expectedGenesisHash?: string;
}

export function describeRpcEndpoint(config: SolanaScriptConfig): string {
  return `${config.cluster} RPC endpoint (URL and credentials redacted)`;
}

const createDevnetCompatibleRpc = (rpcUrl: string) => {
  const transport = createDefaultRpcTransport({ url: devnet(rpcUrl) });
  const bounded = ((options: Parameters<typeof transport>[0]) =>
    transport({
      ...options,
      signal: options.signal
        ? AbortSignal.any([options.signal, AbortSignal.timeout(10_000)])
        : AbortSignal.timeout(10_000),
    }).catch(() => { throw new SolanaOperationError('RPC_UNAVAILABLE'); })) as typeof transport;
  return createSolanaRpcFromTransport(bounded);
};
export type SafeSolanaRpc = ReturnType<typeof createDevnetCompatibleRpc>;

interface GenesisHashRpc {
  getGenesisHash(): { send(): Promise<string> };
}

export function assertPathOutsideRepository(
  candidatePath: string,
  label: string,
): string {
  const resolvedPath = path.resolve(candidatePath);
  const repositoryRoot = path.resolve(process.cwd());
  const relativeToRepository = path.relative(repositoryRoot, resolvedPath);
  const isOutsideRepository =
    relativeToRepository === '..' ||
    relativeToRepository.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeToRepository);
  if (!isOutsideRepository) {
    throw new Error(`${label} must resolve outside the repository.`);
  }
  return resolvedPath;
}

function parseCluster(value: string | undefined): SafeCluster {
  const cluster = value ?? 'devnet';
  if (cluster !== 'devnet' && cluster !== 'localnet') {
    throw new Error(
      `SOLANA_CLUSTER must be devnet or localnet; received ${JSON.stringify(cluster)}. Mainnet and testnet are forbidden.`,
    );
  }
  return cluster;
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
  );
}

export function loadSolanaScriptConfig(
  environment: NodeJS.ProcessEnv = process.env,
): SolanaScriptConfig {
  const cluster = parseCluster(environment.SOLANA_CLUSTER);
  const rpcUrl =
    environment.SOLANA_RPC_URL ??
    (cluster === 'devnet'
      ? 'https://api.devnet.solana.com'
      : 'http://127.0.0.1:8899');

  let parsedRpcUrl: URL;
  try {
    parsedRpcUrl = new URL(rpcUrl);
  } catch {
    throw new Error(
      `SOLANA_RPC_URL must be an absolute HTTP(S) URL; received ${JSON.stringify(rpcUrl)}.`,
    );
  }

  if (!['http:', 'https:'].includes(parsedRpcUrl.protocol)) {
    throw new Error('SOLANA_RPC_URL must use HTTP or HTTPS.');
  }
  if (cluster === 'localnet' && !isLoopbackHostname(parsedRpcUrl.hostname)) {
    throw new Error(
      'SOLANA_CLUSTER=localnet requires a loopback RPC hostname.',
    );
  }

  const keypairDirectory = assertPathOutsideRepository(
    environment.SOLANA_KEYPAIR_DIR ??
      path.join(homedir(), '.askhuman', 'solana', cluster),
    'SOLANA_KEYPAIR_DIR',
  );

  return {
    cluster,
    rpcUrl: parsedRpcUrl.toString(),
    keypairDirectory,
    ...(environment.SOLANA_EXPECTED_GENESIS_HASH === undefined
      ? {}
      : { expectedGenesisHash: environment.SOLANA_EXPECTED_GENESIS_HASH }),
  };
}

export async function assertSafeSolanaRpc(
  rpc: GenesisHashRpc,
  config: SolanaScriptConfig,
): Promise<string> {
  const genesisHash = await rpc.getGenesisHash().send();

  if (
    config.expectedGenesisHash !== undefined &&
    genesisHash !== config.expectedGenesisHash
  ) {
    throw new Error(
      `RPC genesis hash mismatch: expected ${config.expectedGenesisHash}, received ${genesisHash}.`,
    );
  }

  if (config.cluster === 'devnet' && genesisHash !== DEVNET_GENESIS_HASH) {
    throw new Error(
      `RPC is not Solana devnet: expected genesis hash ${DEVNET_GENESIS_HASH}, received ${genesisHash}.`,
    );
  }

  if (config.cluster === 'localnet' && PUBLIC_GENESIS_HASHES.has(genesisHash)) {
    throw new Error(
      `Localnet RPC returned a public-cluster genesis hash (${genesisHash}).`,
    );
  }

  return genesisHash;
}

export function createSafeRpc(config: SolanaScriptConfig): SafeSolanaRpc {
  return createDevnetCompatibleRpc(config.rpcUrl);
}
