import { resolve } from 'node:path';
import { startPreviewSite } from './lib/preview-site.js';

// Local preview of the whole site on one loopback origin: the landing, the portal, /admin and /mcp on an isolated database.
// Never reads DATABASE_URL or a production credential. See docs/portals.md ("Local preview").
const databaseUrl = process.env.PORTAL_PREVIEW_DATABASE_URL;
const port = Number(process.env.PORTAL_PREVIEW_PORT ?? '3100');
const mailDirectory = resolve('output/portal-preview/mail');
const operatorFile = resolve('output/portal-preview/operator.env');
try {
  const clientId = process.env.PORTAL_PREVIEW_GOOGLE_CLIENT_ID?.trim();
  const clientSecret = process.env.PORTAL_PREVIEW_GOOGLE_CLIENT_SECRET?.trim();
  if (Boolean(clientId) !== Boolean(clientSecret)) throw new Error('PORTAL_PREVIEW_GOOGLE_REQUIRES_BOTH_CREDENTIALS');
  const google = clientId && clientSecret ? { clientId, clientSecret } : undefined;
  const site = await startPreviewSite({ databaseUrl: databaseUrl ?? '', port, mailDirectory, operatorFile,
    mailer: process.env.PORTAL_PREVIEW_MAILER, google, whatsappNumber: process.env.PORTAL_PREVIEW_WHATSAPP_NUMBER });
  const shutdown = (): void => { void site.close().then(() => process.exit(0)); };
  process.once('SIGINT', shutdown); process.once('SIGTERM', shutdown);
  process.stdout.write([
    `Site preview: ${site.origin}  (landing /, /experts; portal /sign-in, /app, /expert; admin /admin; MCP /mcp)`,
    `Sign-in e-mails are written to ${mailDirectory}; open the link from the newest file.`,
    `To open /admin, sign in once and grant the role: tsx --env-file=${operatorFile} scripts/admin-role.ts grant <your e-mail>`,
    google ? 'Google sign-in uses the client from PORTAL_PREVIEW_GOOGLE_CLIENT_ID; Google accepts it only if that client lists this origin\'s callback.'
      : 'Google sign-in is disabled on this preview. Generate a sign-in link and open the local file.',
    '',
  ].join('\n'));
} catch (error) {
  // Only this tool's own errors are printed (their messages hold no secret); a driver message could carry the connection string.
  const message = error instanceof Error && /^(PORTAL_PREVIEW_|ACCOUNT_)[A-Z_]+/.test(error.message) ? error.message : 'PORTAL_PREVIEW_FAILED';
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
