import { generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';

/**
 * A stand-in for the portal that only publishes a JWKS at `/api/auth/jwks`, so tests can mint tokens with any claim
 * or header and prove which rule refuses each one. It never replaces the real portal, which the OAuth flow tests use.
 */
export async function startFakeIssuer() {
  const signing = generateKeyPairSync('ed25519');
  const stranger = generateKeyPairSync('ed25519');
  const kid = 'fake-issuer-key';
  const server = createServer((request, response) => {
    if (request.url === '/api/auth/jwks') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ keys: [{ ...signing.publicKey.export({ format: 'jwk' }), kid, alg: 'EdDSA', use: 'sig' }] }));
    } else { response.writeHead(404); response.end(); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('FAKE_ISSUER_LISTENER_REQUIRED');
  const origin = `http://127.0.0.1:${address.port}`;
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

  type Overrides = { header?: Record<string, unknown>; payload?: Record<string, unknown>; key?: KeyObject; signature?: string; omit?: string[] };
  /** A well-formed RFC 9068 access token for the MCP resource; each override breaks exactly one thing. */
  const token = (subject: string, overrides: Overrides = {}): string => {
    const now = Math.floor(Date.now() / 1000);
    const payload: Record<string, unknown> = { iss: `${origin}/api/auth`, aud: [`${origin}/mcp`], azp: 'client-a', sub: subject,
      scope: 'openid', iat: now, exp: now + 3600, jti: randomUUID(), ...overrides.payload };
    for (const claim of overrides.omit ?? []) delete payload[claim];
    const header: Record<string, unknown> = { alg: 'EdDSA', typ: 'at+jwt', kid, ...overrides.header };
    for (const field of overrides.omit ?? []) delete header[field];
    const input = `${encode(header)}.${encode(payload)}`;
    return `${input}.${overrides.signature ?? sign(null, Buffer.from(input), overrides.key ?? signing.privateKey).toString('base64url')}`;
  };
  return { origin, token, strangerKey: stranger.privateKey,
    close: async () => { server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); } };
}
