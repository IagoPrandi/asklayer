import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs, promisify } from 'node:util';

const run = promisify(execFile);
const publicOrigin = 'https://www.useaskhuman.com';
const metadataPath = '/.well-known/oauth-protected-resource/mcp';
const authorizationPath = '/.well-known/oauth-authorization-server/api/auth';
const timeout = 20000;
const maxResponse = 8 * 1024 * 1024;
const pagePaths = new Set(['/', '/experts', '/experts/privacy', '/sign-in', '/terms', '/robots.txt']);
const assetPath = /^\/(?:experts\/assets|portal-assets)\/[\w.-]+$/;
const htmlType = /^text\/html\b/i;
const jsType = /^(?:text|application)\/(?:javascript|ecmascript)\b/i;

const parseUrl = (value, base) => URL.canParse(value, base) ? new URL(value, base) : null;

function origin(value, local = false) {
  const url = parseUrl(value ?? '');
  const loopback = url && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!url || url.href !== `${url.origin}/` || url.username || url.password || (local && !loopback) ||
      !(url.protocol === 'https:' || (local && url.protocol === 'http:'))) {
    throw new Error('Use uma origem HTTPS sem credenciais, caminho ou query. HTTP é permitido em loopback no modo local.');
  }
  return url.origin;
}

function matrix(mode, target, appOrigin) {
  const issuer = `${appOrigin}/api/auth`;
  const resource = `${appOrigin}/mcp`;
  const page = (id, path, lang) => ({ id, path, status: 200, verify: ({ headers, body }) =>
    htmlType.test(headers.get('content-type')) && (!lang || body.toString().includes(`<html lang="${lang}"`)) });
  const asset = (id, path, type) => ({ id, path, status: 200, verify: ({ headers }) => type.test(headers.get('content-type')) });
  const cases = [];
  for (const lang of ['en', 'pt-BR']) {
    cases.push(page(`home-${lang}`, `/?lang=${lang}`, lang));
    cases.push(page(`experts-${lang}`, `/experts?lang=${lang}`, lang));
    cases.push(page(`privacy-${lang}`, `/experts/privacy?lang=${lang}`, lang));
  }
  cases.push(page('sign-in', '/sign-in'));
  cases.push(asset('portal-css', '/portal-assets/accounts.css', /^text\/css\b/i));
  cases.push(asset('sign-in-js', '/portal-assets/sign-in.js', jsType));
  if (['staged', 'public'].includes(mode)) {
    cases.push(asset('analytics-js', '/experts/assets/analytics.js', jsType));
  }
  for (const name of ['app', 'expert', 'admin']) {
    const path = `/${name}`;
    cases.push({ id: `${name}-requires-session`, path, status: 302,
      options: { headers: { Accept: 'text/html', 'Sec-Fetch-Mode': 'navigate' } },
      verify: ({ headers }) => {
        const location = headers.get('location');
        const redirect = location && parseUrl(location, target);
        return redirect && [target, appOrigin].includes(redirect.origin) && !redirect.username && !redirect.password &&
          redirect.pathname === '/sign-in' && redirect.searchParams.get('next') === path;
      } });
  }
  cases.push({ id: 'oauth-authorization-metadata', path: authorizationPath, status: 200,
    verify: ({ body }) => {
      const data = JSON.parse(body);
      return data.issuer === issuer && data.token_endpoint === `${issuer}/oauth2/token` &&
        Array.isArray(data.code_challenge_methods_supported) && data.code_challenge_methods_supported.includes('S256');
    } });
  cases.push({ id: 'oauth-resource-metadata', path: metadataPath, status: 200,
    verify: ({ body }) => {
      const data = JSON.parse(body);
      return data.resource === resource && JSON.stringify(data.authorization_servers) === JSON.stringify([issuer]);
    } });
  cases.push({ id: 'mcp-no-get', path: '/mcp', status: 405 });
  cases.push({ id: 'mcp-requires-authorization', path: '/mcp', status: 401,
    options: { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
    verify: ({ headers }) => headers.get('www-authenticate') === `Bearer resource_metadata="${appOrigin}${metadataPath}"` });
  cases.push({ id: 'legacy-calls-hidden', path: '/calls', status: 404 });
  cases.push({ id: 'maintenance-requires-authorization', path: '/internal/maintenance', status: 401 });
  return cases;
}

async function extraCases(file, target) {
  if (!file) return [];
  const entries = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''));
  if (!Array.isArray(entries) || !entries.length) throw new Error('O arquivo de casos deve conter uma lista de verificações.');
  return entries.map((entry, index) => {
    const { id, path, contains, absent, sha256 } = entry ?? {};
    const url = typeof path === 'string' && path.startsWith('/') && parseUrl(path, target);
    if (typeof id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(id) || !url || url.origin !== target || url.hash ||
        !(pagePaths.has(url.pathname) || assetPath.test(url.pathname)) ||
        !Object.keys(entry).every(key => ['id', 'path', 'contains', 'absent', 'sha256'].includes(key)) ||
        [contains, absent].some(text => text !== undefined && (typeof text !== 'string' || !text.length)) ||
        (sha256 !== undefined && (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256))) ||
        (contains === undefined && absent === undefined && sha256 === undefined)) {
      throw new Error(`Caso adicional inválido na posição ${index + 1}.`);
    }
    return { id, path: url.pathname + url.search, status: 200, verify: ({ body }) =>
      (contains === undefined || body.toString().includes(contains)) &&
      (absent === undefined || !body.toString().includes(absent)) &&
      (sha256 === undefined || createHash('sha256').update(body).digest('hex') === sha256) };
  });
}

