import { execFile } from 'node:child_process';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
try {
  const { values } = parseArgs({ options: {
    domain: { type: 'string' }, expected: { type: 'string' }, 'vercel-cli': { type: 'string' },
  } });
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}$/i.test(values.domain ?? '') ||
      !/^dpl_[a-zA-Z0-9]+$/.test(values.expected ?? '')) throw new Error('Informe --domain e --expected com ID dpl_.');
  let cli = values['vercel-cli'];
  if (!cli && process.platform === 'win32') {
    for (const manager of ['pnpm', 'npm']) {
      try {
        const { stdout } = await run('cmd.exe', ['/d', '/c', manager, 'root', '-g'], { timeout: 20000, windowsHide: true });
        const candidate = join(stdout.trim(), 'vercel', 'dist', 'vc.js');
        await access(candidate);
        cli = candidate;
        break;
      } catch { /* Try the other global package manager. */ }
    }
    if (!cli) throw new Error('CLI Vercel indisponível. Informe --vercel-cli.');
  }
  const executable = cli ? process.execPath : 'vercel';
  const command = [...(cli ? [cli] : []), 'inspect', values.domain, '--json', '--non-interactive'];
  const { stdout } = await run(executable, command, { timeout: 30000, maxBuffer: 8 * 1024 * 1024, windowsHide: true });
  const deployment = JSON.parse(stdout);
  if (!/^dpl_[a-zA-Z0-9]+$/.test(deployment.id ?? '') || typeof deployment.readyState !== 'string') {
    throw new Error('Resposta de inspeção inválida.');
  }
  const ok = deployment.id === values.expected && deployment.readyState === 'READY';
  console.log(JSON.stringify({ domain: values.domain, expected: values.expected, actual: deployment.id,
    state: deployment.readyState, checkedAt: new Date().toISOString(), ok }, null, 2));
  process.exitCode = ok ? 0 : 1;
} catch (error) {
  console.error(error.constructor === Error && !error.code ? error.message : 'Falha na consulta Vercel ou na leitura da resposta.');
  process.exitCode = 2;
}
