import type { DatabasePool } from '../db/pool.js';
import { InputError } from '../domain/errors.js';
import { assertNoContactDetails } from '../interactions/contact-guard.js';

/**
 * The specialist's history (PRD-26, M26.2). Everything is read through the `expert_history_*` functions: the portal role has
 * no grant on `answer_feedback`, and the functions return the criteria and the specialist comment only, never the private
 * comment, the safety signals, the user-origin rows or anything about the agent. They find the specialist by the account
 * user id, so no id of a specialist ever travels from here.
 */
export const HISTORY_PAGE_SIZE = 20;
export const HISTORY_Q_MAX = 80;
/** The highest page sent to the database: the SQL offset is a 32-bit integer, and any page this high is past the last one (read as the last). */
export const HISTORY_PAGE_MAX = Math.floor(2_147_483_647 / HISTORY_PAGE_SIZE);

export const HISTORY_PERIODS = ['all', '30', '90', '180'] as const;
export const HISTORY_STATUSES = ['all', 'ok', 'attention', 'nofb'] as const;
export const HISTORY_SORTS = ['recent', 'old', 'attention'] as const;
export type HistoryPeriod = (typeof HISTORY_PERIODS)[number];
export type HistoryStatus = (typeof HISTORY_STATUSES)[number];
export type HistorySort = (typeof HISTORY_SORTS)[number];

/** Session state by precedence: no answers, awaiting the agent, no feedback (the agent never evaluated), points of attention, all met. */
export type HistoryState = 'none' | 'pending' | 'missing' | 'attention' | 'ok';
export type AnswerState = 'rated' | 'pending' | 'missing';
export type CriterionLevel = 'met' | 'partially_met' | 'not_met' | 'not_assessed';
export const CRITERIA = ['relevance', 'completeness', 'clarity', 'usefulness'] as const;
export type Criterion = (typeof CRITERIA)[number];
export type Criteria = Record<Criterion, CriterionLevel>;

export type HistoryFilters = { q: string; period: HistoryPeriod; status: HistoryStatus; sort: HistorySort; page: number };
/** What a request without (or with an invalid) parameter means. */
export const HISTORY_DEFAULTS: Readonly<HistoryFilters> = { q: '', period: 'all', status: 'all', sort: 'recent', page: 1 };

const isOneOf = <T extends string>(list: readonly T[], value: unknown): value is T => typeof value === 'string' && (list as readonly string[]).includes(value);

/**
 * Allow-list normalisation of the query string. A value outside the list, repeated or of another type becomes the default
 * (`q` empty, `all`, `all`, `recent`, page 1): the history never fails on a parameter. `q` is trimmed and a term over
 * 80 characters is invalid, so it becomes the empty search. `page` is a positive integer, at most `HISTORY_PAGE_MAX`; clamping to the last page needs the total
 * and happens in `listHistory`.
 */
export function normalizeHistoryQuery(raw: Readonly<Record<string, unknown>>): HistoryFilters {
  const q = typeof raw.q === 'string' ? raw.q.trim() : '';
  const page = typeof raw.page === 'string' && /^[0-9]{1,9}$/.test(raw.page) ? Number(raw.page) : 1;
  return {
    q: q.length <= HISTORY_Q_MAX ? q : HISTORY_DEFAULTS.q,
    period: isOneOf(HISTORY_PERIODS, raw.period) ? raw.period : HISTORY_DEFAULTS.period,
    status: isOneOf(HISTORY_STATUSES, raw.status) ? raw.status : HISTORY_DEFAULTS.status,
    sort: isOneOf(HISTORY_SORTS, raw.sort) ? raw.sort : HISTORY_DEFAULTS.sort,
    page: page >= 1 ? Math.min(page, HISTORY_PAGE_MAX) : 1,
  };
}

const DAY_MS = 86_400_000;
const since = (period: HistoryPeriod, now: Date): Date | null => (period === 'all' ? null : new Date(now.getTime() - Number(period) * DAY_MS));

export type HistoryItem = {
  id: string; startedAt: Date;
  /** The invitation summary; null when the invitation has none. The fallback title depends on the page language and is built by the page. */
  title: string | null;
  answers: number; rated: number;
  /** Criteria partially met or not met, summed over the answers. */
  attention: number; met: number; assessed: number; state: HistoryState;
};
export type HistoryPage = { filters: HistoryFilters; items: HistoryItem[]; total: number; page: number; pageCount: number; pageSize: number };

