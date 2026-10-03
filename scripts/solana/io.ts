import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createInterface } from 'node:readline/promises';

import {
  createKeyPairSignerFromBytes,
  generateKeyPairSigner,
  writeKeyPairSigner,
  type KeyPairSigner,
} from '@solana/kit';

export async function loadKeypair(filePath: string): Promise<KeyPairSigner> {
  let raw: string;
  try {
    raw = await readFile(filePath, 'utf8');
  } catch (error) {
    throw new Error(`Unable to read keypair ${filePath}.`, { cause: error });
  }

  let bytes: unknown;
  try {
    bytes = JSON.parse(raw);
  } catch (error) {
    throw new Error(`Keypair ${filePath} is not valid JSON.`, { cause: error });
  }

  if (
    !Array.isArray(bytes) ||
    bytes.length !== 64 ||
    bytes.some((value) => !Number.isInteger(value) || value < 0 || value > 255)
  ) {
    throw new Error(`Keypair ${filePath} must contain exactly 64 byte values.`);
  }

  return createKeyPairSignerFromBytes(Uint8Array.from(bytes as number[]));
}

export async function loadOrCreateKeypair(
  directory: string,
  filename: string,
): Promise<{ keypair: KeyPairSigner; created: boolean; path: string }> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const filePath = path.join(directory, filename);

  try {
    await access(filePath);
  } catch (error) {
    const code = error instanceof Error && 'code' in error ? error.code : undefined;
    if (code !== 'ENOENT') {
      throw error;
    }
    const keypair = await generateKeyPairSigner(true);
    await writeKeyPairSigner(keypair, filePath);
    return { keypair, created: true, path: filePath };
  }
  return { keypair: await loadKeypair(filePath), created: false, path: filePath };
}

export async function writePrivateJson(filePath: string, value: unknown): Promise<void> {
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, {
    encoding: 'utf8',
    mode: 0o600,
  });
}

export async function requireInteractiveConfirmation(cluster: string): Promise<void> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Interactive confirmation requires a TTY. No transaction was sent.');
  }

  const readline = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await readline.question(`Type ${cluster} to authorize these test-network transactions: `);
    if (answer !== cluster) {
      throw new Error('Confirmation did not match the cluster. No transaction was sent.');
    }
  } finally {
    readline.close();
  }
}

export function hasExecuteFlag(arguments_: string[] = process.argv.slice(2)): boolean {
  const unexpected = arguments_.filter((argument) => argument !== '--execute');
  if (unexpected.length > 0) {
    throw new Error(`Unknown argument(s): ${unexpected.join(', ')}`);
  }
  return arguments_.includes('--execute');
}

/** Keep RPC credentials and nested exception stacks out of CLI output. */
export function reportSolanaScriptFailure(label: string, error: unknown): void {
  let message = error instanceof Error ? error.message : 'Unknown failure';
  const rpcUrl = process.env.SOLANA_RPC_URL;
  if (rpcUrl !== undefined && rpcUrl.length > 0) {
    message = message.replaceAll(rpcUrl, '[RPC URL redacted]');
    try {
      const parsed = new URL(rpcUrl);
      for (const secret of [parsed.username, parsed.password, ...parsed.searchParams.values()]) {
        if (secret.length > 0) message = message.replaceAll(secret, '[redacted]');
      }
    } catch {
      // Invalid URL text was already redacted; preserve the original configuration error.
    }
  }
  console.error(`${label}: ${message}`);
  process.exitCode = 1;
}
