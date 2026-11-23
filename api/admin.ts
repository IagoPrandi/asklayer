import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { attachDatabasePool } from '@vercel/functions';
import { buildAdminApp } from '../src/admin/app.js';
import { loadAdminConfig } from '../src/accounts/config.js';
import { createPool } from '../src/db/pool.js';
import { fastifyFunction } from '../src/runtime/fastify-function.js';
import { vercelPortalEnvironment } from '../src/runtime/vercel-preview.js';

// Admin portal: /admin on the role askhuman_admin_web. It needs neither Google, Resend nor the WhatsApp number;
// A valid deployment origin, BETTER_AUTH_SECRET, ADMIN_DATABASE_URL and PORTAL_SUPPORT_EMAIL (the footer of every portal page) are required at startup.
const config = loadAdminConfig(vercelPortalEnvironment());
const pool = createPool(config.databaseUrl, { max: 3, idleTimeoutMillis: 5000 });
pool.on('error', () => process.stderr.write('ADMIN_DATABASE_CONNECTION_LOST\n'));
attachDatabasePool(pool);

export default fastifyFunction('ADMIN', () => buildAdminApp({
  pool, config, ...(config.runbookUrl ? { runbookUrl: config.runbookUrl } : {}),
  assets: pathToFileURL(resolve('dist/accounts/assets') + sep),
}));