async function vercelCommand(entry) {
  if (entry) {
    await access(entry);
    return [process.execPath, [entry]];
  }
  if (process.platform !== 'win32') return ['vercel', []];

  // Run the Node entry point directly so request arguments never go through cmd.exe.
  for (const manager of ['pnpm', 'npm']) {
    try {
      const { stdout } = await run('cmd.exe', ['/d', '/c', manager, 'root', '-g'], { windowsHide: true, timeout });
      const script = join(stdout.trim(), 'vercel', 'dist', 'vc.js');
      await access(script);
      return [process.execPath, [script]];
    } catch {
      // Try the other standard global installation before requiring an explicit entry point.
    }
  }
  throw new Error('Vercel CLI não encontrada. Informe --vercel-cli com o caminho de vercel/dist/vc.js.');
}

function parseCurlResponse(output) {
  while (true) {
    const boundary = output.indexOf('\r\n\r\n');
    if (boundary < 0) throw new Error('invalid-http-response');
    const [line, ...fields] = output.subarray(0, boundary).toString().split('\r\n');
    const status = Number(/^HTTP\/\S+ (\d{3})\b/.exec(line)?.[1]);
    if (!status) throw new Error('invalid-http-response');
    output = output.subarray(boundary + 4);
    if (status < 200 || /^HTTP\/\S+ 200 Connection established/i.test(line)) continue;
    const headers = new Headers();
    for (const field of fields) {
      const colon = field.indexOf(':');
      if (colon > 0) headers.append(field.slice(0, colon), field.slice(colon + 1).trim());
    }
    return { status, headers, body: output };
  }
}

async function request(target, test, command) {
  const url = target + test.path;
  const { method, headers, body } = test.options ?? {};
  if (!command) {
    const response = await fetch(url, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(timeout) });
    return { status: response.status, headers: response.headers, body: Buffer.from(await response.arrayBuffer()) };
  }
  const args = ['curl', url, '--non-interactive', '--', '--silent', '--show-error', '--include', '--globoff',
    '--compressed', '--max-redirs', '0', '--max-time', String(timeout / 1000), '--max-filesize', String(maxResponse)];
  for (const [name, value] of Object.entries(headers ?? {})) args.push('--header', `${name}: ${value}`);
  if (method) args.push('--request', method);
  if (body) args.push('--data-binary', body);
  const [executable, prefix] = command;
  const { stdout } = await run(executable, [...prefix, ...args], { encoding: 'buffer', maxBuffer: maxResponse,
    timeout: timeout + 10000, windowsHide: true });
  return parseCurlResponse(stdout);
}

async function verify(test, target, command) {
  const result = { id: test.id, expected: test.status, status: null, ok: false };
  try {
    const response = await request(target, test, command);
    result.status = response.status;
    const location = parseUrl(response.headers.get('location') ?? '', target);
    const vercelLogin = location?.hostname === 'vercel.com' && location.pathname === '/sso-api';
    if (vercelLogin || (command && response.status === 401 && /<title>Authentication Required<\/title>/i.test(response.body.toString()))) {
      return { ...result, error: 'vercel-protection' };
    }
    if (response.status !== test.status) return { ...result, error: 'unexpected-status' };
    if (test.verify && !test.verify(response)) return { ...result, error: 'assertion-failed' };
    return { ...result, ok: true };
  } catch (error) {
    const failure = error instanceof SyntaxError ? 'invalid-response-json' : command ? 'vercel-curl-failed' : 'request-failed';
    return { ...result, error: failure };
  }
}

async function main() {
  const { values } = parseArgs({ options: {
    mode: { type: 'string' }, url: { type: 'string' }, 'app-origin': { type: 'string' },
    cases: { type: 'string' }, 'vercel-cli': { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('node smoke.mjs --mode local|preview|staged|public --url <origem> [--app-origin <origem>] [--cases <arquivo.json>] [--vercel-cli <vc.js>]');
    return;
  }
  const { mode } = values;
  if (!['local', 'preview', 'staged', 'public'].includes(mode)) throw new Error('Informe --mode local, preview, staged ou public.');
  const target = origin(values.url, mode === 'local');
  const appOrigin = origin(values['app-origin'] ?? (mode === 'staged' ? publicOrigin : target), mode === 'local');
  const cases = [...matrix(mode, target, appOrigin), ...await extraCases(values.cases, target)];
  if (new Set(cases.map(test => test.id)).size !== cases.length) throw new Error('Os IDs das verificações devem ser únicos.');
  const command = ['preview', 'staged'].includes(mode) ? await vercelCommand(values['vercel-cli']) : null;
  const startedAt = new Date().toISOString();
  const results = [];
  // Limit concurrent CLI calls and preserve a stable report order.
  for (let index = 0; index < cases.length; index += 4) {
    results.push(...await Promise.all(cases.slice(index, index + 4).map(test => verify(test, target, command))));
  }
  const failed = results.filter(result => !result.ok).length;
  console.log(JSON.stringify({ mode, target, appOrigin, startedAt, finishedAt: new Date().toISOString(),
    passed: results.length - failed, failed, results }, null, 2));
  process.exitCode = failed ? 1 : 0;
}

main().catch(error => {
  // Parser and filesystem errors can include the caller's inputs. Emit only intentional messages.
  console.error(error.constructor === Error && !error.code ? error.message : 'Argumentos ou arquivo de casos inválidos. Consulte --help.');
  process.exitCode = 2;
});