type ListRow = { call_id: string; started_at: Date; title: string | null; answers: number; rated: number; attention: number; met: number; assessed: number;
  state: HistoryState; total: string };

/** One page of sessions (20), the page clamped to the last one when it is past it. `now` is the clock of the period filter. */
export async function listHistory(pool: Pick<DatabasePool, 'query'>, userId: string, filters: HistoryFilters, now: Date = new Date()): Promise<HistoryPage> {
  const from = since(filters.period, now);
  const read = (page: number) => pool.query<ListRow>('SELECT * FROM expert_history_list($1::text,$2::text,$3::timestamptz,$4::text,$5::text,$6::int,$7::int)',
    [userId, filters.q, from, filters.status, filters.sort, HISTORY_PAGE_SIZE, (page - 1) * HISTORY_PAGE_SIZE]);
  let page = filters.page;
  let rows = (await read(page)).rows;
  if (rows.length === 0 && page > 1) {
    // Past the end there is no row to carry the total: the first page gives it, and the last page is read once.
    const first = (await read(1)).rows;
    page = Math.max(1, Math.ceil(Number(first[0]?.total ?? 0) / HISTORY_PAGE_SIZE));
    rows = page === 1 ? first : (await read(page)).rows;
  }
  const total = Number(rows[0]?.total ?? 0);
  return {
    filters: { ...filters, page }, total, page, pageSize: HISTORY_PAGE_SIZE, pageCount: Math.max(1, Math.ceil(total / HISTORY_PAGE_SIZE)),
    items: rows.map(row => ({ id: row.call_id, startedAt: row.started_at, title: row.title, answers: row.answers, rated: row.rated,
      attention: row.attention, met: row.met, assessed: row.assessed, state: row.state })),
  };
}

/** Sessions per status filter, for the counts on the filter chips. */
export type HistoryCounts = Record<HistoryStatus, number>;

/**
 * The number of sessions each status filter would show for the same search and period (the chips carry them). One read per status
 * with a page of one session: the total comes with every row (`count(*) OVER ()`), so no row beyond the first is needed.
 * `skip` is the status whose total the caller already has (the list itself), left out of the reads and returned as 0.
 */
export async function historyCounts(pool: Pick<DatabasePool, 'query'>, userId: string, filters: HistoryFilters, now: Date = new Date(), skip?: HistoryStatus): Promise<HistoryCounts> {
  const from = since(filters.period, now);
  const totals = await Promise.all(HISTORY_STATUSES.map(async status => {
    if (status === skip) return 0;
    const { rows } = await pool.query<{ total: string }>('SELECT total FROM expert_history_list($1::text,$2::text,$3::timestamptz,$4::text,$5::text,$6::int,$7::int)',
      [userId, filters.q, from, status, HISTORY_DEFAULTS.sort, 1, 0]);
    return Number(rows[0]?.total ?? 0);
  }));
  return Object.fromEntries(HISTORY_STATUSES.map((status, index) => [status, totals[index]!])) as HistoryCounts;
}

export type CriterionCount = { met: number; partiallyMet: number; notMet: number; assessed: number };
export type HistorySummary = {
  /** Evaluated criteria over every answer of the sessions in scope (`not_assessed` is not counted). */
  total: CriterionCount;
  byCriterion: Record<Criterion, CriterionCount>;
  /** Ascending by month (`YYYY-MM`, the month of the session start in Brazilian time, as the list groups it; migration 042). */
  byMonth: { month: string; met: number; assessed: number }[];
};
type SummaryRow = { month: string; criterion: Criterion; level: Exclude<CriterionLevel, 'not_assessed'>; n: number };

const emptyCount = (): CriterionCount => ({ met: 0, partiallyMet: 0, notMet: 0, assessed: 0 });
function add(count: CriterionCount, level: SummaryRow['level'], n: number): void {
  if (level === 'met') count.met += n; else if (level === 'partially_met') count.partiallyMet += n; else count.notMet += n;
  count.assessed += n;
}

