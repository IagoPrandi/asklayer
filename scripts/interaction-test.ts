import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createPool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  configuredPrivacyService,
} from '../src/interactions/privacy.js';
import { createInteractionRunner } from './interactions/runner.js';

const command = process.argv[2] ?? 'start';
if (command === 'control') {
  const session = JSON.parse(await readFile(process.argv[3] ?? '', 'utf8')) as {
    origin: string;
    controlToken: string;
  };
  const payload = JSON.parse(
    await readFile(process.argv[4] ?? '', 'utf8'),
  ) as unknown;
  const response = await fetch(`${session.origin}/test/control`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${session.controlToken}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(10000),
  });
  console.log(await response.text());
  if (!response.ok) process.exitCode = 1;
} else if (command === 'start') {
  process.env.INTERACTION_TEST_COMMIT = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  const raw = process.env.INTERACTION_TEST_DATABASE_URL;
  if (!raw) throw new Error('INTERACTION_TEST_DATABASE_URL is required');
  const database = new URL(raw);
  if (
    !['127.0.0.1', '[::1]', 'localhost'].includes(database.hostname) ||
    !database.pathname.endsWith('_test')
  )
    throw new Error(
      'Use a loopback database ending in _test; remote and production databases are forbidden',
    );
  const runId = randomUUID(),
    schema = `interaction_${runId.replaceAll('-', '')}`;
  const output = path.resolve('output', 'interaction-tests', runId);
  await mkdir(output, { recursive: true, mode: 0o700 });
  if (process.platform === 'win32') {
    if (!process.env.USERDOMAIN || !process.env.USERNAME)
      throw new Error(
        'Cannot resolve the current Windows account for private test output',
      );
    execFileSync(
      'icacls',
      [
        output,
        '/inheritance:r',
        '/grant:r',
        `${process.env.USERDOMAIN}\\${process.env.USERNAME}:(OI)(CI)F`,
      ],
      { windowsHide: true, stdio: 'ignore' },
    );
  }
  const sources: Record<string, string> = {};
  for (const directory of ['src', 'scripts']) {
    for (const entry of await readdir(directory, { recursive: true })) {
      if (!/\.(?:ts|mjs|sql)$/.test(entry)) continue;
      const filename = path.join(directory, entry);
      sources[filename.replaceAll('\\', '/')] = createHash('sha256').update(await readFile(filename)).digest('hex');
    }
  }
  for (const filename of ['package.json', 'package-lock.json', 'tsconfig.json'])
    sources[filename] = createHash('sha256').update(await readFile(filename)).digest('hex');
  await writeFile(path.join(output, 'source-snapshot.json'), JSON.stringify({
    commit: process.env.INTERACTION_TEST_COMMIT, generatedAt: new Date().toISOString(), sha256ByPath: sources,
  }, null, 2), { encoding: 'utf8', mode: 0o600 });
  const admin = createPool(raw);
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.end();
  database.searchParams.set('options', `-csearch_path=${schema}`);
  const pool = createPool(database.toString());
  const controlToken = randomBytes(32).toString('base64url');
  let runner: Awaited<ReturnType<typeof createInteractionRunner>> | undefined;
  try {
    await runMigrations(pool);
    runner = await createInteractionRunner({
      pool,
      runId,
      outputDirectory: output,
      controlToken,
      privacy: configuredPrivacyService(),
    });
    const sessionFile = path.join(output, 'control-session.json');
    await writeFile(
      sessionFile,
      JSON.stringify({ origin: runner.origin, controlToken, runId, schema }),
      { encoding: 'utf8', mode: 0o600 },
    );
    console.log(
      JSON.stringify({
        runId,
        origin: runner.origin,
        monitor: `${runner.origin}/monitor`,
        sessionFile,
        preflight: runner.state().preflight,
      }),
    );
    const shutdown = async () => {
      await runner?.close();
      await pool.end();
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
    const interval = setInterval(() => {
      if (runner?.state().stopping) {
        clearInterval(interval);
        void shutdown();
      }
    }, 500);
  } catch (error) {
    await runner?.close();
    await pool.end();
    throw error;
  }
} else
  throw new Error(
    'Use start, or control <control-session.json> <command.json>',
  );
