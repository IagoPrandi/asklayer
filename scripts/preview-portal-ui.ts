import { readFile } from 'node:fs/promises';
import Fastify from 'fastify';
import { buildAccountAssets } from '../src/accounts/build.js';
import { accountPage, activityPage, appsPage, connectPage, keysPage } from '../src/accounts/app-pages.js';
import { consentPage, signInPage } from '../src/accounts/pages.js';
import { portalResponders, registerAssetRoutes, setSecurityHeaders } from '../src/accounts/routes.js';
import type { Language } from '../src/expert-landing/i18n.js';
import { accessDeniedPage, expertPage, expertsPage, queuePage } from '../src/admin/pages.js';
import type { ExpertDetail, ExpertSummary } from '../src/admin/experts.js';
import { historyPage, sessionNotFoundPage, sessionPage } from '../src/expert-portal/history-pages.js';
import { CRITERIA, HISTORY_PAGE_SIZE, HISTORY_STATUSES, normalizeHistoryQuery, type Criteria, type CriterionLevel, type HistoryCounts, type HistoryItem, type HistoryRound, type HistorySession, type HistoryState, type HistoryStatus, type HistorySummary } from '../src/expert-portal/history.js';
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

/**
 * Fictional history, the prototype's data (docs/portal-especialista-v2/proposta-historico.html): the hand-written sessions of every state plus
 * 109 generated ones, deterministic, so the list has 119 sessions on 6 pages. Search, period, status, sort and page work on this data through
 * the same `normalizeHistoryQuery` the product uses. `?set=poucas` shows the 8 hand-written sessions only and `?set=vazio` none. No database.
 */
type Kind = 'received' | 'pending' | 'missing' | 'none';
type PreviewRound = { asked: Date; answered: Date; q: string; a: string; criteria: Criteria | null; comment: string | null; withheld?: boolean };
type PreviewSession = { id: string; at: Date; title: string; kind: Kind; wa: boolean; rounds: PreviewRound[] };
const NOW = new Date('2026-11-23T12:00:00-03:00');
const DAY = 86_400_000;
const previewId = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const M = 'met', P = 'partially_met', N = 'not_met', X = 'not_assessed';
const levels = (relevance: CriterionLevel, completeness: CriterionLevel, clarity: CriterionLevel, usefulness: CriterionLevel): Criteria => ({ relevance, completeness, clarity, usefulness });
const minutes = (iso: string, plus: number) => new Date(Date.parse(iso) + plus * 60_000);
const round = (asked: string, q: string, answeredAfter: number, a: string, criteria: Criteria | null, comment: string | null, withheld = false): PreviewRound =>
  ({ asked: new Date(asked), q, answered: minutes(asked, answeredAfter), a, criteria, comment, withheld });

