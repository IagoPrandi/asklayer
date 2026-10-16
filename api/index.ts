import type { IncomingMessage, ServerResponse } from 'node:http';
import Fastify, { LogController } from 'fastify';
import { configureHostedLanding } from '../src/expert-landing/hosting.js';

// Explicit function boundary for a repository that also contains a private backend.
const app = Fastify({
  bodyLimit: 4096, pluginTimeout: 30_000, logger: true, trustProxy: true,
  logController: new LogController({ disableRequestLogging: true }),
});
configureHostedLanding(app);

export default async function handler(request: IncomingMessage, response: ServerResponse): Promise<void> {
  // Start database preflight inside the invocation, where Vercel keeps I/O active.
  await app.ready();
  app.server.emit('request', request, response);
}
