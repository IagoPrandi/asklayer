import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { fastifyFunction } from '../src/runtime/fastify-function.js';

const fakeApp = () => {
  const server = new EventEmitter();
  const app = { ready: vi.fn(() => Promise.resolve()), server };
  return { app: app as unknown as FastifyInstance, server, ready: app.ready };
};
const call = (handler: ReturnType<typeof fastifyFunction>) => handler({ url: '/x' } as never, {} as never);

afterEach(() => vi.restoreAllMocks());

describe('fastifyFunction', () => {
  it('starts the app once, waits for it to be ready and hands every request to its server', async () => {
    const { app, server, ready } = fakeApp();
    const start = vi.fn(() => Promise.resolve(app));
    const requests: unknown[] = [];
    server.on('request', request => requests.push(request));
    const handler = fastifyFunction('PORTAL', start);
    await Promise.all([call(handler), call(handler)]);
    await call(handler);
    expect(start).toHaveBeenCalledTimes(1);
    expect(ready).toHaveBeenCalledTimes(1);
    expect(requests).toHaveLength(3);
  });

  it('fails the invocation with a fixed error, logs only the code and starts again on the next request', async () => {
    const written: string[] = [];
    vi.spyOn(process.stderr, 'write').mockImplementation(chunk => { written.push(String(chunk)); return true; });
    const { app, server } = fakeApp();
    const handled = vi.fn();
    server.on('request', handled);
    const start = vi.fn()
      .mockRejectedValueOnce(new Error('ACCOUNT_DATABASE_ROLE_MISMATCH'))
      .mockRejectedValueOnce(new Error('connect ECONNREFUSED postgres://user:secret-password@db.example.test/app'))
      .mockResolvedValue(app);
    const handler = fastifyFunction('ADMIN', start);
    await expect(call(handler)).rejects.toThrow('ADMIN_START_FAILED');
    await expect(call(handler)).rejects.toThrow('ADMIN_START_FAILED');
    expect(handled).not.toHaveBeenCalled();
    await call(handler);
    expect(handled).toHaveBeenCalledTimes(1);
    expect(start).toHaveBeenCalledTimes(3);
    expect(written).toEqual(['ADMIN_START_FAILED ACCOUNT_DATABASE_ROLE_MISMATCH\n', 'ADMIN_START_FAILED UNCODED_ERROR\n']);
    expect(written.join('')).not.toContain('secret-password');
  });
});