const TOKEN = 'idempotency_key_8f3a9c2e7b1d4a6f9e0c5b3a2d1f8e7c6b5a4d3c2b1a0f9e8d7c6b5a4f3e2d1c0b9a8f7e6d5c4b3a2f1e0d9c8b7a6';
const LONG_Q = [
  'Contexto: estamos reestruturando o processamento de pedidos de uma loja virtual de médio porte. Hoje um único serviço recebe o pedido, valida o estoque, cobra o pagamento, emite a nota fiscal e avisa o cliente, tudo na mesma requisição. Nos dias de promoção a requisição passa de 20 segundos, o tempo esgotado do cliente provoca tentativas repetidas e passamos a ver pedidos duplicados e notas emitidas em dobro.',
  `Fatos:\n- O volume médio é de 40 pedidos por minuto e chega a 600 por minuto nas promoções.\n- A cobrança usa um provedor externo que responde em 2 a 9 segundos e às vezes devolve erro temporário.\n- A emissão da nota depende de um serviço da contabilidade que fica indisponível por alguns minutos toda madrugada.\n- Cada tentativa repetida gera uma chave nova, como ${TOKEN}, e por isso o provedor não reconhece a repetição.`,
  'Perguntas:\n1. Qual é a ordem mais segura das etapas: reservar, cobrar, emitir a nota e avisar?\n2. Como desfazer a reserva de estoque quando a cobrança falha depois de uma espera longa?\n3. Em que ponto a nota fiscal deve ser emitida: antes ou depois da confirmação do pagamento?\n4. Como tratar o aviso ao cliente para que ele não receba duas mensagens quando uma etapa é repetida?',
  'Restrições: a equipe tem três pessoas, não podemos parar a loja durante a mudança e o provedor de pagamento não será trocado neste semestre.',
].join('\n\n');
const LONG_A = [
  'Pelo que você descreve, o problema central não é o volume, é fazer tudo na mesma requisição. Eu separaria o pedido em estados e deixaria cada etapa ser repetida com segurança.',
  'Ordem sugerida: 1) aceitar o pedido e responder logo ao cliente com o estado “recebido”; 2) reservar o estoque com prazo de validade; 3) cobrar com a chave de idempotência do pedido; 4) só então emitir a nota; 5) avisar o cliente. A reserva vem antes da cobrança porque desfazer uma reserva é barato e estornar uma cobrança não é.',
  'Chave de idempotência: gere uma única vez, na criação do pedido, e use sempre a mesma em todas as tentativas. Guarde-a junto do pedido. Se o provedor aceitar a chave, repetições passam a devolver o resultado da primeira. Se não aceitar, consulte o estado da cobrança antes de tentar de novo.',
  'Nota fiscal: emita depois da confirmação do pagamento, nunca antes. Como o serviço da contabilidade cai de madrugada, coloque a emissão em uma fila com tentativas espaçadas. O pedido pode ficar como “pago, nota pendente” sem prejuízo para o cliente.',
].join('\n\n');
const LONG_C = 'Resposta muito completa e bem organizada. Tratou cada uma das perguntas na ordem em que foram feitas, deu a justificativa de cada escolha e apontou o que fazer quando algo falha no meio do caminho. A ordem sugerida das etapas e a explicação sobre reservar o estoque antes da cobrança resolveram a dúvida principal do agente. A orientação sobre a chave de idempotência foi precisa e incluiu o caso em que o provedor não a aceita, que era um risco real no contexto descrito. Um ponto de melhoria: a resposta não estimou o esforço de cada etapa para uma equipe de três pessoas, e isso teria ajudado a priorizar.';
/** The longest text that reaches the portal: 4,000 characters (PRD-26, finding 14), one paragraph break every sentence block. */
const BLOCK = 'Descrevo o cenário com todos os detalhes que consegui reunir, para que a resposta não dependa de suposições. ';
const FOUR_THOUSAND = Array.from({ length: 40 }, (_, i) => `${i + 1}. ${BLOCK}`).join('\n').slice(0, 4000);
const FOLLOW: [string, string][] = [['Existe algum risco que eu deva observar?', 'O maior risco é decidir sem medir. Defina um critério de sucesso antes de mudar.'], ['E como validar depois?', 'Compare as mesmas métricas antes e depois e mantenha um caminho de volta.'], ['Vale fazer isso de uma vez ou por etapas?', 'Por etapas. Comece pelo caso de menor risco e use o aprendizado nos demais.']];

const longRounds = Array.from({ length: 14 }, (_, j): PreviewRound => {
  const criteria = levels(M, M, M, M);
  if (j === 3) criteria.completeness = P;
  if (j === 9) { criteria.relevance = N; criteria.usefulness = P; }
  if (j === 6) criteria.clarity = X;
  const [fq, fa] = FOLLOW[j % 3]!;
  return round(minutes('2026-11-21T19:00:00-03:00', j * 22).toISOString(), j === 0 ? LONG_Q : `${fq} (parte ${j + 1})`, 6 + (j % 5) * 3, j === 0 ? LONG_A : j === 5 ? `${fa} ${fa} ${fa} ${fa} ${fa}` : fa, criteria,
    j === 0 ? LONG_C : j === 3 ? 'Faltou dizer como dividir o trabalho entre as etapas.' : j === 9 ? 'Respondeu a outra pergunta e não ajudou a decidir.' : j % 4 === 1 ? null : 'Resposta direta e útil.');
});

