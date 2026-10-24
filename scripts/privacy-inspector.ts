import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { z } from 'zod';
import { createNativePrivacyBridge } from '../src/interactions/native-privacy.js';

const sessionSchema = z.object({
  bridgeId: z.uuid(),
  origin: z.string().url(),
  inspectionUrl: z.string().url(),
  workerToken: z.string().min(40),
  timeoutMs: z.number().int(),
}).strict();
const command = process.argv[2] ?? 'start';

async function payload(file: string | undefined): Promise<unknown> {
  if (!file) throw new Error('A JSON payload file, or - for stdin, is required');
  if (file !== '-') return JSON.parse(await readFile(file, 'utf8')) as unknown;
  let input = '';
  for await (const chunk of process.stdin) {
    input += String(chunk);
    if (Buffer.byteLength(input) > 32768) throw new Error('Control payload exceeds 32 KiB');
  }
  return JSON.parse(input) as unknown;
}

try {
  if (command === 'start') {
    const timeoutMs = Number(process.env.PRIVACY_INSPECTOR_TIMEOUT_MS ?? 120000);
    if (timeoutMs < 1000) throw new Error('CLI inspection timeout must be at least 1000 milliseconds');
    const bridge = await createNativePrivacyBridge({ timeoutMs });
    const output = path.resolve('output', 'native-privacy', bridge.bridgeId);
    const sessionFile = path.join(output, 'session.json');
    try {
      await mkdir(output, { recursive: true, mode: 0o700 });
      if (process.platform === 'win32') {
        if (!process.env.USERDOMAIN || !process.env.USERNAME)
          throw new Error('Cannot resolve the Windows account for private inspector output');
        execFileSync('icacls', [output, '/inheritance:r', '/grant:r',
          `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)F`,
        ], { windowsHide: true, stdio: 'ignore' });
      }
      await writeFile(sessionFile, JSON.stringify({
        bridgeId: bridge.bridgeId, origin: bridge.origin,
        inspectionUrl: bridge.inspectionUrl, workerToken: bridge.workerToken,
        timeoutMs: bridge.timeoutMs,
      }), { encoding: 'utf8', mode: 0o600, flag: 'wx' });
    } catch (error) {
      await bridge.close();
      throw error;
    }
    let closing = false;
    const shutdown = async () => {
      if (closing) return;
      closing = true;
      clearInterval(interval);
      await bridge.close();
      await unlink(sessionFile);
    };
    const interval = setInterval(() => {
      if (bridge.stopping) void shutdown().catch(() => { process.exitCode = 1; });
    }, 100);
    process.once('SIGINT', () => void shutdown().catch(() => { process.exitCode = 1; }));
    process.once('SIGTERM', () => void shutdown().catch(() => { process.exitCode = 1; }));
    // No raw text or capabilities. The private session file supplies server env.
    console.log(JSON.stringify({ bridgeId: bridge.bridgeId, origin: bridge.origin,
      sessionFile, mode: 'codex-native-subagent', timeoutMs }));
  } else {
    const session = sessionSchema.parse(JSON.parse(await readFile(process.argv[3] ?? '', 'utf8')) as unknown);
    const origin = new URL(session.origin);
    if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1' ||
      origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash)
      throw new Error('Control requires an explicit HTTP loopback origin');
    if (!['status', 'claim', 'resolve', 'stop'].includes(command))
      throw new Error('Use start, status, claim, resolve or stop');
    const body = ['claim', 'resolve'].includes(command) ? await payload(process.argv[4]) : undefined;
    const response = await fetch(`${session.origin}/worker/${command}`, {
      method: command === 'status' ? 'GET' : 'POST',
      headers: { authorization: `Bearer ${session.workerToken}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10000), redirect: 'error',
    });
    // Claim deliberately emits a private buffer ONLY into the authorized native
    // worker's tool result. Never redirect claim output to a recording or file.
    console.log(await response.text());
    if (!response.ok) process.exitCode = 1;
  }
} catch {
  // Zod/JSON/filesystem errors can contain payload values or capabilities.
  console.error('Native privacy inspector command failed; verify the command, private session and payload contract.');
  process.exitCode = 1;
}
