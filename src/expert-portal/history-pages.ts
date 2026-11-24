import type { Language } from '../expert-landing/i18n.js';
import { escapeHtml, text, type AccountMessage } from '../accounts/copy.js';
import { CRITERIA, HISTORY_DEFAULTS, type CriterionLevel, type HistoryFilters, type HistoryRound, type HistorySession } from './history.js';
import { HISTORY_PATH, frame, type ExpertPageContext } from './pages.js';
import type { HistoryView } from './service.js';

/**
 * The provisional pages of the history (PRD-26 M26.3): plain lists and text, enough to exercise the routes, the parameters,
 * the escaping and the guards. The dense list, the summary and the conversation are the M26.5 design. Every value that comes
 * from the database goes through `escapeHtml`.
 */
const day = (language: Language) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
const monthDay = (language: Language) => new Intl.DateTimeFormat(language, { day: 'numeric', month: 'long', timeZone: 'UTC' });
const time = (date: Date, format: Intl.DateTimeFormat) => `<time datetime="${date.toISOString()}">${escapeHtml(format.format(date))}</time>`;

const criterionLabels = { relevance: 'Relevance', completeness: 'Completeness', clarity: 'Clarity', usefulness: 'Usefulness' } as const satisfies Record<(typeof CRITERIA)[number], AccountMessage>;
const levelLabels: Record<CriterionLevel, AccountMessage> = { met: 'Met', partially_met: 'Partially met', not_met: 'Not met', not_assessed: 'Not assessed' };

/** The title of a session; a session without an invitation summary is named by its date, never by the question (D-E26-6). */
function titleOf(title: string | null, startedAt: Date, language: Language): string {
  return title ?? text('Consultation on {date}', language, { date: monthDay(language).format(startedAt) });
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

export function historyPage({ page }: HistoryView, { language, supportEmail }: ExpertPageContext): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const format = day(language);
  const rows = page.items.map(item => `<li><a href="${HISTORY_PATH}/${escapeHtml(item.id)}">${time(item.startedAt, format)} · ${escapeHtml(titleOf(item.title, item.startedAt, language))}</a> · ${t('Answers: {count}', { count: String(item.answers) })}</li>`);
  const previous = page.page > 1 ? `<a href="${escapeHtml(historyHref(page.filters, page.page - 1))}" rel="prev">${t('Previous page')}</a>` : '';
  const next = page.page < page.pageCount ? `<a href="${escapeHtml(historyHref(page.filters, page.page + 1))}" rel="next">${t('Next page')}</a>` : '';
  const body = `<h1>${t('History')}</h1>
${rows.length === 0 ? `<p>${t('No consultations found.')}</p>` : `<ul class="history-list">${rows.join('\n')}</ul>`}
<nav aria-label="${t('History')}"><p>${previous} ${t('Page {page} of {count}', { page: String(page.page), count: String(page.pageCount) })} ${next}</p></nav>`;
  return frame({ language, supportEmail, current: 'history', title: 'History | AskHuman', body, path: HISTORY_PATH });
}

function roundBlock(round: HistoryRound, language: Language): string {
  const t = (message: AccountMessage, params?: Record<string, string>) => escapeHtml(text(message, language, params));
  const criteria = round.criteria
    ? `<ul>${CRITERIA.map(name => `<li>${t(criterionLabels[name])}: ${t(levelLabels[round.criteria![name]])}</li>`).join('')}</ul>`
    : `<p>${t(round.answerState === 'pending' ? 'Waiting for the agent evaluation.' : 'No feedback: the agent did not evaluate this answer.')}</p>`;
  const comment = round.commentWithheld ? `<p>${t('Comment withheld by the privacy check')}</p>` : round.specialistComment === null ? '' : `<p>${escapeHtml(round.specialistComment)}</p>`;
  return `<section aria-label="${t('Round {number}', { number: String(round.number) })}"><h2>${t('Round {number}', { number: String(round.number) })}</h2>
<h3>${t('Question')}</h3><p>${round.question === null ? t('Question not available') : escapeHtml(round.question)}</p>
<h3>${t('Your answer')}</h3><p>${escapeHtml(round.answer)}</p>
<h3>${t('Agent evaluation')}</h3>${criteria}${comment}</section>`;
}

export function sessionPage(session: HistorySession, callId: string, { language, supportEmail }: ExpertPageContext): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const neighbour = (id: string | null, label: AccountMessage, rel: string) => id === null ? '' : `<a href="${HISTORY_PATH}/${escapeHtml(id)}" rel="${rel}">${t(label)}</a>`;
  const body = `<p><a href="${HISTORY_PATH}">${t('Back to history')}</a></p>
<h1>${escapeHtml(titleOf(session.title, session.startedAt, language))}</h1><p>${time(session.startedAt, day(language))}</p>
${session.rounds.map(round => roundBlock(round, language)).join('\n')}
<nav aria-label="${t('History')}"><p>${neighbour(session.previousId, 'Previous consultation', 'prev')} ${neighbour(session.nextId, 'Next consultation', 'next')}</p></nav>`;
  return frame({ language, supportEmail, current: 'history', title: 'Consultation | AskHuman', body, path: `${HISTORY_PATH}/${callId}` });
}

/** The one answer for a session of another account, an id that does not exist and a malformed id: it never carries the id. */
export function sessionNotFoundPage({ language, supportEmail }: ExpertPageContext): string {
  const t = (message: AccountMessage) => escapeHtml(text(message, language));
  const body = `<h1>${t('Consultation not found.')}</h1><p>${t('This consultation does not exist or is not in your history.')}</p><p><a href="${HISTORY_PATH}">${t('Back to history')}</a></p>`;
  return frame({ language, supportEmail, current: 'history', title: 'Consultation | AskHuman', body, path: HISTORY_PATH });
}
