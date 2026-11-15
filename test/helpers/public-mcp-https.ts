import { execFileSync } from 'node:child_process';
import { createServer, request as httpsRequest } from 'node:https';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { once } from 'node:events';

/** Real loopback TLS with an ephemeral CA; never disables certificate verification. */
export async function publicMcpHttps(fetchHandler: (request: Request) => Promise<Response>) {
  const directory = await mkdtemp(join(tmpdir(), 'askhuman-m4-tls-'));
  const caPath = join(directory, 'ca.pem'), keyPath = join(directory, 'key.pem');
  const openssl = (args: string[]) => execFileSync(process.env.OPENSSL_PATH ?? 'openssl', args, { stdio: 'ignore', windowsHide: true });
  const rootKey = join(directory, 'root-key.pem'), csr = join(directory, 'leaf.csr'), cert = join(directory, 'leaf.pem');
  const extensions = join(directory, 'leaf.ext');
  openssl(['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', rootKey, '-out', caPath,
    '-days', '1', '-subj', '/CN=AskHuman ephemeral test CA', '-addext', 'basicConstraints=critical,CA:TRUE']);
  openssl(['req', '-new', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', csr, '-subj', '/CN=localhost']);
  await writeFile(extensions, 'basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\nsubjectAltName=IP:127.0.0.1,DNS:localhost\n');
  openssl(['x509', '-req', '-in', csr, '-CA', caPath, '-CAkey', rootKey, '-CAcreateserial', '-out', cert,
    '-days', '1', '-extfile', extensions]);
  const ca = await readFile(caPath);
  const server = createServer({ key: await readFile(keyPath), cert: await readFile(cert) }, (incoming, outgoing) => {
    void (async () => {
      const body: Buffer[] = [];
      for await (const chunk of incoming) body.push(Buffer.from(chunk as Uint8Array));
      const headers = new Headers();
      for (const [name, value] of Object.entries(incoming.headers)) if (value !== undefined)
        headers.set(name, Array.isArray(value) ? value.join(', ') : value);
      const result = await fetchHandler(new Request(`https://127.0.0.1${incoming.url}`, {
        method: incoming.method ?? 'POST', headers,
        ...(body.length ? { body: Buffer.concat(body) } : {}),
      }));
      outgoing.writeHead(result.status, Object.fromEntries(result.headers));
      outgoing.end(Buffer.from(await result.arrayBuffer()));
    })().catch(() => { outgoing.writeHead(503); outgoing.end(); });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('TLS_FIXTURE_LISTENER_REQUIRED');
  const fetch: typeof globalThis.fetch = async (input, init) => {
    const outbound = new Request(input, init);
    const body = outbound.body ? Buffer.from(await outbound.arrayBuffer()) : undefined;
    return new Promise<Response>((resolve_, reject) => {
      const req = httpsRequest(outbound.url, { ca, method: outbound.method,
        headers: Object.fromEntries(outbound.headers), agent: false, signal: outbound.signal }, res => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('error', reject);
        res.on('end', () => resolve_(new Response([204, 304].includes(res.statusCode ?? 200) ? null : Buffer.concat(chunks), {
          status: res.statusCode ?? 200, headers: Object.fromEntries(Object.entries(res.headers)
            .filter((entry): entry is [string, string] => typeof entry[1] === 'string')),
        })));
      });
      req.on('error', reject); req.end(body);
    });
  };
  return { url: `https://127.0.0.1:${address.port}/mcp`, caPath, home: directory, fetch,
    close: async () => {
      server.closeAllConnections(); await new Promise<void>((resolve_, reject) => server.close(error => error ? reject(error) : resolve_()));
      if (!resolve(directory).startsWith(`${resolve(tmpdir())}${sep}askhuman-m4-tls-`)) throw new Error('TLS_FIXTURE_CLEANUP_PATH_INVALID');
      await rm(directory, { recursive: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