const hand: PreviewSession[] = [
  { id: previewId(1), at: new Date('2026-11-22T14:10:00-03:00'), kind: 'received', wa: true, title: 'Escolha entre fila gerenciada e broker próprio para processar pedidos', rounds: [
    round('2026-11-22T14:12:00-03:00', 'Um sistema de pedidos recebe picos de 300 mensagens por segundo. Faz sentido usar uma fila gerenciada ou operar um broker próprio?', 14, 'Com esse volume e uma equipe pequena, eu começaria por uma fila gerenciada. O custo de operar o broker só compensa quando você precisa de ordenação rígida ou latência muito baixa.', levels(M, M, M, M), 'Resposta direta e com o critério de decisão que faltava. Ajudou a descartar o broker próprio.'),
    round('2026-11-22T14:31:00-03:00', 'E como lidar com mensagens duplicadas quando o consumidor reprocessa depois de uma falha?', 13, 'Torne o consumidor idempotente: guarde o identificador da mensagem processada e ignore repetições. Entrega duplicada é normal nesse tipo de fila.', levels(M, P, M, M), 'Explicou a ideia certa. Faltou dizer por quanto tempo guardar os identificadores.'),
    round('2026-11-22T14:50:00-03:00', 'Quanto tempo devo guardar esses identificadores?', 8, 'Pelo menos o dobro do maior atraso possível de reentrega. Na prática, de 24 a 72 horas cobre quase tudo.', levels(M, M, M, M), 'Fechou a lacuna da pergunta anterior, com uma faixa de valores utilizável.'),
  ] },
  { id: previewId(2), at: new Date('2026-11-20T10:02:00-03:00'), kind: 'received', wa: true, title: 'Revisão de um plano de migração de banco de dados sem parada', rounds: [
    round('2026-11-20T10:05:00-03:00', 'O plano é copiar os dados, ativar a escrita dupla por uma semana e depois trocar a leitura. Existe algum risco que não estou vendo?', 26, 'O maior risco é divergência silenciosa entre as duas bases. Compare amostras periodicamente e tenha um caminho de volta testado antes de trocar a leitura.', levels(M, P, P, M), 'Apontou o risco principal. A resposta ficou curta para a complexidade da migração e usou termos que o agente teve de interpretar.'),
    round('2026-11-20T10:40:00-03:00', 'Como comparar as duas bases sem sobrecarregar a produção?', 12, 'Faça amostragem por faixas de identificador, em horário de menor uso, e compare contagens e somas de verificação antes de comparar linha a linha.', levels(M, M, M, X), 'Boa resposta. Não foi possível avaliar a utilidade, porque a decisão ainda depende de testes.'),
    round('2026-11-20T11:05:00-03:00', 'Vale migrar tudo de uma vez ou por partes?', 15, 'Por partes. Comece pela tabela de menor risco e use o aprendizado nas seguintes.', levels(M, N, M, P), 'Não explicou como dividir as partes nem em que ordem, que era o centro da pergunta.'),
  ] },
  { id: previewId(3), at: new Date('2026-11-22T18:20:00-03:00'), kind: 'pending', wa: false, title: 'Boas práticas de cache em uma API de consulta com muitos acessos de leitura', rounds: [
    round('2026-11-22T18:22:00-03:00', 'Uma API de consulta recebe muito mais leitura do que escrita. Onde faz mais sentido colocar o cache: na aplicação ou na borda?', 18, 'Se a resposta é a mesma para muita gente, na borda. Se depende do usuário, na aplicação, com chave que inclua o que varia. Comece pela borda e meça.', null, null),
  ] },
  { id: previewId(4), at: new Date('2026-11-12T09:15:00-03:00'), kind: 'received', wa: false, title: 'Estratégia de testes para uma integração com um provedor de pagamentos', rounds: [
    round('2026-11-12T09:17:00-03:00', 'Como testar uma integração com um provedor de pagamentos sem depender do ambiente real dele?', 16, 'Use o ambiente de testes do provedor para o fluxo principal e um simulador local para falhas e tempo esgotado. Registre as respostas reais para repetir nos testes automáticos.', levels(M, M, M, M), 'Cobriu o fluxo principal e as falhas. Deu um caminho prático para automatizar.'),
    round('2026-11-12T09:40:00-03:00', 'Vale a pena testar também os webhooks?', 9, 'Sim, principalmente a repetição e a chegada fora de ordem. É onde costumam aparecer os defeitos.', levels(M, M, M, M), null),
  ] },
  { id: previewId(5), at: new Date('2026-11-03T18:40:00-03:00'), kind: 'received', wa: false, title: 'Dúvida sobre versionamento de contratos de uma API pública', rounds: [
    round('2026-11-03T18:42:00-03:00', 'Como evoluir uma API pública sem quebrar quem já a usa?', 23, 'Só acrescente campos, nunca mude o sentido de um existente e anuncie a retirada de algo com prazo claro. Uma versão nova só se não houver outro caminho.', levels(M, M, P, M), 'Boa orientação. Alguns termos ficaram abstratos; um exemplo de mudança segura ajudaria.'),
  ] },
  { id: previewId(6), at: new Date('2026-10-28T11:00:00-03:00'), kind: 'missing', wa: false, title: 'Estratégia de deploy gradual para um serviço com muitos clientes', rounds: [
    round('2026-10-28T11:02:00-03:00', 'Como liberar uma mudança arriscada para uma parte dos clientes antes de todos?', 18, 'Use uma liberação gradual por porcentagem, comece com clientes internos e acompanhe erros e latência antes de ampliar.', null, null),
  ] },
  { id: previewId(7), at: new Date('2026-10-20T15:00:00-03:00'), kind: 'none', wa: false, title: 'Escolha de índices para uma consulta lenta em uma tabela grande', rounds: [] },
  { id: previewId(8), at: new Date('2026-11-21T19:00:00-03:00'), kind: 'received', wa: true, title: 'Revisão completa de uma arquitetura de processamento de pedidos, com perguntas e respostas detalhadas', rounds: longRounds },
  { id: previewId(9), at: new Date('2026-11-18T16:00:00-03:00'), kind: 'received', wa: true, title: 'Cuidado com dados pessoais em registros de auditoria', rounds: [
    round('2026-11-18T16:02:00-03:00', 'Posso guardar o e-mail do cliente nos registros de auditoria?', 11, 'Prefira um identificador interno. Se precisar do e-mail, guarde-o mascarado e com prazo de retenção definido.', levels(M, M, M, M), 'O comentário original trazia um contato e foi retido.', true),
  ] },
  { id: previewId(10), at: new Date('2026-11-16T10:00:00-03:00'), kind: 'received', wa: false, title: 'Texto no limite de tamanho, em um só bloco', rounds: [
    round('2026-11-16T10:02:00-03:00', FOUR_THOUSAND, 20, FOUR_THOUSAND, levels(M, P, M, M), `${LONG_C} ${LONG_C}`.slice(0, 1200)),
  ] },
];

