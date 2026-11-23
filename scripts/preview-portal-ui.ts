import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import { buildAccountAssets } from '../src/accounts/build.js';
import { accountPage, activityPage, appsPage, connectPage, keysPage } from '../src/accounts/app-pages.js';
import { portalResponders, registerAssetRoutes, setSecurityHeaders } from '../src/accounts/routes.js';
import type { Language } from '../src/expert-landing/i18n.js';
import { profilePage, settingsPage } from '../src/expert-portal/pages.js';
import type { ExpertView } from '../src/expert-portal/service.js';

// Standalone visual review. Only this loopback server renders the example account without a session.
const host = '127.0.0.1';
const port = 3101;
const origin = `http://${host}:${port}`;
const profilePath = '/expert';
const settingsPath = '/expert/settings';
const supportEmail = 'support@example.test';
const specialist = {
  link: { kind: 'linked' },
  steps: { link: true, profile: true, terms: false, free: true },
  expert: {
    id: 'visual-preview', name: 'Marina Exemplo', specialty: 'Software engineering',
    education: 'Computer science', email: 'marina@example.test', phone: '+5511907274827',
    linkedin: null, interactionLanguage: 'en', charges: false, reviewStatus: 'pending_review', reviewNote: null, pausedAt: null,
  },
  number: '••••4827',
  country: 'Brasil',
  phoneCountry: 'BR',
  eligible: false,
  stopped: false,
} satisfies ExpertView;

const labels = {
  en: 'Visual preview · Sample data · Changes are not saved',
  'pt-BR': 'Prévia visual · Dados de exemplo · Alterações sem gravação',
} satisfies Record<Language, string>;

const app = Fastify();
const { negotiate, html } = portalResponders(false);
app.addHook('onRequest', async (request, reply) => {
  setSecurityHeaders(reply, false);
  if (request.method !== 'GET' && request.method !== 'HEAD')
    return reply.code(405).header('Allow', 'GET, HEAD').send({ error: { code: 'VISUAL_PREVIEW_READ_ONLY' } });
});

const preview = (path: string, render: (language: Language, query: Record<string, unknown>) => string): void => {
  app.get(path, (request, reply) => {
    const language = negotiate(request, reply);
    const page = render(language, request.query as Record<string, unknown>)
      .replace('</header>', `</header><aside class="container"><p class="callout">${labels[language]}</p></aside>`)
      .replace('</body>', '<script src="/preview-controls.js" defer></script></body>');
    return html(reply, language, page);
  });
};
const expertContext = (language: Language) => ({ language, supportEmail, whatsappNumber: '+15550000009' });

app.get('/', (_request, reply) => reply.redirect(`${profilePath}?lang=pt-BR`));
preview(profilePath, language => profilePage(specialist, expertContext(language), { discloseName: false, discloseLocation: false, discloseOrganization: false, publicOrganization: '', acceptDocuments: false, acceptImages: false, acceptAudio: false, discloseEmail: false, discloseLinkedin: false, version: 1 }));
preview(settingsPath, language => settingsPage(specialist, expertContext(language), specialist.expert.email));
app.get('/expert/profile', (request, reply) => reply.redirect(request.url.replace('/expert/profile', profilePath)));
// The visual preview has no MCP endpoint. Display the real public address in its connection examples.
preview('/app', (language, { client }) => connectPage({ language, supportEmail, origin: 'https://www.useaskhuman.com', client }));
preview('/app/keys', language => keysPage({ language, supportEmail, keys: [] }));
preview('/app/apps', language => appsPage({ language, supportEmail, apps: [] }));
preview('/app/activity', language => activityPage({ language, supportEmail, activity: { items: [], page: 1, hasNext: false } }));
preview('/app/account', language => accountPage({ language, supportEmail, email: specialist.expert.email }));

app.get('/preview-controls.js', (_request, reply) => reply.type('application/javascript; charset=utf-8').send(`
  for (const button of document.querySelectorAll(
    'button[type="submit"], #link-start, #sign-out, #s-invites, #s-language, button[data-action], button[data-revoke-key], button[data-revoke-app]'
  )) button.disabled = true;
  document.addEventListener('submit', event => event.preventDefault(), { capture: true });
`));
// The landing serves the three brand files on the same origin in production; the preview serves them from the sources.
for (const logo of ['askhuman-monogram.svg', 'askhuman-wordmark.svg', 'askhuman-logo.svg'])
  app.get(`/experts/assets/${logo}`, async (_request, reply) =>
    reply.type('image/svg+xml').send(await readFile(new URL(`../src/expert-landing/brand/${logo}`, import.meta.url))));

await buildAccountAssets();
registerAssetRoutes(app, new URL('../dist/accounts/assets/', import.meta.url));
await app.listen({ host, port });
process.stdout.write(`Visual portal preview: ${origin}${profilePath}?lang=pt-BR\n`);
