import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';

/**
 * Node handler of a Vercel function that serves a Fastify app built asynchronously (the app first verifies its database role).
 * The app is started inside the first invocation, where Vercel keeps I/O active. A failed start is never cached and never
 * degraded: the invocation fails, logs only a fixed code and the next request starts again, so a wrong role or database is
 * visible on every request until it is fixed.
 */
export function fastifyFunction(name: string, start: () => Promise<FastifyInstance>) {
  let running: Promise<FastifyInstance> | undefined;
  return async (request: IncomingMessage, response: ServerResponse): Promise<void> => {
    running ??= start().then(async app => { await app.ready(); return app; });
    let app: FastifyInstance;
    try { app = await running; }
    catch (error) {
      running = undefined;
      // Only our own coded errors (ACCOUNT_DATABASE_ROLE_MISMATCH, ...) are written; a driver error may carry the connection string.
      const code = error instanceof Error ? /^[A-Z][A-Z0-9_]{3,}/.exec(error.message)?.[0] : undefined;
      process.stderr.write(`${name}_START_FAILED ${code ?? 'UNCODED_ERROR'}\n`);
      // eslint-disable-next-line preserve-caught-error -- A raw start error can carry the database connection string.
      throw new Error(`${name}_START_FAILED`);
    }
    app.server.emit('request', request, response);
  };
}