const SUBJECTS = ['Dimensionamento de filas', 'Estratégia de cache', 'Plano de migração de banco', 'Versionamento de API', 'Índices de banco de dados', 'Observabilidade de serviços', 'Testes de integração', 'Tratamento de erros em pagamentos', 'Idempotência em webhooks', 'Limites de taxa em APIs', 'Arquitetura orientada a eventos', 'Escolha de linguagem para um serviço', 'Segurança de tokens de acesso', 'Gestão de configuração', 'Liberação gradual de mudanças'];
const QUALS = ['em um sistema de pedidos', 'para uma API pública', 'em uma equipe pequena', 'com picos de acesso', 'em um sistema legado', 'para um produto novo'];
const COMMENTS = { met: ['Resposta direta e útil.', 'Cobriu o que era preciso, com critério claro.', 'Clara e objetiva. Ajudou a decidir.'], partially_met: ['Boa direção, mas faltou detalhar um ponto.', 'Ficou curta para a complexidade do caso.'], not_met: ['Não tratou do ponto central da pergunta.'] };
function mulberry(seed: number): () => number {
  return () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const rand = mulberry(20261123);
const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)]!;
const draw = (): CriterionLevel => { const r = rand(); return r < .8 ? M : r < .93 ? P : r < .97 ? N : X; };
const generated: PreviewSession[] = [];
let clock = NOW.getTime() - 3 * 3_600_000;
for (let i = 0; i < 109; i++) {
  clock -= (0.3 + rand() * 2.1) * DAY;
  const at = new Date(clock), subject = SUBJECTS[i % 15]!, qual = QUALS[(i * 7 + Math.floor(i / 15)) % 6]!;
  const none = rand() < .05, missing = !none && rand() < .035, pending = !none && !missing && NOW.getTime() - at.getTime() < 2.5 * DAY && rand() < .6;
  const count = none ? 0 : 1 + Math.floor(rand() * rand() * 4.4);
  const rounds = Array.from({ length: count }, (_, j): PreviewRound => {
    const asked = new Date(at.getTime() + j * 25 * 60_000);
    const [fq, fa] = FOLLOW[(j + i) % 3]!;
    let criteria: Criteria | null = null, comment: string | null = null;
    if (!missing && !pending) {
      criteria = { relevance: draw(), completeness: draw(), clarity: draw(), usefulness: draw() };
      const worst = Object.values(criteria).includes(N) ? 'not_met' : Object.values(criteria).includes(P) ? 'partially_met' : 'met';
      comment = rand() < .88 ? pick(COMMENTS[worst]) : null;
    }
    return { asked, answered: new Date(asked.getTime() + (5 + rand() * 18) * 60_000), criteria, comment,
      q: j === 0 ? `Como você abordaria ${subject.toLowerCase()} ${qual}?` : fq, a: j === 0 ? `Eu começaria medindo o cenário atual e só então escolheria a solução. Em ${subject.toLowerCase()}, o mais comum é partir da opção mais simples e evoluir quando houver evidência.` : fa };
  });
  generated.push({ id: previewId(100 + i), at, title: `${subject} ${qual}`, kind: none ? 'none' : missing ? 'missing' : pending ? 'pending' : 'received', wa: rand() < .6, rounds });
}
const everySession = [...hand, ...generated].sort((a, b) => b.at.getTime() - a.at.getTime());

