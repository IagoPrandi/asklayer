import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import { buildAccountAssets } from '../src/accounts/build.js';
import { accountPage, activityPage, appsPage, connectPage, keysPage } from '../src/accounts/app-pages.js';
import { consentPage, signInPage } from '../src/accounts/pages.js';
import { portalResponders, registerAssetRoutes, setSecurityHeaders } from '../src/accounts/routes.js';
import type { Language } from '../src/expert-landing/i18n.js';
import { accessDeniedPage, expertPage, expertsPage, queuePage } from '../src/admin/pages.js';
import type { ExpertDetail, ExpertSummary } from '../src/admin/experts.js';
import { historyPage, sessionPage } from '../src/expert-portal/history-pages.js';
import type { HistoryItem, HistorySession } from '../src/expert-portal/history.js';
import { profilePage, settingsPage } from '../src/expert-portal/pages.js';
import type { ExpertView, HistoryView } from '../src/expert-portal/service.js';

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

/** Fictional history: eight sessions in every state, on page 2 of 5, and one session of three rounds with evaluations. */
const historyItem = (n: number, state: HistoryItem['state'], title: string | null, answers: number): HistoryItem => ({
  id: `00000000-0000-4000-8000-00000000000${n}`, startedAt: new Date(Date.UTC(2026, 10, 20 - n, 14, 30)), title, answers,
  rated: state === 'ok' || state === 'attention' ? answers : 0, attention: state === 'attention' ? 2 : 0, met: state === 'ok' ? answers * 4 : 6, assessed: state === 'ok' || state === 'attention' ? answers * 4 : 0, state,
});
const historyView: HistoryView = {
  page: {
    filters: { q: '', period: 'all', status: 'all', sort: 'recent', page: 2 }, total: 97, page: 2, pageCount: 5, pageSize: 20,
    items: [
      historyItem(1, 'ok', 'Inventory planning for a small online store', 3), historyItem(2, 'attention', 'Choosing a message queue for order events', 2),
      historyItem(3, 'pending', 'Reviewing a warehouse picking route', 1), historyItem(4, 'missing', 'Cost of a second distribution centre', 1),
      historyItem(5, 'none', null, 0), historyItem(6, 'ok', 'Supplier contract clauses on late delivery and penalties for a very long title that must stay on one line', 4),
      historyItem(7, 'attention', 'Forecasting seasonal demand', 2), historyItem(8, 'ok', 'Packaging standards for export', 1),
    ],
  },
  summary: {
    total: { met: 40, partiallyMet: 6, notMet: 2, assessed: 48 },
    byCriterion: {
      relevance: { met: 11, partiallyMet: 1, notMet: 0, assessed: 12 }, completeness: { met: 9, partiallyMet: 2, notMet: 1, assessed: 12 },
      clarity: { met: 11, partiallyMet: 1, notMet: 0, assessed: 12 }, usefulness: { met: 9, partiallyMet: 2, notMet: 1, assessed: 12 },
    },
    byMonth: [{ month: '2026-10', met: 18, assessed: 24 }, { month: '2026-11', met: 22, assessed: 24 }],
  },
};
const historySession: HistorySession = {
  title: 'Inventory planning for a small online store', startedAt: new Date('2026-11-19T14:30:00Z'), state: 'attention', whatsappAccepted: true,
  previousId: historyView.page.items[0]!.id, nextId: historyView.page.items[2]!.id,
  rounds: [
    { number: 1, question: 'How often should a store with 300 products recount its stock?', questionAt: new Date('2026-11-19T14:30:00Z'), answer: 'Count fast-moving items monthly and the rest twice a year.', answerAt: new Date('2026-11-19T15:02:00Z'),
      criteria: { relevance: 'met', completeness: 'met', clarity: 'met', usefulness: 'met' }, specialistComment: 'Clear and directly applicable.', commentWithheld: false, answerState: 'rated' },
    { number: 2, question: 'Which tool would you use for the counts?', questionAt: new Date('2026-11-19T15:10:00Z'), answer: 'A spreadsheet is enough up to a few hundred products.', answerAt: new Date('2026-11-19T15:25:00Z'),
      criteria: { relevance: 'met', completeness: 'partially_met', clarity: 'met', usefulness: 'not_met' }, specialistComment: 'It could name one concrete tool.', commentWithheld: false, answerState: 'rated' },
    { number: 3, question: 'And for a second warehouse?', questionAt: new Date('2026-11-19T16:00:00Z'), answer: 'Then a stock system with locations becomes worthwhile.', answerAt: new Date('2026-11-19T16:20:00Z'),
      criteria: null, specialistComment: null, commentWithheld: false, answerState: 'pending' },
  ],
};

/** Fictional admin data: the review queue, the search and one specialist with every block the detail page has. */
const adminChecklist = (done: boolean) => ({ link: done, profile: done, terms: done, free: done });
const adminExpert = (n: number, status: ExpertSummary['status'], done: boolean): ExpertSummary => ({
  id: `10000000-0000-4000-8000-00000000000${n}`, name: `Especialista ${n}`, specialty: 'Software engineering', linkedin: n % 2 ? 'https://www.linkedin.com/in/exemplo' : null,
  status, note: null, profileSaved: n !== 3, checklist: adminChecklist(done), eligible: done && status === 'approved', submittedAt: done ? new Date('2026-11-18T10:00:00Z') : null,
});
const adminItems = [adminExpert(1, 'pending_review', true), adminExpert(2, 'needs_information', false), adminExpert(3, 'approved', true), adminExpert(4, 'suspended', true)];
const adminDetail: ExpertDetail = {
  ...adminItems[0]!, education: 'Computer science', charges: false, pausedAt: null, accountEmail: 'marina@example.test',
  channels: [{ channel: 'whatsapp', destination: '••••4827', active: true, consentAt: new Date('2026-11-18T09:00:00Z'), consentVersion: '1' }],
  history: [{ kind: 'submitted', actor: 'expert', from: null, to: 'pending_review', note: null, createdAt: new Date('2026-11-18T10:00:00Z') }],
  audit: [{ id: 'a1', actor: 'admin@example.test', action: 'expert_information_requested', targetType: 'expert', targetId: adminItems[0]!.id, justification: 'Please describe your logistics experience.', metadata: {}, createdAt: new Date('2026-11-19T10:00:00Z') }],
};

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

preview('/expert/history', language => historyPage(historyView, expertContext(language)));
preview('/expert/history/:id', language => sessionPage(historySession, historyView.page.items[1]!.id, expertContext(language)));
preview('/admin', language => queuePage({ language, supportEmail, queue: { items: adminItems, page: 1, hasNext: true } }));
preview('/admin/experts', language => expertsPage({ language, supportEmail, result: { items: adminItems, page: 1, hasNext: false }, status: undefined, specialty: '' }));
preview('/admin/experts/:id', language => expertPage({ language, supportEmail, expert: adminDetail }));
preview('/admin/denied', language => accessDeniedPage({ language, supportEmail }));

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
