import { describe, expect, it } from 'vitest';
import { historyHref, historyPage, sessionNotFoundPage, sessionPage } from '../src/expert-portal/history-pages.js';
import { HISTORY_DEFAULTS, type CriterionLevel, type HistoryFilters, type HistoryItem, type HistoryRound, type HistorySession, type HistoryState, type HistorySummary } from '../src/expert-portal/history.js';
import type { HistoryView } from '../src/expert-portal/service.js';
import { expertPortuguese } from '../src/expert-portal/copy.js';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
type Language = 'en' | 'pt-BR';
const context = (language: Language) => ({ language, supportEmail: 'support@askhuman.test', whatsappNumber: '+15550000009' });
const LANGUAGES = ['en', 'pt-BR'] as const;

const item = (over: Partial<HistoryItem> = {}): HistoryItem => ({ id: ID, startedAt: new Date('2026-11-10T15:00:00Z'), title: 'Queue choice', answers: 2, rated: 2,
  attention: 0, met: 8, assessed: 8, state: 'ok', ...over });
const emptyCount = { met: 0, partiallyMet: 0, notMet: 0, assessed: 0 };
const noSummary = (): HistorySummary => ({ total: { ...emptyCount }, byCriterion: { relevance: { ...emptyCount }, completeness: { ...emptyCount }, clarity: { ...emptyCount }, usefulness: { ...emptyCount } }, byMonth: [] });
const summary = (byMonth: HistorySummary['byMonth'] = []): HistorySummary => ({
  total: { met: 40, partiallyMet: 6, notMet: 2, assessed: 48 },
  byCriterion: { relevance: { met: 12, partiallyMet: 0, notMet: 0, assessed: 12 }, completeness: { met: 8, partiallyMet: 3, notMet: 1, assessed: 12 },
    clarity: { met: 11, partiallyMet: 1, notMet: 0, assessed: 12 }, usefulness: { met: 9, partiallyMet: 2, notMet: 1, assessed: 12 } },
  byMonth });
const counts = { all: 119, ok: 70, attention: 40, nofb: 9 };
const view = (items: HistoryItem[], { page = 1, pageCount = 1, filters = HISTORY_DEFAULTS, total = items.length, sum = summary() }: { page?: number; pageCount?: number; filters?: HistoryFilters; total?: number; sum?: HistorySummary } = {}): HistoryView => ({
  page: { filters: { ...filters, page }, items, total, page, pageCount, pageSize: 20 }, summary: sum, counts });

const round = (over: Partial<HistoryRound> = {}): HistoryRound => ({ number: 1, question: 'Which queue?', questionAt: new Date('2026-11-10T15:00:00Z'), answer: 'Use a managed one.',
  answerAt: new Date('2026-11-10T15:10:00Z'), criteria: { relevance: 'met', completeness: 'partially_met', clarity: 'not_met', usefulness: 'not_assessed' },
  specialistComment: 'Detail the costs.', commentWithheld: false, answerState: 'rated', ...over });
const session = (over: Partial<HistorySession> = {}): HistorySession => ({ title: 'Queue choice', startedAt: new Date('2026-11-10T15:00:00Z'), state: 'attention', whatsappAccepted: false,
  previousId: null, nextId: null, rounds: [round()], ...over });
const levels = (...values: CriterionLevel[]) => ({ relevance: values[0]!, completeness: values[1]!, clarity: values[2]!, usefulness: values[3]! });
const allMet = () => round({ criteria: levels('met', 'met', 'met', 'met') });