const attentionOf = (s: PreviewSession) => s.rounds.reduce((sum, r) => sum + (r.criteria ? Object.values(r.criteria).filter(l => l === P || l === N).length : 0), 0);
const historyStateOf = (s: PreviewSession): HistoryState => s.kind === 'received' ? (attentionOf(s) > 0 ? 'attention' : 'ok') : s.kind;
const itemOf = (s: PreviewSession): HistoryItem => {
  const graded = s.rounds.flatMap(r => r.criteria ? Object.values(r.criteria).filter(l => l !== X) : []);
  return { id: s.id, startedAt: s.at, title: s.title, answers: s.rounds.length, rated: s.rounds.filter(r => r.criteria).length, attention: attentionOf(s),
    met: graded.filter(l => l === M).length, assessed: graded.length, state: historyStateOf(s) };
};
const fold = (value: string) => value.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const inStatus = (s: PreviewSession, status: HistoryStatus) => status === 'all' || (status === 'nofb' ? !['ok', 'attention'].includes(historyStateOf(s)) : historyStateOf(s) === status);
const universeOf = (set: unknown) => set === 'vazio' ? [] : set === 'poucas' ? everySession.filter(s => hand.includes(s)).slice(0, 8) : everySession;

/** The same view the product builds, from the example data: the filters go through `normalizeHistoryQuery`. */
function previewHistoryView(query: Record<string, unknown>): HistoryView {
  const filters = normalizeHistoryQuery(query);
  const since = filters.period === 'all' ? 0 : NOW.getTime() - Number(filters.period) * DAY;
  const searched = universeOf(query.set).filter(s => s.at.getTime() >= since && fold(s.title).includes(fold(filters.q)));
  const scope = searched.filter(s => inStatus(s, filters.status));
  if (filters.sort === 'old') scope.reverse();
  if (filters.sort === 'attention') scope.sort((a, b) => attentionOf(b) - attentionOf(a) || b.at.getTime() - a.at.getTime());
  const pageCount = Math.max(1, Math.ceil(scope.length / HISTORY_PAGE_SIZE));
  const page = Math.min(filters.page, pageCount);
  const counts = Object.fromEntries(HISTORY_STATUSES.map(status => [status, searched.filter(s => inStatus(s, status)).length])) as HistoryCounts;
  const empty = () => ({ met: 0, partiallyMet: 0, notMet: 0, assessed: 0 });
  const total = empty(), byCriterion = Object.fromEntries(CRITERIA.map(c => [c, empty()])) as HistorySummary['byCriterion'], months = new Map<string, { met: number; assessed: number }>();
  for (const s of scope) for (const r of s.rounds) for (const c of CRITERIA) {
    const level = r.criteria?.[c];
    if (!level || level === X) continue;
    const key = level === M ? 'met' : level === P ? 'partiallyMet' : 'notMet';
    for (const target of [total, byCriterion[c]]) { target[key]++; target.assessed++; }
    const month = months.get(s.at.toISOString().slice(0, 7)) ?? { met: 0, assessed: 0 };
    month.assessed++; if (level === M) month.met++;
    months.set(s.at.toISOString().slice(0, 7), month);
  }
  return { page: { filters: { ...filters, page }, items: scope.slice((page - 1) * HISTORY_PAGE_SIZE, page * HISTORY_PAGE_SIZE).map(itemOf), total: scope.length, page, pageCount, pageSize: HISTORY_PAGE_SIZE },
    summary: { total, byCriterion, byMonth: [...months].sort(([a], [b]) => a < b ? -1 : 1).map(([month, value]) => ({ month, ...value })) }, counts };
}
function previewSession(id: string): HistorySession | undefined {
  const index = everySession.findIndex(s => s.id === id);
  const s = everySession[index];
  if (!s) return undefined;
  return { title: s.title, startedAt: s.at, state: historyStateOf(s), whatsappAccepted: s.wa, previousId: everySession[index - 1]?.id ?? null, nextId: everySession[index + 1]?.id ?? null,
    rounds: s.rounds.map((r, i): HistoryRound => ({ number: i + 1, question: r.q, questionAt: r.asked, answer: r.a, answerAt: r.answered, criteria: r.criteria,
      specialistComment: r.withheld ? null : r.comment, commentWithheld: r.withheld === true, answerState: r.criteria ? 'rated' : s.kind === 'pending' ? 'pending' : 'missing' })) };
}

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