/** The summary of the sessions the list shows with the same filters (the page and the sort do not matter). */
export async function historySummary(pool: Pick<DatabasePool, 'query'>, userId: string, filters: HistoryFilters, now: Date = new Date()): Promise<HistorySummary> {
  const rows = (await pool.query<SummaryRow>('SELECT * FROM expert_history_summary($1::text,$2::text,$3::timestamptz,$4::text)',
    [userId, filters.q, since(filters.period, now), filters.status])).rows;
  const total = emptyCount();
  const byCriterion = Object.fromEntries(CRITERIA.map(criterion => [criterion, emptyCount()])) as Record<Criterion, CriterionCount>;
  const months = new Map<string, { met: number; assessed: number }>();
  for (const row of rows) {
    add(total, row.level, row.n); add(byCriterion[row.criterion], row.level, row.n);
    const month = months.get(row.month) ?? { met: 0, assessed: 0 };
    if (row.level === 'met') month.met += row.n;
    month.assessed += row.n;
    months.set(row.month, month);
  }
  return { total, byCriterion, byMonth: [...months].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([month, value]) => ({ month, ...value })) };
}

export type HistoryRound = {
  number: number; question: string | null; questionAt: Date | null; answer: string; answerAt: Date;
  /** Null while the answer has no evaluation (see `answerState`). */
  criteria: Criteria | null;
  /** The comment prepared for the specialist; null when there is none or the privacy check withheld it. */
  specialistComment: string | null;
  /** True when the comment was withheld because it holds an e-mail address, a phone number or a link; the criteria stay. */
  commentWithheld: boolean;
  answerState: AnswerState;
};
export type HistorySession = {
  title: string | null; startedAt: Date; state: HistoryState;
  /** The specialist accepted to receive the evaluation on WhatsApp too. */
  whatsappAccepted: boolean;
  /** The neighbours in the list order (newest first): the session shown before and after this one. */
  previousId: string | null; nextId: string | null;
  rounds: HistoryRound[];
};

type SessionRow = { title: string | null; started_at: Date; state: HistoryState; wa_accepted: boolean; previous_call_id: string | null; next_call_id: string | null;
  round: number | null; question: string | null; question_at: Date | null; answer: string | null; answer_at: Date | null;
  relevance: string | null; completeness: string | null; clarity: string | null; usefulness: string | null; specialist_comment: string | null; answer_state: AnswerState | null };

const LEVELS: readonly string[] = ['met', 'partially_met', 'not_met', 'not_assessed'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function criteriaOf(row: SessionRow): Criteria | null {
  const levels = [row.relevance, row.completeness, row.clarity, row.usefulness];
  if (levels.every(level => level === null)) return null;
  if (!levels.every(level => level !== null && LEVELS.includes(level))) throw new Error('EXPERT_HISTORY_CRITERIA_INVALID');
  const [relevance, completeness, clarity, usefulness] = levels as CriterionLevel[];
  return { relevance: relevance!, completeness: completeness!, clarity: clarity!, usefulness: usefulness! };
}

/** The same check the WhatsApp feedback goes through (D-E26-2). A blocked comment is withheld, never an error. */
function checkedComment(comment: string | null): { text: string | null; withheld: boolean } {
  if (comment === null || comment.trim() === '') return { text: null, withheld: false };
  try { assertNoContactDetails(comment); } catch (error) {
    if (error instanceof InputError && error.code === 'PERSONAL_CONTACT_NOT_ALLOWED') return { text: null, withheld: true };
    throw error;
  }
  return { text: comment, withheld: false };
}

/**
 * One session of the account, or undefined for a session of another account, an id that does not exist and a malformed id:
 * the three are indistinguishable (the route answers 404 to all of them).
 */
export async function readHistorySession(pool: Pick<DatabasePool, 'query'>, userId: string, callId: string): Promise<HistorySession | undefined> {
  if (!UUID.test(callId)) return undefined;
  const rows = (await pool.query<SessionRow>('SELECT * FROM expert_history_session($1::text,$2::uuid)', [userId, callId])).rows;
  const head = rows[0];
  if (!head) return undefined;
  const rounds = rows.flatMap((row): HistoryRound[] => {
    if (row.round === null || row.answer === null || row.answer_at === null || row.answer_state === null) return [];
    const comment = checkedComment(row.specialist_comment);
    return [{ number: row.round, question: row.question, questionAt: row.question_at, answer: row.answer, answerAt: row.answer_at, criteria: criteriaOf(row),
      specialistComment: comment.text, commentWithheld: comment.withheld, answerState: row.answer_state }];
  });
  return { title: head.title, startedAt: head.started_at, state: head.state, whatsappAccepted: head.wa_accepted,
    previousId: head.previous_call_id, nextId: head.next_call_id, rounds };
}
