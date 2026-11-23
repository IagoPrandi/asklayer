import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import { buildAccountAssets } from '../src/accounts/build.js';
import { accountPage, activityPage, appsPage, connectPage, keysPage } from '../src/accounts/app-pages.js';
import { consentPage, signInPage } from '../src/accounts/pages.js';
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
const base = {
  link: { kind: 'linked' },
  steps: { link: true, profile: true, terms: true, free: true },
  expert: {
    id: 'visual-preview', name: 'Marina Exemplo', specialty: 'Software engineering',
    education: 'Computer science', email: 'marina@example.test', phone: '+5511907274827',
    linkedin: 'https://www.linkedin.com/in/marina-exemplo', interactionLanguage: 'en', charges: false, reviewStatus: 'approved', reviewNote: null, pausedAt: null,
  },
  number: '••••4827',
  country: 'Brasil',
  phoneCountry: 'BR',
  eligible: true,
  stopped: false,
} satisfies ExpertView;
const specialist = base;

/** The states of the profile, chosen by `?state=`: the example account is shown in each, with no session and no database. */
const states = {
  ativo: { ...base, additionalInformation: 'Logistics and inventory planning.', expert: { ...base.expert, reviewStatus: 'needs_information', reviewNote: 'Describe your logistics experience.' } },
  novo: { ...base, steps: { link: true, profile: false, terms: false, free: false }, eligible: false, expert: { ...base.expert, reviewStatus: 'pending_review' } },
  participacao: { ...base, steps: { link: true, profile: true, terms: false, free: false }, eligible: false, expert: { ...base.expert, reviewStatus: 'pending_review' } },
  pausado: { ...base, eligible: false, expert: { ...base.expert, pausedAt: new Date('2026-11-20T12:00:00Z') } },
  suspenso: { ...base, eligible: false, expert: { ...base.expert, reviewStatus: 'suspended' } },
  stop: { ...base, steps: { ...base.steps, terms: false }, eligible: false, stopped: true },
  semvinculo: { link: { kind: 'none' }, steps: { link: false, profile: false, terms: false, free: false }, eligible: false, stopped: false },
} satisfies Record<string, ExpertView>;
const privacy = { discloseName: true, discloseLocation: false, discloseOrganization: true, publicOrganization: 'Exemplo Ltda', acceptDocuments: false, acceptImages: false, acceptAudio: false, discloseEmail: true, discloseLinkedin: true, version: 1 };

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
const stateOf = (state: unknown): ExpertView => states[(typeof state === 'string' && state in states ? state : 'ativo') as keyof typeof states];
preview(profilePath, (language, { state }) => {
  const view = stateOf(state);
  return profilePage(view, expertContext(language), view.expert ? privacy : undefined);
});
preview(settingsPath, (language, { state }) => settingsPage(stateOf(state), expertContext(language), specialist.expert.email));
preview('/sign-in', (language, { next }) => signInPage({ language, supportEmail, next: typeof next === 'string' ? next : '/expert', localMailDirectory: undefined }));
preview('/consent', language => consentPage({ language, supportEmail, oauthQuery: 'client_id=preview', clientName: 'Claude', redirectHost: 'claude.ai', scopes: ['openid', 'profile', 'email', 'offline_access'], email: specialist.expert.email }));
app.get('/expert/profile', (request, reply) => reply.redirect(request.url.replace('/expert/profile', profilePath)));
// The visual preview has no MCP endpoint. Display the real public address in its connection examples.
preview('/app', (language, { client }) => connectPage({ language, supportEmail, origin: 'https://www.useaskhuman.com', client }));
preview('/app/keys', language => keysPage({ language, supportEmail, keys: [] }));
preview('/app/apps', language => appsPage({ language, supportEmail, apps: [] }));
preview('/app/activity', language => activityPage({ language, supportEmail, activity: { items: [], page: 1, hasNext: false } }));
preview('/app/account', language => accountPage({ language, supportEmail, email: specialist.expert.email }));

app.get('/preview-controls.js', (_request, reply) => reply.type('application/javascript; charset=utf-8').send(`
  for (const button of document.querySelectorAll(
    'button[type="submit"], #link-start, #sign-out, #s-invites, #s-language, #participate, button[data-revoke-key], button[data-revoke-app]'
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
process.stdout.write(`Visual portal preview: ${origin}${profilePath}?lang=pt-BR&state=ativo (states: ${Object.keys(states).join(', ')})\n`);