describe('M26.5.1 the list', () => {
  const chipOf: Record<HistoryState, [string, string, string]> = {
    ok: ['<span class="chip" ', 'All met', 'Tudo atendido'], attention: ['<span class="chip warn" ', 'Needs attention', 'Pontos de atenção'],
    pending: ['<span class="chip warn" ', 'Awaiting', 'Aguardando'], missing: ['<span class="chip warn" ', 'No feedback', 'Sem feedback'],
    none: ['<span class="chip neutral" ', 'No answers', 'Sem respostas'],
  };

  it.each(Object.entries(chipOf))('shows one chip for the state %s, with its own text and no circle, in both languages', (state, [open, english, portuguese]) => {
    for (const [language, label] of [['en', english], ['pt-BR', portuguese]] as const) {
      const html = historyPage(view([item({ state: state as HistoryState })]), context(language));
      const row = html.match(/<a class="hist-row"[^>]*>.*?<\/a>/s)![0];
      const chips = row.match(/<span class="chip[^"]*" title="[^"]*">([^<]*)<\/span>/g)!;
      expect(chips).toHaveLength(1);
      expect(chips[0]).toContain(open);
      expect(chips[0]).toContain(`>${label}</span>`);
    }
  });

  it('makes the whole row the link, with the date, the title on one line, the number of answers and one chip', () => {
    const html = historyPage(view([item({ answers: 3 }), item({ id: OTHER, answers: 0, state: 'none', title: 'Cache strategy' })]), context('en'));
    const rows = [...html.matchAll(/<a class="hist-row" href="([^"]+)">(.*?)<\/a>/gs)];
    expect(rows.map(match => match[1])).toEqual([`/expert/history/${ID}`, `/expert/history/${OTHER}`]);
    expect(rows[0]![2]).toContain('<time datetime="2026-11-10T15:00:00.000Z">Nov 10</time>');
    expect(rows[0]![2]).toContain('<span class="hist-title" title="Queue choice">Queue choice</span>');
    expect(rows[0]![2]).toContain('<span aria-hidden="true">3 answers</span><span class="sr-only">3 answers</span>');
    expect(rows[1]![2]).toContain('<span aria-hidden="true">No answers</span><span class="sr-only">No answers</span>');
    expect(rows[0]![2]!.match(/class="chip/g)).toHaveLength(1);
    expect(rows[0]![2]).not.toContain('hist-mark');
    expect(historyPage(view([item({ answers: 3 })]), context('pt-BR'))).toContain('<time datetime="2026-11-10T15:00:00.000Z">10 nov</time>');
  });

  it('groups the page by month in Brazilian time, naming the month only (the page does not know the total of the month), and not when sorted by attention', () => {
    // 23:30 in São Paulo on the 30th is already December in UTC: the list reads the month where the specialist lived it.
    const late = item({ id: OTHER, startedAt: new Date('2026-12-01T02:30:00Z') });
    const html = historyPage(view([late, item({ startedAt: new Date('2026-11-29T15:00:00Z') }), item({ startedAt: new Date('2026-10-02T15:00:00Z') })]), context('en'));
    expect(html.match(/<h2 class="hist-month">[^<]*<\/h2>/g)).toEqual(['<h2 class="hist-month">November 2026</h2>', '<h2 class="hist-month">October 2026</h2>']);
    expect(historyPage(view([late]), context('pt-BR'))).toContain('<h2 class="hist-month">Novembro de 2026</h2>');
    expect(html.match(/<h2 class="hist-month">.*?<\/h2>/g)!.join('')).not.toMatch(/\d+ sessions?|<span/);
    expect(historyPage(view([late, item()], { filters: { ...HISTORY_DEFAULTS, sort: 'attention' } }), context('en'))).not.toContain('hist-month');
  });

  it('puts the search, the period and the sort in a GET form with accessible labels, and keeps what was chosen', () => {
    const filters: HistoryFilters = { q: 'caching & "api"', period: '90', status: 'ok', sort: 'old', page: 1 };
    const html = historyPage(view([item()], { filters }), context('pt-BR'));
    const form = html.match(/<form class="hist-tools"[^>]*>.*?<\/form>/s)![0];
    expect(form).toContain('method="get" action="/expert/history" role="search"');
    expect(form).toContain('<span class="sr-only">Buscar por assunto</span><input type="search" name="q" value="caching &amp; &quot;api&quot;" maxlength="80"');
    expect(form).toContain('<span class="sr-only">Período</span><select name="period">');
    expect(form).toContain('<option value="90" selected>Últimos 90 dias</option>');
    expect(form).toContain('<option value="old" selected>Mais antigas</option>');
    expect(form).toContain('<input type="hidden" name="status" value="ok">');
    expect(form).toContain('<button class="button secondary small hist-apply" type="submit">Aplicar</button>');
    expect(historyPage(view([item()]), context('en'))).not.toContain('name="status"');
  });

  it('shows the status filters as links with their counts, marks the active one and keeps the other parameters', () => {
    const filters: HistoryFilters = { q: 'cache', period: '30', status: 'attention', sort: 'old', page: 3 };
    const html = historyPage(view([item()], { filters, page: 3, pageCount: 4, total: 61 }), context('en'));
    const nav = html.match(/<nav class="hist-filters"[^>]*>.*?<\/nav>/s)![0];
    expect([...nav.matchAll(/<a class="hist-filter" href="([^"]+)"( aria-current="true")?>([^<]*)<small>([^<]*)<\/small>/g)].map(m => [m[1], m[2] ?? '', m[3], m[4]])).toEqual([
      ['/expert/history?q=cache&amp;period=30&amp;sort=old', '', 'All', '119'],
      ['/expert/history?q=cache&amp;period=30&amp;status=ok&amp;sort=old', '', 'All met', '70'],
      ['/expert/history?q=cache&amp;period=30&amp;status=attention&amp;sort=old', ' aria-current="true"', 'With attention points', '40'],
      ['/expert/history?q=cache&amp;period=30&amp;status=nofb&amp;sort=old', '', 'No feedback', '9']]);
    expect(historyPage(view([item()]), context('pt-BR'))).toContain('Com pontos de atenção<small>40</small>');
  });

  it('writes the numbers the way the language does', () => {
    const big = view([item()], { total: 1234, pageCount: 62 });
    big.counts.all = 1234;
    expect(historyPage(big, context('en'))).toContain('Showing 1–1 of 1,234 sessions');
    expect(historyPage(big, context('pt-BR'))).toContain('Mostrando 1–1 de 1.234 sessões');
    expect(historyPage(big, context('en'))).toContain('All<small>1,234</small>');
  });

  it('says which sessions are shown, in a status region', () => {
    const html = historyPage(view(Array.from({ length: 19 }, () => item()), { page: 3, pageCount: 6, total: 119 }), context('en'));
    expect(html).toContain('role="status" aria-live="polite">Showing 41–59 of 119 sessions</p>');
    expect(historyPage(view([item()], { total: 1 }), context('pt-BR'))).toContain('Mostrando 1–1 de 1 sessão</p>');
  });

  it('shows the pages of twenty with previous, next and the numbers of the first, the last and the neighbours', () => {
    const filters: HistoryFilters = { q: 'a & b', period: '90', status: 'ok', sort: 'old', page: 1 };
    const html = historyPage(view([item()], { filters, page: 5, pageCount: 9, total: 170 }), context('en'));
    const nav = html.match(/<nav class="hist-pagination"[^>]*>.*?<\/nav>/s)![0];
    const query = 'q=a+%26+b&amp;period=90&amp;status=ok&amp;sort=old';
    expect(nav).toContain(`<a class="hist-step" href="/expert/history?${query}&amp;page=4" rel="prev"><span aria-hidden="true">←</span> Previous</a>`);
    expect(nav).toContain(`<a class="hist-step" href="/expert/history?${query}&amp;page=6" rel="next">Next <span aria-hidden="true">→</span></a>`);
    // 1 … 4 [5] 6 … 9, the current one is not a link
    expect([...nav.matchAll(/<(?:a class="hist-num" href="[^"]*page=(\d+)"|a class="hist-num" href="\/expert\/history\?[^"]*" aria-label|span class="hist-num" aria-current="page")[^>]*>(\d+)<\/(?:a|span)>/g)].map(m => m[2])).toEqual(['1', '4', '5', '6', '9']);
    expect(nav).toContain('<span class="hist-num" aria-current="page">5</span>');
    expect(nav).toContain(`<a class="hist-num" href="/expert/history?${query}" aria-label="Page 1">1</a>`);
    expect(nav.match(/<span class="hist-gap" aria-hidden="true">…<\/span>/g)).toHaveLength(2);
    expect(nav).toContain('<span class="hist-pgstatus">Page 5 of 9</span>');
    expect(historyPage(view([item()], { filters, page: 5, pageCount: 9 }), context('pt-BR'))).toContain('<span class="hist-pgstatus">Página 5 de 9</span>');
    expect(historyPage(view([item()], { filters, page: 5, pageCount: 9 }), context('pt-BR'))).toContain('Próxima <span');
  });

  it('disables the step it cannot take, and shows no pagination for a single page', () => {
    const first = historyPage(view([item()], { page: 1, pageCount: 3 }), context('en'));
    expect(first).toContain('<span class="hist-step" aria-disabled="true"><span aria-hidden="true">←</span> Previous</span>');
    expect(first).not.toContain('rel="prev"');
    expect(first).toContain('rel="next"');
    const last = historyPage(view([item()], { page: 3, pageCount: 3 }), context('en'));
    expect(last).toContain('<span class="hist-step" aria-disabled="true">Next <span');
    expect(last).not.toContain('rel="next"');
    expect(historyPage(view([item()]), context('en'))).not.toContain('hist-pagination');
    expect(historyHref(HISTORY_DEFAULTS, 1)).toBe('/expert/history');
    expect(historyHref(HISTORY_DEFAULTS, 4)).toBe('/expert/history?page=4');
  });

  it('shows the explanation, and no filters at all, when there is no session yet', () => {
    for (const [language, heading] of [['en', 'Your consultations will appear here'], ['pt-BR', 'Suas consultas aparecerão aqui']] as const) {
      const html = historyPage(view([], { total: 0, sum: noSummary() }), context(language));
      expect(html).toContain(`<h2>${heading}</h2>`);
      expect(html).not.toMatch(/hist-tools|hist-filters|hist-rows|hist-aside/);
    }
    expect(historyPage(view([], { total: 0, sum: noSummary() }), context('pt-BR'))).toContain('Quando você responder a uma consulta pelo WhatsApp');
  });

  it('shows the no-result state with a link that clears the filters and keeps the sort', () => {
    const filters: HistoryFilters = { q: 'zzz', period: '30', status: 'ok', sort: 'old', page: 1 };
    const html = historyPage(view([], { filters, total: 0, sum: noSummary() }), context('pt-BR'));
    expect(html).toContain('<h2>Nenhuma sessão encontrada</h2>');
    expect(html).toContain('<a class="button secondary small" href="/expert/history?sort=old">Limpar filtros</a>');
    expect(html).toContain('role="status" aria-live="polite">0 sessões</p>');
    expect(html).toContain('hist-tools');
    expect(html).not.toContain('hist-pagination');
  });

  it('keeps the query when the language changes', () => {
    const filters: HistoryFilters = { q: 'cache', period: '90', status: 'ok', sort: 'old', page: 1 };
    const html = historyPage(view([item()], { filters, page: 2, pageCount: 3 }), context('en'));
    const picker = html.match(/<form class="language-picker"[^>]*>.*?<\/form>/s)![0];
    expect(picker).toContain('action="/expert/history"');
    for (const [name, value] of [['q', 'cache'], ['period', '90'], ['status', 'ok'], ['sort', 'old'], ['page', '2']]) expect(picker).toContain(`<input type="hidden" name="${name}" value="${value}">`);
    expect(picker).not.toContain('name="lang" value');
    expect(sessionPage(session(), ID, context('pt-BR')).match(/<form class="language-picker"[^>]*>/)![0]).toContain(`action="/expert/history/${ID}"`);
  });
});

describe('M26.5.2 the ratings summary', () => {
  it('says how many criteria were met, with one bar for each, a legend and the scope, and no "based on" paragraph', () => {
    const html = historyPage(view([item()]), context('en'));
    const aside = html.match(/<aside class="hist-aside".*?<\/aside>/s)![0];
    expect(aside).toContain('<strong>40 of 48</strong><span>criteria met</span>');
    expect(aside).toContain('Considers all your sessions.');
    expect(aside.match(/<svg class="hist-bar"/g)).toHaveLength(4);
    expect(aside).toContain('aria-label="Completeness: 8 met, 3 partially met, 1 not met"');
    expect(aside).toContain('<i class="met"></i>Met</li><li><i class="partially_met"></i>Partially met</li><li><i class="not_met"></i>Not met');
    expect(aside).toContain('<summary>How the evaluation works</summary>');
    expect(aside).not.toMatch(/Based on|Baseado em|based on/i);
    expect(historyPage(view([item()]), context('pt-BR'))).toContain('<strong>40 de 48</strong><span>critérios atendidos</span>');
    expect(historyPage(view([item()]), context('pt-BR'))).toContain('Como funciona a avaliação');
  });

  it('draws the bars as SVG with attributes: met solid, partial hatched, not met apart, in proportion', () => {
    const aside = historyPage(view([item()]), context('en')).match(/<aside class="hist-aside".*?<\/aside>/s)![0];
    const completeness = aside.match(/<svg class="hist-bar"[^>]*aria-label="Completeness[^"]*">.*?<\/svg>/s)![0];
    // 8 of 12 met, 3 partial, 1 not met, over 300 units
    expect(completeness).toContain('<rect class="met" x="0.00" y="0" width="200.00" height="10"/>');
    expect(completeness).toContain('<rect class="partially_met" x="200.00" y="0" width="75.00" height="10" fill="url(#hist-hatch-completeness)"/>');
    expect(completeness).toContain('<rect class="not_met" x="275.00" y="0" width="25.00" height="10"/>');
    expect(completeness).toContain('<pattern id="hist-hatch-completeness"');
    const relevance = aside.match(/<svg class="hist-bar"[^>]*aria-label="Relevance[^"]*">.*?<\/svg>/s)![0];
    expect(relevance).not.toContain('class="partially_met" x');
    expect(relevance).not.toContain('class="not_met" x');
    expect(aside).toContain('12 of 12 met');
  });

  it('shows the months only with two or more, as a percentage over each bar', () => {
    const one = historyPage(view([item()], { sum: summary([{ month: '2026-11', met: 22, assessed: 24 }]) }), context('en'));
    expect(one).not.toContain('hist-trend');
    expect(one).not.toContain('Met by month');
    const two = historyPage(view([item()], { sum: summary([{ month: '2026-10', met: 18, assessed: 24 }, { month: '2026-11', met: 22, assessed: 24 }]) }), context('en'));
    expect(two).toContain('<p class="hist-sub">Met by month</p>');
    expect(two).toContain('<span class="hist-val">75%</span><svg class="hist-col" width="26" height="45"');
    expect(two).toContain('<span class="hist-val">92%</span><svg class="hist-col" width="26" height="55"');
    expect(two).toContain('<span class="hist-m">Oct</span>');
    expect(two).toContain('aria-label="Share of criteria met by month: October 2026, 75%; November 2026, 92%"');
    expect(historyPage(view([item()], { sum: summary([{ month: '2026-10', met: 18, assessed: 24 }, { month: '2026-11', met: 22, assessed: 24 }]) }), context('pt-BR'))).toContain('Atendidos por mês');
  });

  it('keeps the last twelve months only', () => {
    const months = Array.from({ length: 15 }, (_, index) => ({ month: `${2025 + Math.floor((index + 9) / 12)}-${String(((index + 9) % 12) + 1).padStart(2, '0')}`, met: 5, assessed: 10 }));
    const html = historyPage(view([item()], { sum: summary(months) }), context('en'));
    expect(html.match(/class="hist-trend-col"/g)).toHaveLength(12);
  });

  it('tells apart an empty list from a list with nothing evaluated', () => {
    const none = historyPage(view([], { total: 0, sum: noSummary(), filters: { ...HISTORY_DEFAULTS, q: 'x' } }), context('en'));
    expect(none).toContain('Your evaluations appear here after the first evaluated session.');
    expect(none).toContain('No evaluations yet');
    expect(none).not.toContain('hist-headline');
    const unrated = historyPage(view([item({ state: 'pending' })], { sum: noSummary() }), context('pt-BR'));
    expect(unrated).toContain('Nenhuma resposta da lista tem avaliação do agente.');
    expect(unrated).toContain('Sem avaliações ainda');
  });

  it('says whether the summary covers every session or only the list', () => {
    expect(historyPage(view([item()], { filters: { ...HISTORY_DEFAULTS, status: 'ok' } }), context('pt-BR'))).toContain('Considera só as sessões da lista, com os filtros aplicados.');
    expect(historyPage(view([item()], { filters: { ...HISTORY_DEFAULTS, sort: 'old' } }), context('pt-BR'))).toContain('Considera todas as suas sessões.');
  });
});

describe('M26.5.3 the session', () => {
  it('shows the question on the left, the answer on the right and the evaluation under the answer', () => {
    const html = sessionPage(session({ whatsappAccepted: true }), ID, context('pt-BR'));
    const turn = html.match(/<div class="hist-turn" data-attention="1">.*?<\/div><\/div><\/div>/s)![0];
    expect(turn.indexOf('hist-msg q')).toBeLessThan(turn.indexOf('hist-msg a'));
    expect(turn.indexOf('hist-msg a')).toBeLessThan(turn.indexOf('hist-fbk'));
    expect(turn).toContain('<p class="hist-text" data-clamp="6">Which queue?</p><span class="hist-by">Agente · 12:00</span>');
    expect(turn).toContain('<p class="hist-text" data-clamp="6">Use a managed one.</p><span class="hist-by">Você · 12:10</span>');
    expect(turn).toContain('<span>Avaliação do agente</span><span>Também enviada ao seu WhatsApp</span>');
    expect(html).toContain('role="log" tabindex="0" aria-label="Conversa da sessão"');
    expect(html).toContain('<a class="hist-crumb" href="/expert/history"><span aria-hidden="true">←</span> Histórico</a>');
  });

  it('shows the four criteria as pills with a glyph, the level only when it is not met, and where the evaluation went', () => {
    const html = sessionPage(session(), ID, context('en'));
    const pills = [...html.matchAll(/<li class="hist-pill (\w+)"[^>]*><span class="hist-mark \w+" aria-hidden="true">(.)<\/span>([^<]*)(?:<span class="hist-level"> · ([^<]*)<\/span>)?<span class="sr-only">: ([^<]*)<\/span><\/li>/g)].map(m => m.slice(1));
    expect(pills).toEqual([['met', '✓', 'Relevance', undefined, 'Met'], ['partially_met', '~', 'Completeness', 'partial', 'Partially met'],
      ['not_met', '✕', 'Clarity', 'not met', 'Not met'], ['not_assessed', '–', 'Usefulness', 'not assessed', 'Not assessed']]);
    expect(html).toContain('<span>Only in the portal</span>');
    expect(html).not.toContain('Also sent to your WhatsApp');
    expect(sessionPage(session({ whatsappAccepted: true }), ID, context('en'))).toContain('<span>Also sent to your WhatsApp</span>');
    expect(sessionPage(session(), ID, context('pt-BR'))).toContain('Completude<span class="hist-level"> · parcial</span>');
  });

  it('shows the comment folded to three lines, and the withheld note when the privacy check kept it back', () => {
    const html = sessionPage(session(), ID, context('en'));
    expect(html).toContain('<div class="hist-note"><p class="hist-comment" data-clamp="3">Detail the costs.</p></div>');
    const withheld = sessionPage(session({ rounds: [round({ commentWithheld: true, specialistComment: 'Write to ana@example.com' })] }), ID, context('pt-BR'));
    expect(withheld).toContain('<div class="hist-note withheld"><p>Comentário retido pela verificação de privacidade</p></div>');
    expect(withheld).not.toContain('ana@example.com');
    expect(sessionPage(session({ rounds: [round({ commentWithheld: true })] }), ID, context('en'))).toContain('Comment withheld by the privacy check');
    expect(sessionPage(session({ rounds: [round({ specialistComment: null }), round({ specialistComment: null })] }), ID, context('en')).match(/class="hist-note/g)).toBeNull();
    expect(sessionPage(session({ rounds: [round({ specialistComment: 'No contact here' })] }), ID, context('en'))).not.toContain('withheld');
  });

  it('says that an answer is awaited or has no evaluation, and that a session without answers has none', () => {
    const pending = sessionPage(session({ state: 'pending', rounds: [round({ criteria: null, specialistComment: null, answerState: 'pending' })] }), ID, context('pt-BR'));
    expect(pending).toContain('<div class="hist-wait">Aguardando a avaliação do agente. Ela aparece aqui quando for registrada.</div>');
    expect(pending).not.toContain('hist-fbk');
    const missing = sessionPage(session({ state: 'missing', rounds: [round({ criteria: null, specialistComment: null, answerState: 'missing', question: null })] }), ID, context('pt-BR'));
    expect(missing).toContain('<div class="hist-wait warn">Sem avaliação: o agente não registrou o feedback desta resposta.</div>');
    expect(missing).toContain('Pergunta indisponível');
    const none = sessionPage(session({ state: 'none', rounds: [] }), ID, context('pt-BR'));
    expect(none).toContain('Você aceitou a consulta, mas a sessão terminou sem uma resposta enviada. Sem resposta, não há avaliação.');
    expect(none).toContain('Sem respostas');
    expect(none).not.toMatch(/hist-turn|hist-fbk|hist-wait|hist-toolbar/);
    expect(sessionPage(session({ state: 'none', rounds: [] }), ID, context('en'))).toContain('class="chip neutral"');
  });

  it('shows the state and the criteria met in the header, counting only the criteria that were assessed', () => {
    const html = sessionPage(session({ rounds: [round(), allMet()] }), ID, context('en'));
    // round 1: met, partial, not met, not assessed (3 assessed, 1 met); round 2: 4 of 4
    expect(html).toContain('<li>5 of 7 criteria met</li>');
    expect(html).toContain('<li>2 answers</li>');
    expect(html).toContain('<time datetime="2026-11-10T15:00:00.000Z">November 10, 2026 at 12:00 PM</time>');
    expect(html).toContain('<span class="chip warn" title="Some criteria were partially met or not met">Needs attention</span>');
    expect(sessionPage(session({ rounds: [round({ criteria: levels('not_assessed', 'not_assessed', 'not_assessed', 'not_assessed') })] }), ID, context('en'))).not.toContain('criteria met');
    expect(sessionPage(session({ rounds: [round({ criteria: null, answerState: 'pending' })] }), ID, context('en'))).not.toContain('criteria met');
  });

  it('links the neighbours and the way back, and gives the not-found page no id', () => {
    const html = sessionPage(session({ previousId: OTHER, nextId: ID }), ID, context('pt-BR'));
    expect(html).toContain(`<a href="/expert/history/${OTHER}" rel="prev"><span aria-hidden="true">←</span> Anterior</a>`);
    expect(html).toContain(`<a href="/expert/history/${ID}" rel="next">Seguinte <span aria-hidden="true">→</span></a>`);
    expect(sessionPage(session(), ID, context('en'))).not.toMatch(/rel="(prev|next)"/);
    for (const language of LANGUAGES) expect(sessionNotFoundPage(context(language))).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
    expect(sessionNotFoundPage(context('pt-BR'))).toContain('Consulta não encontrada.');
  });

  it('names the round only when the session has six or more, and then offers the tools of a long session', () => {
    const few = sessionPage(session({ rounds: Array.from({ length: 5 }, (_, index) => round({ number: index + 1 })) }), ID, context('en'));
    expect(few).not.toContain('round 1');
    expect(few).not.toContain('hist-toolbar');
    const many = sessionPage(session({ rounds: Array.from({ length: 14 }, (_, index) => round({ number: index + 1, criteria: index === 3 ? levels('met', 'met', 'met', 'met') : round().criteria })) }), ID, context('en'));
    expect(many).toContain('Agent · round 1 · 12:00');
    expect(many).toContain('Agent · round 14 · 12:00');
    expect(many).toContain('<div class="hist-toolbar" role="toolbar" aria-label="Conversation tools" hidden>');
    expect(many).toContain('data-action="expand" aria-pressed="false">Expand all</button>');
    expect(many).toContain('data-action="attention" aria-pressed="false">Only with attention points (13)</button>');
    expect(many).toContain('<p role="status" aria-live="polite" data-total="14" data-attention="13" data-base="14 rounds">14 rounds</p>');
    expect(many.match(/data-attention="[01]">/g)).toHaveLength(14);
    expect(sessionPage(session({ rounds: Array.from({ length: 14 }, (_, index) => round({ number: index + 1 })) }), ID, context('pt-BR'))).toContain('Só com pontos de atenção (14)');
  });

  it('offers the tools for a long text as well, and no attention button when no round needs attention', () => {
    const long = sessionPage(session({ rounds: [round({ answer: 'x'.repeat(601), criteria: levels('met', 'met', 'met', 'met') })] }), ID, context('en'));
    expect(long).toContain('hist-toolbar');
    expect(long).not.toContain('data-action="attention"');
    expect(sessionPage(session({ rounds: [round({ question: 'q'.repeat(600), answer: 'a'.repeat(600) })] }), ID, context('en'))).not.toContain('hist-toolbar');
    expect(sessionPage(session({ rounds: [round({ question: 'q'.repeat(601) })] }), ID, context('en'))).toContain('hist-toolbar');
  });

  it('leaves the folding to the script: the text is whole and the button, with no character count, is the script own', () => {
    const html = sessionPage(session({ rounds: [round({ answer: 'x '.repeat(2000) })] }), ID, context('en'));
    expect(html).toContain(`<p class="hist-text" data-clamp="6">${'x '.repeat(2000)}</p>`);
    const body = html.slice(html.indexOf('<div class="hist-session">'), html.indexOf('</main>'));
    expect(body).not.toMatch(/hist-more|hist-fold|Show all|Mostrar tudo/);
    expect(body).not.toMatch(/\d+\s*(characters|caracteres|chars)/i);
    expect(body).not.toMatch(/data-(chars|length|count)/);
    const script = JSON.parse(html.match(/data-messages="([^"]*)"/)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Record<string, string>;
    expect(script.HIST_SHOW_ALL).toBe('Show all');
    expect(script.HIST_SHOW_LESS).toBe('Show less');
    expect(Object.entries(script).filter(([key]) => key.startsWith('HIST_')).every(([, value]) => !/\{(chars|length|count)\}/.test(value))).toBe(true);
    const portuguese = JSON.parse(sessionPage(session(), ID, context('pt-BR')).match(/data-messages="([^"]*)"/)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, '&')) as Record<string, string>;
    expect([portuguese.HIST_SHOW_ALL, portuguese.HIST_SHOW_LESS, portuguese.HIST_EXPAND_ALL, portuguese.HIST_COLLAPSE_ALL, portuguese.HIST_ROUNDS_SHOWN])
      .toEqual(['Mostrar tudo', 'Mostrar menos', 'Expandir tudo', 'Recolher tudo', 'Mostrando {shown} de {total} rodadas']);
  });
});

describe('M26.5 safety and text', () => {
  const evil = `<script>alert(1)</script> "quoted" & 'single'`;
  const escaped = '&lt;script&gt;alert(1)&lt;/script&gt; &quot;quoted&quot; &amp; &#39;single&#39;';

  it.each(LANGUAGES)('escapes the title, the question, the answer and the comment in %s, and never writes HTML from the database', language => {
    const list = historyPage(view([item({ title: evil })], { filters: { ...HISTORY_DEFAULTS, q: evil } }), context(language));
    expect(list).toContain(escaped);
    expect(list).not.toContain('<script>alert');
    const html = sessionPage(session({ title: evil, rounds: [round({ question: evil, answer: evil, specialistComment: evil })] }), ID, context(language));
    expect(html.split(escaped).length - 1).toBe(4);
    expect(html).not.toContain('<script>alert');
    for (const page of [list, html]) expect(page.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
  });

  it('writes no style attribute, no inline script and no event handler in any page, because the policy forbids them', () => {
    const pages = [
      historyPage(view([item(), item({ state: 'none', answers: 0 })], { page: 2, pageCount: 6, total: 119, sum: summary([{ month: '2026-10', met: 18, assessed: 24 }, { month: '2026-11', met: 22, assessed: 24 }]) }), context('en')),
      historyPage(view([], { total: 0, sum: noSummary() }), context('pt-BR')),
      sessionPage(session({ rounds: Array.from({ length: 8 }, (_, index) => round({ number: index + 1 })) }), ID, context('pt-BR')),
      sessionPage(session({ state: 'none', rounds: [] }), ID, context('en')),
      sessionNotFoundPage(context('en')),
    ];
    for (const html of pages) {
      expect(html).not.toMatch(/\sstyle=/);
      expect(html).not.toMatch(/\son[a-z]+=/);
      expect(html).not.toMatch(/javascript:/i);
      expect(html.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
      expect(html).not.toMatch(/<script[^>]*>[^<]+<\/script>/);
    }
  });

  it('names a session without a summary by its date, in each language, and never by the question', () => {
    const untitled = view([item({ title: null })]);
    expect(historyPage(untitled, context('en'))).toContain('Consultation on November 10');
    expect(historyPage(untitled, context('pt-BR'))).toContain('Consulta de 10 de novembro');
    expect(sessionPage(session({ title: null, rounds: [round({ question: 'private question text' })] }), ID, context('en'))).toContain('<h1>Consultation on November 10</h1>');
    expect(sessionPage(session({ title: null }), ID, context('pt-BR'))).toContain('<h1>Consulta de 10 de novembro</h1>');
    expect(historyPage(untitled, context('en'))).not.toContain('Which queue');
  });

  it('reads the day in Brazilian time', () => {
    // 01:30 UTC on the 11th is 22:30 on the 10th in São Paulo
    const late = new Date('2026-11-11T01:30:00Z');
    expect(historyPage(view([item({ title: null, startedAt: late })]), context('en'))).toContain('Consultation on November 10');
    expect(sessionPage(session({ startedAt: late }), ID, context('pt-BR'))).toContain('10 de novembro de 2026 às 22:30');
  });

  it('counts the answers of a row in full words in English and short in Portuguese, for one, several and none', () => {
    const counts = (answers: number, language: 'en' | 'pt-BR') => historyPage(view([item({ answers })]), context(language)).match(/<span class="hist-answers"><span aria-hidden="true">([^<]*)<\/span><span class="sr-only">([^<]*)<\/span>/)!.slice(1);
    expect(counts(1, 'en')).toEqual(['1 answer', '1 answer']);
    expect(counts(14, 'en')).toEqual(['14 answers', '14 answers']);
    expect(counts(0, 'en')).toEqual(['No answers', 'No answers']);
    expect(counts(1, 'pt-BR')).toEqual(['1 resp.', '1 resposta']);
    expect(counts(14, 'pt-BR')).toEqual(['14 resp.', '14 respostas']);
    expect(counts(0, 'pt-BR')).toEqual(['sem resp.', 'Sem respostas']);
    expect(historyPage(view([item({ answers: 3 })]), context('en'))).not.toContain('ans.');
  });

  it('translates every new message into Portuguese, with its accents', () => {
    const pairs: [string, string][] = [
      ['Your consultations and the evaluation the agent gave your answers.', 'Suas consultas e a avaliação que o agente deu às suas respostas.'], ['Search by subject', 'Buscar por assunto'], ['Period', 'Período'],
      ['Sort by', 'Ordenar por'], ['Apply', 'Aplicar'], ['Filter sessions', 'Filtrar sessões'], ['All time', 'Todo o período'], ['Last 30 days', 'Últimos 30 dias'], ['Last 90 days', 'Últimos 90 dias'],
      ['Last 180 days', 'Últimos 180 dias'], ['Most recent', 'Mais recentes'], ['Oldest', 'Mais antigas'], ['Attention first', 'Pontos de atenção primeiro'], ['All', 'Todas'],
      ['All met', 'Tudo atendido'], ['Needs attention', 'Pontos de atenção'], ['Awaiting', 'Aguardando'], ['No feedback', 'Sem feedback'], ['No answers', 'Sem respostas'],
      ['With attention points', 'Com pontos de atenção'], ['{count} ans.', '{count} resp.'], ['no ans.', 'sem resp.'], ['{count} session', '{count} sessão'], ['{count} sessions', '{count} sessões'],
      ['{count} round', '{count} rodada'], ['{count} rounds', '{count} rodadas'], ['Showing {from}–{to} of {total}', 'Mostrando {from}–{to} de {total}'], ['List pages', 'Páginas da lista'],
      ['Page {number}', 'Página {number}'], ['Previous', 'Anterior'], ['Next', 'Próxima'], ['Your consultations will appear here', 'Suas consultas aparecerão aqui'],
      ['No sessions found', 'Nenhuma sessão encontrada'], ['Clear filters', 'Limpar filtros'], ['Your evaluations', 'Suas avaliações'], ['No evaluations yet', 'Sem avaliações ainda'],
      ['{met} of {assessed}', '{met} de {assessed}'], ['criteria met', 'critérios atendidos'], ['Met by month', 'Atendidos por mês'], ['How the evaluation works', 'Como funciona a avaliação'],
      ['Other sessions', 'Outras sessões'], ['Previous session', 'Anterior'], ['Next session', 'Seguinte'], ['Session conversation', 'Conversa da sessão'], ['Conversation tools', 'Ferramentas da conversa'],
      ['Expand all', 'Expandir tudo'], ['Collapse all', 'Recolher tudo'], ['Show all', 'Mostrar tudo'], ['Show less', 'Mostrar menos'], ['Agent', 'Agente'], ['You', 'Você'],
      ['round {number}', 'rodada {number}'], ['Also sent to your WhatsApp', 'Também enviada ao seu WhatsApp'], ['Only in the portal', 'Só no portal'], ['partial', 'parcial'],
      ['not met', 'não atendido'], ['not assessed', 'não avaliado'], ['Comment withheld by the privacy check', 'Comentário retido pela verificação de privacidade'],
      ['History | AskHuman', 'Histórico | AskHuman'], ['Consultation | AskHuman', 'Consulta | AskHuman'], ['Consultation on {date}', 'Consulta de {date}'],
    ];
    for (const [english, portuguese] of pairs) expect((expertPortuguese as Record<string, string>)[english], english).toBe(portuguese);
    const html = historyPage(view([item()], { sum: summary([{ month: '2026-10', met: 18, assessed: 24 }, { month: '2026-11', met: 22, assessed: 24 }]) }), context('pt-BR'));
    expect(html).not.toMatch(/Needs attention|All met|criteria met|Showing|Search by|Clear filters|Met by month|Previous|Your evaluations/);
  });
});
