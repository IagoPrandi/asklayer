import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from '../accounts/copy.js';
import {
  CRITERIA, HISTORY_DEFAULTS, HISTORY_PERIODS, HISTORY_SORTS, HISTORY_STATUSES, type Criterion, type CriterionLevel, type HistoryFilters, type HistoryPage,
  type HistoryRound, type HistorySession, type HistoryState, type HistorySummary,
} from './history.js';
import { HISTORY_PATH, frame, type ExpertPageContext } from './pages.js';
import type { HistoryView } from './service.js';

/**
 * The pages of the history (PRD-26 M26.5): the dense list with its filters, pagination and ratings summary, and one session as a
 * conversation. The pages work without JavaScript (a GET form and links); `expert.js` only adds the behaviour that needs a
 * measurement or a choice made in the browser (folding long texts, the tools of a long session, submitting a select).
 * Every value that comes from the database goes through `escapeHtml`. Nothing is inline: the content security policy allows
 * neither `style` nor `<script>`, so the bars are SVG with attributes and the text is clamped by classes the script adds.
 */

/** The product runs on Brazilian time, so dates and months are read in it whatever the server clock says. */
const TIME_ZONE = 'America/Sao_Paulo';
const formatter = (language: Language, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(language, { ...options, timeZone: TIME_ZONE });
const capitalised = (value: string) => value.charAt(0).toLocaleUpperCase() + value.slice(1);
const timeTag = (date: Date, shown: string) => `<time datetime="${date.toISOString()}">${escapeHtml(shown)}</time>`;

/** Day and short month as the list shows them: "Nov 10" in English, "10 nov" in Portuguese. */
const shortDay = (date: Date, language: Language) => formatter(language, { day: 'numeric', month: 'short' }).format(date).replace(/\./g, '').replace(/ de /, ' ');
const monthOf = (date: Date, language: Language) => capitalised(formatter(language, { month: 'long', year: 'numeric' }).format(date));
const monthKeyOf = (date: Date) => {
  const parts = formatter('en', { year: 'numeric', month: '2-digit' }).formatToParts(date);
  return `${parts.find(part => part.type === 'year')!.value}-${parts.find(part => part.type === 'month')!.value}`;
};
const fullDate = (date: Date, language: Language) => formatter(language, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
const hourOf = (date: Date, language: Language) => formatter(language, { hour: '2-digit', minute: '2-digit' }).format(date);
const monthDay = (date: Date, language: Language) => formatter(language, { day: 'numeric', month: 'long' }).format(date);

const criterionLabels = { relevance: 'Relevance', completeness: 'Completeness', clarity: 'Clarity', usefulness: 'Usefulness' } as const satisfies Record<Criterion, AccountMessage>;
const levelLabels: Record<CriterionLevel, AccountMessage> = { met: 'Met', partially_met: 'Partially met', not_met: 'Not met', not_assessed: 'Not assessed' };
/** What a pill adds after the criterion when it is not met; a met criterion says nothing more. */
const levelShort: Record<Exclude<CriterionLevel, 'met'>, AccountMessage> = { partially_met: 'partial', not_met: 'not met', not_assessed: 'not assessed' };
const levelGlyph: Record<CriterionLevel, string> = { met: '✓', partially_met: '~', not_met: '✕', not_assessed: '–' };

/** One chip for the state of a session; the text always says the state, the colour only reinforces it. */
const stateChips: Record<HistoryState, { tone: string; label: AccountMessage; hint: AccountMessage }> = {
  ok: { tone: '', label: 'All met', hint: 'Every evaluated criterion was met' },
  attention: { tone: ' warn', label: 'Needs attention', hint: 'Some criteria were partially met or not met' },
  pending: { tone: ' warn', label: 'Awaiting', hint: 'Waiting for the agent to record the evaluation' },
  missing: { tone: ' warn', label: 'No feedback', hint: 'The agent did not record the evaluation' },
  none: { tone: ' neutral', label: 'No answers', hint: 'The session ended without a sent answer' },
};

/** The title of a session; a session without an invitation summary is named by its date, never by the question (D-E26-6). */
function titleOf(title: string | null, startedAt: Date, language: Language): string {
  return title ?? text('Consultation on {date}', language, { date: monthDay(startedAt, language) });
}

/** The list address for a set of filters: only what differs from the default travels, and the page only after the first. */
export function historyHref(filters: HistoryFilters, page: number): string {
  const query = new URLSearchParams();
  if (filters.q !== HISTORY_DEFAULTS.q) query.set('q', filters.q);
  for (const key of ['period', 'status', 'sort'] as const) if (filters[key] !== HISTORY_DEFAULTS[key]) query.set(key, filters[key]);
  if (page > 1) query.set('page', String(page));
  const search = query.toString();
  return search === '' ? HISTORY_PATH : `${HISTORY_PATH}?${search}`;
}

type Translate = (message: AccountMessage, params?: Record<string, string>) => string;
const translator = (language: Language): Translate => (message, params) => escapeHtml(text(message, language, params));

const chip = (state: HistoryState, t: Translate) => `<span class="chip${stateChips[state].tone}" title="${t(stateChips[state].hint)}">${t(stateChips[state].label)}</span>`;

const filterLabels: Record<(typeof HISTORY_STATUSES)[number], AccountMessage> = { all: 'All', ok: 'All met', attention: 'With attention points', nofb: 'No feedback' };
const periodLabels: Record<(typeof HISTORY_PERIODS)[number], AccountMessage> = { all: 'All time', '30': 'Last 30 days', '90': 'Last 90 days', '180': 'Last 180 days' };
const sortLabels: Record<(typeof HISTORY_SORTS)[number], AccountMessage> = { recent: 'Most recent', old: 'Oldest', attention: 'Attention first' };

const isFiltered = (filters: HistoryFilters) => filters.q !== HISTORY_DEFAULTS.q || filters.period !== HISTORY_DEFAULTS.period || filters.status !== HISTORY_DEFAULTS.status;

function sessionsLabel(count: number, language: Language, t: Translate): string {
  const shown = new Intl.NumberFormat(language).format(count);
  return t(count === 1 ? '{count} session' : '{count} sessions', { count: shown });
}

function controls({ filters }: HistoryPage, counts: HistoryView['counts'], language: Language, t: Translate): string {
  const options = <T extends string>(values: readonly T[], labels: Record<T, AccountMessage>, current: T) =>
    values.map(value => `<option value="${value}"${value === current ? ' selected' : ''}>${t(labels[value])}</option>`).join('');
  const number = new Intl.NumberFormat(language);
  const chips = HISTORY_STATUSES.map(status => `<a class="hist-filter" href="${escapeHtml(historyHref({ ...filters, status }, 1))}"${status === filters.status ? ' aria-current="true"' : ''}>${t(filterLabels[status])}<small>${number.format(counts[status])}</small></a>`);
  return `<form class="hist-tools" method="get" action="${HISTORY_PATH}" role="search">
<label class="hist-search"><span class="sr-only">${t('Search by subject')}</span><input type="search" name="q" value="${escapeHtml(filters.q)}" maxlength="80" placeholder="${t('Search by subject')}" autocomplete="off"></label>
<label><span class="sr-only">${t('Period')}</span><select name="period">${options(HISTORY_PERIODS, periodLabels, filters.period)}</select></label>
<label><span class="sr-only">${t('Sort by')}</span><select name="sort">${options(HISTORY_SORTS, sortLabels, filters.sort)}</select></label>
${filters.status === 'all' ? '' : `<input type="hidden" name="status" value="${filters.status}">`}
<button class="button secondary small hist-apply" type="submit">${t('Apply')}</button>
</form>
<nav class="hist-filters" aria-label="${t('Filter sessions')}">${chips.join('')}</nav>`;
}

function row(item: HistoryPage['items'][number], language: Language, t: Translate): string {
  const full = item.answers === 0 ? t('No answers') : t(item.answers === 1 ? '{count} answer' : '{count} answers', { count: String(item.answers) });
  // English shows the full words; Portuguese keeps the short "resp." (the two abbreviation keys exist only for it, so English never shows "ans.").
  const count = language !== 'pt-BR' ? full : item.answers === 0 ? t('no ans.') : t('{count} ans.', { count: String(item.answers) });
  const title = escapeHtml(titleOf(item.title, item.startedAt, language));
  return `<li><a class="hist-row" href="${HISTORY_PATH}/${escapeHtml(item.id)}"><span class="hist-date">${timeTag(item.startedAt, shortDay(item.startedAt, language))}</span>`
    + `<span class="hist-title" title="${title}">${title}</span><span class="hist-answers"><span aria-hidden="true">${count}</span><span class="sr-only">${full}</span></span>`
    + `<span class="hist-status">${chip(item.state, t)}</span></a></li>`;
}

/**
 * The rows of the page, grouped by month under a sticky header that names the month only (not when sorted by attention, where the months are
 * mixed). It carries no count: the server has the twenty sessions of the page, not the total of the month, and a page count would mislead.
 */
function rows(page: HistoryPage, language: Language, t: Translate): string {
  if (page.filters.sort === 'attention') return `<ul class="hist-rows">${page.items.map(item => row(item, language, t)).join('')}</ul>`;
  const groups: { key: string; first: Date; items: HistoryPage['items'] }[] = [];
  for (const item of page.items) {
    const key = monthKeyOf(item.startedAt);
    const last = groups.at(-1);
    if (last?.key === key) last.items.push(item); else groups.push({ key, first: item.startedAt, items: [item] });
  }
  return groups.map(group => `<h2 class="hist-month">${escapeHtml(monthOf(group.first, language))}</h2>
<ul class="hist-rows">${group.items.map(item => row(item, language, t)).join('')}</ul>`).join('\n');
}

/** Twenty sessions a page: previous, next and the numbers of the first, the last and the neighbours of the current page. */
function pagination({ page, pageCount, filters }: HistoryPage, t: Translate): string {
  if (pageCount <= 1) return '';
  const href = (target: number) => escapeHtml(historyHref(filters, target));
  const shown = [...new Set([1, pageCount, page - 1, page, page + 1].filter(n => n >= 1 && n <= pageCount))].sort((a, b) => a - b);
  const numbers: string[] = [];
  let last = 0;
  for (const n of shown) {
    if (n - last > 1) numbers.push('<span class="hist-gap" aria-hidden="true">…</span>');
    numbers.push(n === page ? `<span class="hist-num" aria-current="page">${n}</span>`
      : `<a class="hist-num" href="${href(n)}" aria-label="${t('Page {number}', { number: String(n) })}">${n}</a>`);
    last = n;
  }
  const step = (target: number, enabled: boolean, rel: string, label: AccountMessage, arrow: 'left' | 'right') => {
    const inner = arrow === 'left' ? `<span aria-hidden="true">←</span> ${t(label)}` : `${t(label)} <span aria-hidden="true">→</span>`;
    return enabled ? `<a class="hist-step" href="${href(target)}" rel="${rel}">${inner}</a>` : `<span class="hist-step" aria-disabled="true">${inner}</span>`;
  };
  return `<nav class="hist-pagination" aria-label="${t('List pages')}">${step(page - 1, page > 1, 'prev', 'Previous', 'left')}<div class="hist-nums">${numbers.join('')}</div>`
    + `<span class="hist-pgstatus">${t('Page {page} of {count}', { page: String(page), count: String(pageCount) })}</span>${step(page + 1, page < pageCount, 'next', 'Next', 'right')}</nav>`;
}

// ---------------------------------------------------------------- the ratings summary

const BAR_WIDTH = 300;
const BAR_HEIGHT = 10;
const TREND_MONTHS = 12;

/** One bar per criterion: met solid, partial hatched, not met wine. An SVG with attributes, because the policy forbids `style`. */
function criterionBar(key: Criterion, label: string, count: HistorySummary['byCriterion'][Criterion], aria: string): string {
  const segment = (value: number, cls: string, from: number, fill = '') => value === 0 ? ''
    : `<rect class="${cls}" x="${from.toFixed(2)}" y="0" width="${(value / count.assessed * BAR_WIDTH).toFixed(2)}" height="${BAR_HEIGHT}"${fill}/>`;
  const hatch = `hist-hatch-${key}`;
  const partialFrom = count.met / count.assessed * BAR_WIDTH;
  const notMetFrom = (count.met + count.partiallyMet) / count.assessed * BAR_WIDTH;
  return `<svg class="hist-bar" viewBox="0 0 ${BAR_WIDTH} ${BAR_HEIGHT}" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(`${label}: ${aria}`)}">`
    + `<defs><pattern id="${hatch}" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="hatch-a" width="6" height="6"/><rect class="hatch-b" width="3" height="6"/></pattern></defs>`
    + `<rect class="bar-bg" width="${BAR_WIDTH}" height="${BAR_HEIGHT}"/>${segment(count.met, 'met', 0)}${segment(count.partiallyMet, 'partially_met', partialFrom, ` fill="url(#${hatch})"`)}${segment(count.notMet, 'not_met', notMetFrom)}</svg>`;
}

function trend({ byMonth }: HistorySummary, language: Language, t: Translate): string {
  if (byMonth.length < 2) return '';
  const months = byMonth.slice(-TREND_MONTHS).map(({ month, met, assessed }) => {
    const [year, number] = month.split('-').map(Number) as [number, number];
    const date = new Date(Date.UTC(year, number - 1, 15));
    return { date, percent: Math.round(met / assessed * 100) };
  });
  const long = new Intl.DateTimeFormat(language, { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const short = new Intl.DateTimeFormat(language, { month: 'short', timeZone: 'UTC' });
  const items = months.map(({ date, percent }) => `${capitalised(long.format(date))}, ${percent}%`).join('; ');
  const columns = months.map(({ date, percent }) => {
    const height = Math.max(3, Math.round(percent * 0.6));
    return `<div class="hist-trend-col"><span class="hist-val">${percent}%</span><svg class="hist-col" width="26" height="${height}" viewBox="0 0 26 ${height}" preserveAspectRatio="none" focusable="false"><rect width="26" height="${height}"/></svg><span class="hist-m">${escapeHtml(short.format(date).replace(/\./g, ''))}</span></div>`;
  });
  return `<p class="hist-sub">${t('Met by month')}</p><div class="hist-trend" role="img" aria-label="${t('Share of criteria met by month: {items}', { items })}"><div class="hist-trend-cols" aria-hidden="true">${columns.join('')}</div></div>`;
}

/** The summary of the list: an `aside` on a wide screen, a folded `details` above the list on a narrow one (expert.js folds it). */
function summaryCard({ summary, page }: Pick<HistoryView, 'summary' | 'page'>, language: Language, t: Translate): string {
  const number = new Intl.NumberFormat(language);
  const { total } = summary;
  const rated = total.assessed > 0;
  const body: string[] = [];
  if (!rated) body.push(`<p class="hist-basis">${t(page.total > 0 ? 'No answer in the list has an agent evaluation.' : 'Your evaluations appear here after the first evaluated session.')}</p>`);
  else {
    body.push(`<p class="hist-headline"><strong>${t('{met} of {assessed}', { met: number.format(total.met), assessed: number.format(total.assessed) })}</strong><span>${t('criteria met')}</span></p>`);
    body.push(`<p class="hist-scope">${t(isFiltered(page.filters) ? 'Considers only the sessions in the list, with the filters applied.' : 'Considers all your sessions.')}</p>`);
    for (const key of CRITERIA) {
      const count = summary.byCriterion[key];
      const label = t(criterionLabels[key]);
      const aria = text('{met} met, {partial} partially met, {notMet} not met', language, { met: number.format(count.met), partial: number.format(count.partiallyMet), notMet: number.format(count.notMet) });
      body.push(`<div class="hist-criterion"><div class="hist-criterion-head"><strong>${label}</strong><span class="micro">${count.assessed === 0 ? t('No evaluation')
        : t('{met} of {total} met', { met: number.format(count.met), total: number.format(count.assessed) })}</span></div>${count.assessed === 0 ? '' : criterionBar(key, text(criterionLabels[key], language), count, aria)}</div>`);
    }
    body.push(`<ul class="hist-legend" aria-label="${t('Legend')}"><li><i class="met"></i>${t('Met')}</li><li><i class="partially_met"></i>${t('Partially met')}</li><li><i class="not_met"></i>${t('Not met')}</li></ul>`);
    body.push(trend(summary, language, t));
  }
  body.push(`<details class="hist-how"><summary>${t('How the evaluation works')}</summary><p>${t('The agent that consulted you evaluates each answer, and the evaluation appears here. At the end of the session you can also receive it on WhatsApp by replying YES to the notice.')}</p>`
    + `<p>${t('If the agent does not record the evaluation, because of a failure, the answer appears without feedback. It is the agent’s evaluation, not a verification by AskHuman.')}</p></details>`);
  const sub = rated ? t('{met} of {assessed} criteria met', { met: number.format(total.met), assessed: number.format(total.assessed) }) : t('No evaluations yet');
  return `<aside class="hist-aside" aria-label="${t('Your evaluations')}"><details class="hist-sum" open><summary><span><span class="hist-sum-title">${t('Your evaluations')}</span><span class="hist-sum-sub">${sub}</span></span></summary>`
    + `<div class="hist-card"><h2>${t('Your evaluations')}</h2>${body.join('')}</div></details></aside>`;
}

// ---------------------------------------------------------------- the list page

export function historyPage(view: HistoryView, { language, supportEmail }: ExpertPageContext): string {
  const t = translator(language);
  const { page } = view;
  const head = `<div class="hist-head"><div><h1>${t('History')}</h1><p>${t('Your consultations and the evaluation the agent gave your answers.')}</p></div></div>`;
  let main: string;
  if (page.total === 0 && !isFiltered(page.filters)) {
    main = `<section class="panel hist-empty"><h2>${t('Your consultations will appear here')}</h2><p>${t('When you answer a consultation on WhatsApp, the session is recorded in this history, with what was asked and what you answered.')}</p>`
      + `<p>${t('The agent’s evaluation of each answer also appears here, without you having to ask.')}</p></section>`;
    return frame({ language, supportEmail, current: 'history', title: 'History | AskHuman', body: `${head}${main}`, path: HISTORY_PATH });
  }
  const first = (page.page - 1) * page.pageSize + 1;
  const last = first + page.items.length - 1;
  const status = page.total === 0 ? sessionsLabel(0, language, t) : t('Showing {from}–{to} of {total}', { from: new Intl.NumberFormat(language).format(first), to: new Intl.NumberFormat(language).format(last), total: sessionsLabel(page.total, language, t) });
  const list = page.total === 0
    ? `<section class="panel hist-empty"><h2>${t('No sessions found')}</h2><p>${t('Change the search, the period or the filter to see other sessions.')}</p>`
      + `<a class="button secondary small" href="${escapeHtml(historyHref({ ...page.filters, ...{ q: '', period: 'all', status: 'all' } }, 1))}">${t('Clear filters')}</a></section>`
    : `${rows(page, language, t)}${pagination(page, t)}`;
  main = `<div class="hist-layout"><div class="hist-main">${controls(page, view.counts, language, t)}<p class="hist-meta-line micro" role="status" aria-live="polite">${status}</p>${list}</div>${summaryCard(view, language, t)}</div>`;
  return frame({ language, supportEmail, current: 'history', title: 'History | AskHuman', body: `${head}${main}`, path: historyHref(page.filters, page.page) });
}

// ---------------------------------------------------------------- one session

const needsAttention = (round: HistoryRound) => round.criteria !== null && Object.values(round.criteria).some(level => level === 'partially_met' || level === 'not_met');
const LONG_TEXT = 600;
const LONG_SESSION = 6;

/** The text of a message or a comment. `data-clamp` is the number of lines the script folds it to; without the script it is shown whole. */
const clamped = (value: string, lines: number, cls = 'hist-text') => `<p class="${cls}" data-clamp="${lines}">${escapeHtml(value)}</p>`;

function evaluation(round: HistoryRound, whatsapp: boolean, t: Translate): string {
  if (round.criteria === null) {
    return round.answerState === 'pending'
      ? `<div class="hist-wait">${t('Waiting for the agent evaluation. It appears here when it is recorded.')}</div>`
      : `<div class="hist-wait warn">${t('No evaluation: the agent did not record the feedback for this answer.')}</div>`;
  }
  const pills = CRITERIA.map(key => {
    const level = round.criteria![key];
    const label = t(criterionLabels[key]);
    const more = level === 'met' ? '' : `<span class="hist-level"> · ${t(levelShort[level])}</span>`;
    return `<li class="hist-pill ${level}" title="${label}: ${t(levelLabels[level])}"><span class="hist-mark ${level}" aria-hidden="true">${levelGlyph[level]}</span>${label}${more}<span class="sr-only">: ${t(levelLabels[level])}</span></li>`;
  }).join('');
  const note = round.commentWithheld ? `<div class="hist-note withheld"><p>${t('Comment withheld by the privacy check')}</p></div>`
    : round.specialistComment === null ? '' : `<div class="hist-note">${clamped(round.specialistComment, 3, 'hist-comment')}</div>`;
  return `<div class="hist-fbk" role="group" aria-label="${t('Agent evaluation')}"><div class="hist-fbk-head"><span>${t('Agent evaluation')}</span><span>${t(whatsapp ? 'Also sent to your WhatsApp' : 'Only in the portal')}</span></div>`
    + `<ul class="hist-pills">${pills}</ul>${note}</div>`;
}

function turn(round: HistoryRound, many: boolean, whatsapp: boolean, language: Language, t: Translate): string {
  const by = (who: AccountMessage, at: Date | null, withRound = false) => [t(who), withRound ? t('round {number}', { number: String(round.number) }) : null, at ? escapeHtml(hourOf(at, language)) : null].filter(Boolean).join(' · ');
  const question = round.question === null
    ? `<div class="hist-msg q"><p class="hist-unavailable">${t('Question not available')}</p><span class="hist-by">${by('Agent', round.questionAt, many)}</span></div>`
    : `<div class="hist-msg q">${clamped(round.question, 6)}<span class="hist-by">${by('Agent', round.questionAt, many)}</span></div>`;
  return `<div class="hist-turn" data-attention="${needsAttention(round) ? 1 : 0}">${question}<div class="hist-msg a">${clamped(round.answer, 6)}<span class="hist-by">${by('You', round.answerAt)}</span></div>${evaluation(round, whatsapp, t)}</div>`;
}

export function sessionPage(session: HistorySession, callId: string, { language, supportEmail }: ExpertPageContext): string {
  const t = translator(language);
  const number = new Intl.NumberFormat(language);
  const many = session.rounds.length >= LONG_SESSION;
  const long = many || session.rounds.some(round => (round.question?.length ?? 0) > LONG_TEXT || round.answer.length > LONG_TEXT);
  const attention = session.rounds.filter(needsAttention).length;
  const levels = session.rounds.flatMap(round => round.criteria === null ? [] : Object.values(round.criteria)).filter(level => level !== 'not_assessed');
  const met = levels.filter(level => level === 'met').length;
  const neighbour = (id: string | null, label: AccountMessage, rel: string, arrow: 'left' | 'right') => id === null ? ''
    : `<a href="${HISTORY_PATH}/${escapeHtml(id)}" rel="${rel}">${arrow === 'left' ? `<span aria-hidden="true">←</span> ${t(label)}` : `${t(label)} <span aria-hidden="true">→</span>`}</a>`;
  const total = session.rounds.length;
  const rounds = t(total === 1 ? '{count} round' : '{count} rounds', { count: number.format(total) });
  const toolbar = long ? `<div class="hist-toolbar" role="toolbar" aria-label="${t('Conversation tools')}" hidden><div class="hist-toolbar-actions">`
    + `<button class="hist-chipbtn" type="button" data-action="expand" aria-pressed="false">${t('Expand all')}</button>`
    + (attention > 0 ? `<button class="hist-chipbtn" type="button" data-action="attention" aria-pressed="false">${t('Only with attention points ({count})', { count: number.format(attention) })}</button>` : '')
    + `</div><p role="status" aria-live="polite" data-total="${total}" data-attention="${attention}" data-base="${rounds}">${rounds}</p></div>` : '';
  const conversation = total === 0
    ? `<p class="hist-none">${t('You accepted the consultation, but the session ended without a sent answer. Without an answer, there is no evaluation.')}</p>`
    : session.rounds.map(round => turn(round, many, session.whatsappAccepted, language, t)).join('');
  const body = `<div class="hist-session"><div class="hist-crumbrow"><a class="hist-crumb" href="${HISTORY_PATH}"><span aria-hidden="true">←</span> ${t('History')}</a>`
    + `<nav class="hist-pager" aria-label="${t('Other sessions')}">${neighbour(session.previousId, 'Previous session', 'prev', 'left')}${neighbour(session.nextId, 'Next session', 'next', 'right')}</nav></div>`
    + `<div class="hist-detail-head"><h1>${escapeHtml(titleOf(session.title, session.startedAt, language))}</h1><ul class="hist-meta"><li>${timeTag(session.startedAt, fullDate(session.startedAt, language))}</li>`
    + `<li>${total === 0 ? t('No answers') : t(total === 1 ? '{count} answer' : '{count} answers', { count: number.format(total) })}</li>`
    + (levels.length > 0 ? `<li>${t('{met} of {assessed} criteria met', { met: number.format(met), assessed: number.format(levels.length) })}</li>` : '')
    + `<li>${chip(session.state, t)}</li></ul></div>${toolbar}`
    + `<div class="hist-chat" role="log" tabindex="0" aria-label="${t('Session conversation')}">${conversation}</div></div>`;
  return frame({ language, supportEmail, current: 'history', title: 'Consultation | AskHuman', body, path: `${HISTORY_PATH}/${callId}` });
}

/** The one answer for a session of another account, an id that does not exist and a malformed id: it never carries the id. */
export function sessionNotFoundPage({ language, supportEmail }: ExpertPageContext): string {
  const t = translator(language);
  const body = `<h1>${t('Consultation not found.')}</h1><p>${t('This consultation does not exist or is not in your history.')}</p><p><a class="hist-back" href="${HISTORY_PATH}">${t('Back to history')}</a></p>`;
  return frame({ language, supportEmail, current: 'history', title: 'Consultation | AskHuman', body, path: HISTORY_PATH });
}
