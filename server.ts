import Fastify, { LogController } from 'fastify';
import { configureHostedLanding } from './src/expert-landing/hosting.js';

// Local hosted-landing verification. Never import the private backend src/server.ts.
const app = Fastify({
  bodyLimit: 4096,
  logger: true,
  logController: new LogController({ disableRequestLogging: true }),
  trustProxy: process.env.VERCEL === '1',
});
configureHostedLanding(app);
export default app;
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? '3001') });
