import { defineConfig } from '@neon/config/v1';
import { fileURLToPath } from 'node:url';
import { loadFreeApiConfig } from '../../src/runtime/free-api-config.js';
import { publicOrigins } from '../../src/runtime/public-function.js';

// Explicit --config only. Never apply the landing's root neon.ts to this project.
const api = loadFreeApiConfig(process.env);
publicOrigins(process.env);
export default defineConfig({ functions: { askhuman: {
  name: 'AskHuman individual MCP access', source: fileURLToPath(new URL('../../src/runtime/public-function-entry.ts', import.meta.url)),
  env: {
    FREE_API_DATABASE_URL: api.databaseUrl,
    // Override provider defaults so the Function never receives the branch owner login.
    DATABASE_URL: api.databaseUrl,
    DATABASE_URL_UNPOOLED: api.databaseUrl.replace('-pooler.', '.'),
    PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
    WHATSAPP_ACCOUNT_NAMESPACE: api.account.namespace, WHATSAPP_ACCOUNT_JID: api.account.accountJid,
    FREE_PUBLIC_ALLOWED_ORIGINS: JSON.stringify(publicOrigins(process.env)),
  },
} } });