const preview = (path: string, render: (language: Language, query: Record<string, unknown>, params: Record<string, string>) => string): void => {
  app.get(path, (request, reply) => {
    const language = negotiate(request, reply);
    const page = render(language, request.query as Record<string, unknown>, request.params as Record<string, string>)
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

preview('/expert/history', (language, query) => historyPage(previewHistoryView(query), expertContext(language)));
preview('/expert/history/:id', (language, _query, { id }) => {
  const session = previewSession(id!);
  return session ? sessionPage(session, id!, expertContext(language)) : sessionNotFoundPage(expertContext(language));
});
preview('/admin', language => queuePage({ language, supportEmail, queue: { items: adminItems, page: 1, hasNext: true } }));
preview('/admin/experts', language => expertsPage({ language, supportEmail, result: { items: adminItems, page: 1, hasNext: false }, status: undefined, specialty: '' }));
preview('/admin/experts/:id', language => expertPage({ language, supportEmail, expert: adminDetail }));
preview('/admin/denied', language => accessDeniedPage({ language, supportEmail }));

app.get('/preview-controls.js', (_request, reply) => reply.type('application/javascript; charset=utf-8').send(`
  for (const button of document.querySelectorAll(
    'button[type="submit"]:not(.hist-apply), #link-start, #sign-out, #s-invites, #s-language, #participate, button[data-revoke-key], button[data-revoke-app]'
  )) button.disabled = true;
  document.addEventListener('submit', event => { if (!event.target.matches('.hist-tools, .language-picker')) event.preventDefault(); }, { capture: true });
`));
// The landing serves the three brand files on the same origin in production; the preview serves them from the sources.
for (const logo of ['askhuman-monogram.svg', 'askhuman-wordmark.svg', 'askhuman-logo.svg'])
  app.get(`/experts/assets/${logo}`, async (_request, reply) =>
    reply.type('image/svg+xml').send(await readFile(new URL(`../src/expert-landing/brand/${logo}`, import.meta.url))));

await buildAccountAssets();
registerAssetRoutes(app, new URL('../dist/accounts/assets/', import.meta.url));
await app.listen({ host, port });
process.stdout.write(`Visual portal preview: ${origin}${profilePath}?lang=pt-BR&state=ativo (states: ${Object.keys(states).join(', ')})\n`);
