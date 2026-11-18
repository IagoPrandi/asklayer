import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attachDatabasePool } from '@vercel/functions';
import { buildPortalApp } from '../src/accounts/app.js';
import { loadPortalConfig } from '../src/accounts/config.js';
import { ResendMailer } from '../src/accounts/mailer.js';
import { createPool } from '../src/db/pool.js';
import { fastifyFunction } from '../src/runtime/fastify-function.js';
import { vercelPortalEnvironment } from '../src/runtime/vercel-preview.js';

// Account portal: /sign-in, /consent, /api/auth/*, /.well-known/*, /app and /expert on the role askhuman_portal.
// Every variable of loadPortalConfig is required: a missing one stops this function at startup, with no fallback.
const config = loadPortalConfig(vercelPortalEnvironment());
const pool = createPool(config.databaseUrl, { max: 5, idleTimeoutMillis: 5000 });
pool.on('error', () => process.stderr.write('PORTAL_DATABASE_CONNECTION_LOST\n'));
attachDatabasePool(pool);

export default fastifyFunction('PORTAL', () => buildPortalApp({
  pool, config, mailer: new ResendMailer(config.email.resendApiKey, config.email.from),
  clientIpHeader: 'x-vercel-forwarded-for',
  assets: pathToFileURL(resolve('dist/accounts/assets') + sep),
}));
