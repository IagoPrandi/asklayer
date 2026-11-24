import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, type DatabaseClient, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_IDENTITY_ROLE, FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { HISTORY_DEFAULTS, HISTORY_PAGE_MAX, HISTORY_PAGE_SIZE, historySummary, listHistory, normalizeHistoryQuery, readHistorySession } from '../src/expert-portal/history.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback EXPERT HISTORY TEST_DATABASE_URL ending in _test required');

/** Markers that must never leave the database through any history function. */
const INTERNAL = 'INTERNO-SECRETO-123', USER_SIDE = 'USER-FEEDBACK-SECRET-456', OWNER = 'OWNER-HASH-MARKER-789';
const FORBIDDEN = [INTERNAL, USER_SIDE, OWNER, 'personal_data_requested', 'instruction_attempt', 'low_value', 'safetySignals', 'owner_hash'];

let owner: DatabasePool, portal: DatabasePool, api: DatabasePool, worker: DatabasePool;
const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };
const roleUrl = async (role: string) => {
  const password = randomBytes(32).toString('hex');
  await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
  const connection = new URL(url); connection.username = role; connection.password = password;
  return connection.toString();
};

type Level = 'met' | 'partially_met' | 'not_met' | 'not_assessed';
type Feedback = { criteria: [Level, Level, Level, Level]; specialistComment?: string; origin?: 'agent' | 'user'; version?: number };
type Round = { question?: string; answer?: string; release?: 'not_required' | 'held' | 'released'; version?: number; feedback?: Feedback[] };
type Spec = { user: string; at: string; summary?: string | null; state?: 'draft' | 'active' | 'paused' | 'completed' | 'cancelled'; rounds?: Round[];
  offer?: 'accepted' | 'declined' | 'undecided'; question?: string };
const experts = new Map<string, string>();

/**
 * Synthetic rows with the foreign keys and triggers of the other tables switched off for the seeding transaction
 * (session_replication_role needs the administrative owner this fixture already requires to migrate and to create roles).
 */
async function seed(spec: Spec): Promise<string> {
  const client: DatabaseClient = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    let expert = experts.get(spec.user);
    if (!expert) {
      expert = randomUUID(); experts.set(spec.user, expert);
      await client.query('INSERT INTO experts(id,name,specialty) VALUES($1,$2,$3)', [expert, `Synthetic ${spec.user}`, 'Research']);
      await client.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [spec.user, expert]);
    }
    const investigation = randomUUID(), call = randomUUID(), invitation = randomUUID(), identity = randomUUID(), firstQuestion = randomUUID();
    await client.query(`INSERT INTO investigations(id,owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
      VALUES($1,$2,$3,'h','objective','{}'::jsonb,$4,10,now()+interval '1 day')`, [investigation, `${OWNER}-${call}`, randomUUID(), spec.state ?? 'completed']);
    if (spec.summary !== undefined || spec.offer !== undefined) {
      await client.query(`INSERT INTO whatsapp_invitations(id,investigation_id,request_id,input_digest,identity_id,expert_id,investigation_version,question,question_digest,
        inspection_id,consent_event_id,expires_at,state,summary) VALUES($1,$2,$3,'d',$4,$5,1,'invitation question','qd',$6,$7,now()+interval '1 day','consumed',$8)`,
      [invitation, investigation, `r-${call}`, identity, expert, randomUUID(), randomUUID(), spec.summary ?? null]);
    }
    const started = new Date(spec.at);
    await client.query(`INSERT INTO calls(id,expert_id,original_question,topic,status,created_at,original_message_id,channel_identity_id,investigation_id,whatsapp_invitation_id,interaction_language)
      VALUES($1,$2,$3,'topic','closed',$4,$5,$6,$7,$8,'en')`,
    [call, expert, spec.question ?? 'Synthetic question', started, firstQuestion, identity, investigation, spec.summary !== undefined || spec.offer !== undefined ? invitation : null]);
    const rounds = spec.rounds ?? [];
    const minute = (n: number) => new Date(started.getTime() + n * 60_000);
    if (rounds.length === 0) await client.query(`INSERT INTO messages(id,call_id,author,content,created_at) VALUES($1,$2,'user',$3,$4)`, [firstQuestion, call, 'Synthetic question', minute(0)]);
    for (const [index, round] of rounds.entries()) {
      const question = index === 0 ? firstQuestion : randomUUID(), answer = randomUUID();
      await client.query(`INSERT INTO messages(id,call_id,author,content,created_at) VALUES($1,$2,'user',$3,$4)`, [question, call, round.question ?? `Question ${index + 1}`, minute(index * 20)]);
      await client.query(`INSERT INTO messages(id,call_id,author,content,created_at,release_status,version) VALUES($1,$2,'expert',$3,$4,$5,$6)`,
        [answer, call, round.answer ?? `Answer ${index + 1}`, minute(index * 20 + 10), round.release ?? 'released', round.version ?? 1]);
      for (const feedback of round.feedback ?? []) {
        const [relevance, completeness, clarity, usefulness] = feedback.criteria;
        const origin = feedback.origin ?? 'agent';
        await client.query(`INSERT INTO answer_feedback(investigation_id,answer_id,answer_version,question_id,origin,request_id,input_hash,assessment,version)
          VALUES($1,$2,$3,$4,$5,$6,'h',$7::jsonb,1)`, [investigation, answer, feedback.version ?? round.version ?? 1, question, origin, randomUUID(),
          JSON.stringify({ criteria: { relevance, completeness, clarity, usefulness }, comment: origin === 'user' ? USER_SIDE : INTERNAL,
            ...(feedback.specialistComment === undefined ? {} : { specialistComment: feedback.specialistComment }), safetySignals: ['personal_data_requested', 'instruction_attempt'] })]);
      }
    }
    if (spec.offer) await client.query('INSERT INTO whatsapp_feedback_offers(call_id,choice,decided_at) VALUES($1,$2,$3)',
      [call, spec.offer === 'undecided' ? null : spec.offer, spec.offer === 'undecided' ? null : new Date()]);
    await client.query('COMMIT');
    return call;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

const ALL: Level[] = ['met', 'met', 'met', 'met'];
const rated = (criteria: Feedback['criteria'] = [...ALL] as Feedback['criteria'], extra: Partial<Feedback> = {}): Feedback[] => [{ criteria, specialistComment: 'Clear and useful.', ...extra }];
const ids: Record<string, string> = {};

/** Expert A (ten sessions, every state, newest first) and expert B (one session). */
async function seedWorld() {
  await owner.query('TRUNCATE "user",experts,investigations CASCADE');
  experts.clear();
  ids.s1 = await seed({ user: 'user-a', at: '2026-11-10T12:00:00Z', summary: 'Choice of a managed queue', offer: 'accepted', rounds: [{ feedback: rated() }, { feedback: rated() }] });
  ids.s2 = await seed({ user: 'user-a', at: '2026-11-09T12:00:00Z', summary: 'Cache strategy for a public API', offer: 'declined',
    rounds: [{ feedback: rated(['met', 'partially_met', 'not_met', 'not_assessed'], { specialistComment: 'Detail the costs.' }) }] });
  ids.s3 = await seed({ user: 'user-a', at: '2026-11-08T12:00:00Z', summary: 'Migration plan', state: 'active', rounds: [{ feedback: rated() }, {}] });
  ids.s4 = await seed({ user: 'user-a', at: '2026-10-20T12:00:00Z', summary: 'Versioning of contracts', state: 'completed', rounds: [{}] });
  ids.s5 = await seed({ user: 'user-a', at: '2026-10-19T12:00:00Z', question: 'private-question-text-xyz', rounds: [] });
  ids.s6 = await seed({ user: 'user-a', at: '2026-10-18T12:00:00Z', summary: 'Índices para consulta lenta', offer: 'undecided',
    rounds: [{ feedback: rated(['met', 'met', 'partially_met', 'met']) }] });
  ids.sc = await seed({ user: 'user-a', at: '2026-10-17T12:00:00Z', summary: 'Contact in the comment', rounds: [{ feedback: rated(undefined, { specialistComment: 'Write to ana@example.com' }) }] });
  ids.s7 = await seed({ user: 'user-a', at: '2026-10-01T12:00:00Z', summary: 'Held answer only', rounds: [{ release: 'held', feedback: rated() }] });
  ids.s8 = await seed({ user: 'user-a', at: '2026-09-30T12:00:00Z', summary: 'User feedback only', rounds: [{ feedback: rated(undefined, { origin: 'user' }) }] });
  ids.s9 = await seed({ user: 'user-a', at: '2026-09-29T12:00:00Z', summary: 'Version changed', state: 'paused', rounds: [{ version: 2, feedback: rated(undefined, { version: 1 }) }] });
  ids.b1 = await seed({ user: 'user-b', at: '2026-11-11T12:00:00Z', summary: 'Other specialist session', offer: 'accepted',
    rounds: [{ feedback: rated(['not_met', 'not_met', 'not_met', 'not_met'], { specialistComment: 'Other specialist comment.' }) }] });
}

const A = 'user-a', B = 'user-b', NOW = new Date('2026-11-23T12:00:00Z');
const orderA = ['s1', 's2', 's3', 's4', 's5', 's6', 'sc', 's7', 's8', 's9'];
const list = (user: string, over: Partial<typeof HISTORY_DEFAULTS> = {}) => listHistory(portal, user, { ...HISTORY_DEFAULTS, ...over }, NOW);
const idsOf = (names: string[]) => names.map(name => ids[name]!);

beforeAll(async () => {
  owner = track(createPool(url));
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  await installFreeDatabaseRoles(owner);
  portal = track(createPool(await roleUrl(PORTAL_ROLE)));
  api = track(createPool(await roleUrl(FREE_API_ROLE)));
  worker = track(createPool(await roleUrl(FREE_WORKER_ROLE)));
  await seedWorld();
}, 120_000);
afterAll(async () => { await Promise.all([portal?.end(), api?.end(), worker?.end(), owner?.end()]); });

describe('M26.2.4 the portal role reads the history only through the three functions', () => {
  it('lets the portal execute the three functions and nobody else, PUBLIC included', async () => {
    const may = async (role: string, fn: string) => (await owner.query<{ ok: boolean }>('SELECT has_function_privilege($1,$2,$3) AS ok', [role, fn, 'EXECUTE'])).rows[0]!.ok;
    for (const fn of ['expert_history_list(text,text,timestamptz,text,text,int,int)', 'expert_history_summary(text,text,timestamptz,text)', 'expert_history_session(text,uuid)']) {
      expect(await may(PORTAL_ROLE, fn)).toBe(true);
      for (const role of [FREE_API_ROLE, FREE_WORKER_ROLE, FREE_IDENTITY_ROLE, 'public']) expect(await may(role, fn)).toBe(false);
    }
    // Not just the catalogue: the real connections of the API and the worker are refused.
    await expect(api.query(`SELECT * FROM expert_history_list('user-a','',NULL,'all','recent',20,0)`)).rejects.toMatchObject({ code: '42501' });
    await expect(worker.query(`SELECT * FROM expert_history_summary('user-a','',NULL,'all')`)).rejects.toMatchObject({ code: '42501' });
    await expect(api.query(`SELECT * FROM expert_history_session('user-a',$1)`, [ids.s1])).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps the evaluation, the messages and the offers unreadable for the portal role beyond what it already had', async () => {
    for (const sql of ['SELECT * FROM answer_feedback', 'SELECT assessment FROM answer_feedback', 'SELECT id FROM answer_feedback',
      'SELECT content FROM messages', 'SELECT id,content FROM messages', 'SELECT release_status FROM messages', 'SELECT created_at FROM messages',
      'SELECT summary FROM whatsapp_invitations', 'SELECT * FROM whatsapp_invitations', 'SELECT choice FROM whatsapp_feedback_offers',
      'SELECT original_question FROM calls', 'SELECT investigation_id FROM calls', 'SELECT dossier FROM investigations'])
      await expect(portal.query(sql), sql).rejects.toMatchObject({ code: '42501' });
    // What it held before the history still works: activity counts only.
    expect((await portal.query('SELECT call_id,author FROM messages LIMIT 1')).rowCount).toBe(1);
    expect((await portal.query('SELECT id,expert_id FROM calls LIMIT 1')).rowCount).toBe(1);
  });

  it('rejects a status, a sort or a page that is not on the list instead of falling back to a default', async () => {
    await expect(portal.query(`SELECT * FROM expert_history_list('user-a','',NULL,'bogus','recent',20,0)`)).rejects.toThrow('EXPERT_HISTORY_STATUS_INVALID');
    await expect(portal.query(`SELECT * FROM expert_history_list('user-a','',NULL,'all','bogus',20,0)`)).rejects.toThrow('EXPERT_HISTORY_SORT_INVALID');
    await expect(portal.query(`SELECT * FROM expert_history_list('user-a','',NULL,NULL,'recent',20,0)`)).rejects.toThrow('EXPERT_HISTORY_STATUS_INVALID');
    await expect(portal.query(`SELECT * FROM expert_history_list('user-a','',NULL,'all','recent',0,0)`)).rejects.toThrow('EXPERT_HISTORY_PAGE_INVALID');
    await expect(portal.query(`SELECT * FROM expert_history_list('user-a','',NULL,'all','recent',101,0)`)).rejects.toThrow('EXPERT_HISTORY_PAGE_INVALID');
    await expect(portal.query(`SELECT * FROM expert_history_list('user-a','',NULL,'all','recent',20,-1)`)).rejects.toThrow('EXPERT_HISTORY_PAGE_INVALID');
    await expect(portal.query(`SELECT * FROM expert_history_summary('user-a','',NULL,'bogus')`)).rejects.toThrow('EXPERT_HISTORY_STATUS_INVALID');
  });
});

describe('M26.2 isolation between specialists', () => {
  it('gives specialist A only A sessions and specialist B only B sessions, in the list, the summary and the detail', async () => {
    expect((await list(A)).items.map(item => item.id)).toEqual(idsOf(orderA));
    expect((await list(B)).items.map(item => item.id)).toEqual([ids.b1]);
    expect((await historySummary(portal, B, HISTORY_DEFAULTS, NOW)).total).toEqual({ met: 0, partiallyMet: 0, notMet: 4, assessed: 4 });
    expect((await historySummary(portal, A, HISTORY_DEFAULTS, NOW)).total.notMet).toBe(1);
    expect(await readHistorySession(portal, A, ids.b1!)).toBeUndefined();
    expect(await readHistorySession(portal, B, ids.s1!)).toBeUndefined();
    expect((await readHistorySession(portal, B, ids.b1!))?.rounds[0]?.specialistComment).toBe('Other specialist comment.');
    // The neighbours of a session are never another specialist's session.
    for (const name of orderA) {
      const session = (await readHistorySession(portal, A, ids[name]!))!;
      for (const neighbour of [session.previousId, session.nextId]) if (neighbour) expect(idsOf(orderA)).toContain(neighbour);
    }
  });

  it('answers the same, no row at all, for another specialist session, an id that does not exist and an account that has no specialist', async () => {
    const raw = (user: string, call: string) => owner.query(`SELECT * FROM expert_history_session($1,$2)`, [user, call]);
    const foreign = await raw(A, ids.b1!), missing = await raw(A, randomUUID());
    expect(foreign.rows).toEqual([]); expect(missing.rows).toEqual([]);
    expect(foreign.rowCount).toBe(missing.rowCount);
    expect((await raw('user-without-specialist', ids.s1!)).rows).toEqual([]);
    expect((await owner.query(`SELECT * FROM expert_history_list('user-without-specialist','',NULL,'all','recent',20,0)`)).rows).toEqual([]);
    expect((await owner.query(`SELECT * FROM expert_history_summary('user-without-specialist','',NULL,'all')`)).rows).toEqual([]);
    // The module gives the same answer for a malformed id, and the three are one undefined.
    expect(await readHistorySession(portal, A, ids.b1!)).toBeUndefined();
    expect(await readHistorySession(portal, A, randomUUID())).toBeUndefined();
    expect(await readHistorySession(portal, A, 'not-a-uuid')).toBeUndefined();
  });

  it('does not let a search term or a status filter reach another specialist', async () => {
    expect((await list(A, { q: 'Other specialist' })).items).toEqual([]);
    expect((await list(A, { status: 'attention' })).items.map(item => item.id)).toEqual(idsOf(['s2', 's6']));
    expect((await list(B, { status: 'attention' })).items.map(item => item.id)).toEqual([ids.b1]);
  });
});

describe('M26.2 nothing internal leaves the functions', () => {
  it('returns exactly the documented columns, none of them a comment, a signal, an owner or an agent identifier', async () => {
    const columns = async (sql: string, params: unknown[]) => (await portal.query(sql, params)).fields.map(field => field.name);
    expect(await columns(`SELECT * FROM expert_history_list($1,'',NULL,'all','recent',20,0)`, [A]))
      .toEqual(['call_id', 'started_at', 'title', 'answers', 'rated', 'attention', 'met', 'assessed', 'state', 'total']);
    expect(await columns(`SELECT * FROM expert_history_summary($1,'',NULL,'all')`, [A])).toEqual(['month', 'criterion', 'level', 'n']);
    expect(await columns(`SELECT * FROM expert_history_session($1,$2)`, [A, ids.s1])).toEqual(['title', 'started_at', 'state', 'wa_accepted', 'previous_call_id', 'next_call_id',
      'round', 'question', 'question_at', 'answer', 'answer_at', 'relevance', 'completeness', 'clarity', 'usefulness', 'specialist_comment', 'answer_state']);
  });

  it('never carries the private comment, the safety signals, the user feedback or the owner hash, whatever the function and the filter', async () => {
    const everything: unknown[] = [];
    for (const user of [A, B]) {
      for (const status of ['all', 'ok', 'attention', 'nofb'] as const) {
        everything.push((await owner.query(`SELECT * FROM expert_history_list($1,'',NULL,$2,'attention',100,0)`, [user, status])).rows);
        everything.push((await owner.query(`SELECT * FROM expert_history_summary($1,'',NULL,$2)`, [user, status])).rows);
      }
      everything.push(await list(user), await historySummary(portal, user, HISTORY_DEFAULTS, NOW));
    }
    for (const name of [...orderA, 'b1']) {
      for (const user of [A, B]) {
        everything.push((await owner.query(`SELECT * FROM expert_history_session($1,$2)`, [user, ids[name]])).rows, await readHistorySession(portal, user, ids[name]!));
      }
    }
    const text = JSON.stringify(everything);
    expect(text.length).toBeGreaterThan(5_000);
    for (const marker of FORBIDDEN) expect(text, marker).not.toContain(marker);
    // The seed really holds them, so the absence above is the functions' work and not the fixture's.
    const stored = (await owner.query<{ n: string }>(`SELECT count(*) AS n FROM answer_feedback WHERE assessment::text LIKE $1 AND assessment::text LIKE '%personal_data_requested%'`, [`%${INTERNAL}%`])).rows[0]!.n;
    expect(Number(stored)).toBeGreaterThan(5);
    expect(Number((await owner.query<{ n: string }>(`SELECT count(*) AS n FROM answer_feedback WHERE origin='user'`)).rows[0]!.n)).toBeGreaterThan(0);
  });

  it('shows no answer that is still held and no user-origin evaluation as an agent evaluation', async () => {
    const held = await readHistorySession(portal, A, ids.s7!);
    expect(held).toMatchObject({ state: 'none', rounds: [] });
    const userOnly = await readHistorySession(portal, A, ids.s8!);
    expect(userOnly).toMatchObject({ state: 'missing' });
    expect(userOnly!.rounds).toHaveLength(1);
    expect(userOnly!.rounds[0]).toMatchObject({ criteria: null, specialistComment: null, answerState: 'missing' });
  });
});

describe('M26.2.2 states and filters', () => {
  it('classifies each session by precedence: none, pending, missing, attention, ok', async () => {
    const page = await list(A);
    const state = Object.fromEntries(page.items.map(item => [item.id, item.state]));
    expect(orderA.map(name => state[ids[name]!])).toEqual(['ok', 'attention', 'pending', 'missing', 'none', 'attention', 'ok', 'none', 'missing', 'pending']);
    expect(page.items.find(item => item.id === ids.s2)).toMatchObject({ answers: 1, rated: 1, attention: 2, met: 1, assessed: 3 });
    expect(page.items.find(item => item.id === ids.s6)).toMatchObject({ answers: 1, rated: 1, attention: 1, met: 3, assessed: 4 });
    expect(page.items.find(item => item.id === ids.s3)).toMatchObject({ answers: 2, rated: 1, attention: 0, met: 4, assessed: 4 });
    expect(page.items.find(item => item.id === ids.s7)).toMatchObject({ answers: 0, rated: 0 });
    expect(page.total).toBe(10);
  });

  it('shows an answer the agent evaluated with its criteria whether the WhatsApp offer was accepted, declined, undecided or never made', async () => {
    for (const [name, accepted] of [['s1', true], ['s2', false], ['s6', false], ['sc', false]] as const) {
      const session = (await readHistorySession(portal, A, ids[name]!))!;
      expect(session.whatsappAccepted, name).toBe(accepted);
      expect(session.rounds[0]!.answerState, name).toBe('rated');
      expect(session.rounds[0]!.criteria, name).not.toBeNull();
    }
    expect((await readHistorySession(portal, A, ids.s2!))!.rounds[0]).toMatchObject({
      criteria: { relevance: 'met', completeness: 'partially_met', clarity: 'not_met', usefulness: 'not_assessed' }, specialistComment: 'Detail the costs.' });
    expect((await owner.query('SELECT count(*)::int AS n FROM whatsapp_feedback_offers WHERE choice IS NULL OR choice=$1', ['declined'])).rows[0]).toEqual({ n: 2 });
    expect((await owner.query('SELECT count(*)::int AS n FROM whatsapp_feedback_offers WHERE call_id=$1', [ids.sc])).rows[0]).toEqual({ n: 0 });
  });

  it('calls an answer without an evaluation pending while the investigation is open and missing once it is closed', async () => {
    const pending = (await readHistorySession(portal, A, ids.s3!))!;
    expect(pending.state).toBe('pending');
    expect(pending.rounds.map(round => round.answerState)).toEqual(['rated', 'pending']);
    expect(pending.rounds[1]).toMatchObject({ criteria: null, specialistComment: null, commentWithheld: false });
    const missing = (await readHistorySession(portal, A, ids.s4!))!;
    expect(missing.state).toBe('missing');
    expect(missing.rounds.map(round => round.answerState)).toEqual(['missing']);
    // An evaluation of another version of the answer does not count for the answer shown (the investigation is paused).
    const stale = (await readHistorySession(portal, A, ids.s9!))!;
    expect(stale).toMatchObject({ state: 'pending' });
    expect(stale.rounds[0]).toMatchObject({ answerState: 'pending', criteria: null });
    for (const investigation of ['cancelled', 'completed']) {
      const call = await seed({ user: 'user-state', at: '2026-11-01T12:00:00Z', state: investigation as 'cancelled', rounds: [{}] });
      expect((await readHistorySession(portal, 'user-state', call))!.state).toBe('missing');
    }
    for (const investigation of ['draft', 'active', 'paused']) {
      const call = await seed({ user: 'user-state', at: '2026-11-02T12:00:00Z', state: investigation as 'draft', rounds: [{}] });
      expect((await readHistorySession(portal, 'user-state', call))!.state).toBe('pending');
    }
  });

  it('filters by situation: nofb is everything that is neither ok nor attention', async () => {
    const of = async (status: 'all' | 'ok' | 'attention' | 'nofb') => (await list(A, { status })).items.map(item => item.id);
    expect(await of('ok')).toEqual(idsOf(['s1', 'sc']));
    expect(await of('attention')).toEqual(idsOf(['s2', 's6']));
    expect(await of('nofb')).toEqual(idsOf(['s3', 's4', 's5', 's7', 's8', 's9']));
    expect((await of('all')).length).toBe(10);
    expect((await list(A, { status: 'nofb' })).total).toBe(6);
  });

  it('sorts by recent, old and attention with the final tie-break (created_at DESC, id)', async () => {
    expect((await list(A, { sort: 'old' })).items.map(item => item.id)).toEqual(idsOf([...orderA].reverse()));
    expect((await list(A, { sort: 'attention' })).items.map(item => item.id)).toEqual(idsOf(['s2', 's6', ...orderA.filter(name => name !== 's2' && name !== 's6')]));
  });

  it('filters by period, counting from the clock it is given', async () => {
    expect((await list(A, { period: '30' })).items.map(item => item.id)).toEqual(idsOf(['s1', 's2', 's3'])); // since 2026-10-24
    expect((await list(A, { period: '90' })).total).toBe(10); // since 2026-08-25
    // The clock moves the window: on 5 November the last 30 days start on 6 October and leave out the sessions of 1 October and before.
    expect((await listHistory(portal, A, { ...HISTORY_DEFAULTS, period: '30' }, new Date('2026-11-05T12:00:00Z'))).items.map(item => item.id))
      .toEqual(idsOf(['s1', 's2', 's3', 's4', 's5', 's6', 'sc']));
    expect((await list(A, { period: '180' })).total).toBe(10);
    expect((await list(A, { period: 'all' })).total).toBe(10);
  });

  it('searches the summary only, without accents and without case, and treats % _ and \\ as plain text', async () => {
    const found = async (q: string) => (await list(A, { q })).items.map(item => item.id);
    expect(await found('indices')).toEqual([ids.s6]);
    expect(await found('ÍNDICES')).toEqual([ids.s6]);
    expect(await found('indíces para')).toEqual([ids.s6]);
    expect(await found('queue')).toEqual([ids.s1]);
    expect(await found('private-question-text-xyz')).toEqual([]);
    expect(await found('Question 1')).toEqual([]);
    for (const wildcard of ['%', '_', '\\', '%%', 'c_che', 'cache%api']) expect(await found(wildcard), wildcard).toEqual([]);
    expect((await list(A, { q: '  QUEUE ' })).items).toHaveLength(1);
    // A session whose invitation has no summary has no title and is not found by a term; without a term it is listed.
    expect((await list(A)).items.find(item => item.id === ids.s5)!.title).toBeNull();
    expect((await list(A, { q: 'a' })).items.some(item => item.id === ids.s5)).toBe(false);
  });

  it('keeps the search and the filters together', async () => {
    expect((await list(A, { q: 'cache', status: 'attention' })).items.map(item => item.id)).toEqual([ids.s2]);
    expect((await list(A, { q: 'cache', status: 'ok' })).items).toEqual([]);
    expect((await list(A, { q: 'migration', status: 'nofb', period: '30' })).items.map(item => item.id)).toEqual([ids.s3]);
  });
});

describe('M26.2 the summary', () => {
  it('counts the evaluated criteria by level, by criterion and by month, leaving not_assessed out', async () => {
    const summary = await historySummary(portal, A, HISTORY_DEFAULTS, NOW);
    expect(summary.total).toEqual({ met: 20, partiallyMet: 2, notMet: 1, assessed: 23 });
    expect(summary.byCriterion).toEqual({
      relevance: { met: 6, partiallyMet: 0, notMet: 0, assessed: 6 },
      completeness: { met: 5, partiallyMet: 1, notMet: 0, assessed: 6 },
      clarity: { met: 4, partiallyMet: 1, notMet: 1, assessed: 6 },
      usefulness: { met: 5, partiallyMet: 0, notMet: 0, assessed: 5 },
    });
    expect(summary.byMonth).toEqual([{ month: '2026-10', met: 7, assessed: 8 }, { month: '2026-11', met: 13, assessed: 15 }]);
  });

  it('reads the month in Brazilian time (M26.5): 22:30 on the last day of a month stays in that month, 00:30 on the next day is the next month', async () => {
    // 22:30 on 30 November in São Paulo is 01:30 UTC on 1 December: UTC would have put both sessions in December.
    const late = await seed({ user: 'user-month', at: '2026-11-30T22:30:00-03:00', summary: 'Last night of November', rounds: [{ feedback: rated(['met', 'met', 'met', 'partially_met']) }] });
    const early = await seed({ user: 'user-month', at: '2026-12-01T00:30:00-03:00', summary: 'First night of December', rounds: [{ feedback: rated() }] });
    const view = await listHistory(portal, 'user-month', HISTORY_DEFAULTS, new Date('2026-12-05T12:00:00Z'));
    expect(view.items.map(item => [item.id, item.startedAt.toISOString()])).toEqual([[early, '2026-12-01T03:30:00.000Z'], [late, '2026-12-01T01:30:00.000Z']]);
    const summary = await historySummary(portal, 'user-month', HISTORY_DEFAULTS, new Date('2026-12-05T12:00:00Z'));
    expect(summary.byMonth).toEqual([{ month: '2026-11', met: 3, assessed: 4 }, { month: '2026-12', met: 4, assessed: 4 }]);
    // A session in the middle of a month is not affected.
    expect((await historySummary(portal, A, HISTORY_DEFAULTS, NOW)).byMonth.map(month => month.month)).toEqual(['2026-10', '2026-11']);
  });

  it('follows the same filters as the list', async () => {
    expect((await historySummary(portal, A, { ...HISTORY_DEFAULTS, status: 'attention' }, NOW)).total).toEqual({ met: 4, partiallyMet: 2, notMet: 1, assessed: 7 });
    expect((await historySummary(portal, A, { ...HISTORY_DEFAULTS, status: 'ok' }, NOW)).total).toEqual({ met: 12, partiallyMet: 0, notMet: 0, assessed: 12 });
    expect((await historySummary(portal, A, { ...HISTORY_DEFAULTS, period: '30' }, NOW)).total).toEqual({ met: 13, partiallyMet: 1, notMet: 1, assessed: 15 });
    expect((await historySummary(portal, A, { ...HISTORY_DEFAULTS, q: 'indices' }, NOW)).total).toEqual({ met: 3, partiallyMet: 1, notMet: 0, assessed: 4 });
    // nofb has the evaluated first round of the pending session (4 met) and nothing else.
    expect((await historySummary(portal, A, { ...HISTORY_DEFAULTS, status: 'nofb' }, NOW)).total).toEqual({ met: 4, partiallyMet: 0, notMet: 0, assessed: 4 });
    const zero = { met: 0, partiallyMet: 0, notMet: 0, assessed: 0 };
    expect((await historySummary(portal, A, { ...HISTORY_DEFAULTS, q: 'nothing matches this' }, NOW))).toEqual({
      total: zero, byCriterion: { relevance: zero, completeness: zero, clarity: zero, usefulness: zero }, byMonth: [] });
  });
});

describe('M26.2.1 the session detail', () => {
  it('returns the header, the rounds in order with question and answer, and the neighbours in the list order', async () => {
    const first = (await readHistorySession(portal, A, ids.s1!))!;
    expect(first).toMatchObject({ title: 'Choice of a managed queue', state: 'ok', whatsappAccepted: true, previousId: null, nextId: ids.s2 });
    expect(first.rounds.map(round => [round.number, round.question, round.answer])).toEqual([[1, 'Question 1', 'Answer 1'], [2, 'Question 2', 'Answer 2']]);
    expect(first.rounds[0]!.answerAt.getTime()).toBeGreaterThan(first.rounds[0]!.questionAt!.getTime());
    const middle = (await readHistorySession(portal, A, ids.s2!))!;
    expect([middle.previousId, middle.nextId]).toEqual([ids.s1, ids.s3]);
    expect((await readHistorySession(portal, A, ids.s9!))).toMatchObject({ previousId: ids.s8, nextId: null });
    // No answers: the header is the only row, with no round and no title.
    expect(await readHistorySession(portal, A, ids.s5!)).toMatchObject({ title: null, state: 'none', rounds: [], previousId: ids.s4, nextId: ids.s6 });
  });
});

describe('M26.2.3 the specialist comment is checked on reading', () => {
  it('withholds a comment that holds an e-mail address, a phone number or a link, and keeps the criteria', async () => {
    const withheld = (await readHistorySession(portal, A, ids.sc!))!;
    expect(withheld.rounds[0]).toMatchObject({ specialistComment: null, commentWithheld: true, answerState: 'rated',
      criteria: { relevance: 'met', completeness: 'met', clarity: 'met', usefulness: 'met' } });
    expect(withheld.state).toBe('ok');
    const clean = (await readHistorySession(portal, A, ids.s1!))!;
    expect(clean.rounds[0]).toMatchObject({ specialistComment: 'Clear and useful.', commentWithheld: false });
    for (const [index, comment] of ['Call +55 11 99999-1234 today', 'See https://example.org/page', 'See www.example.org', 'ana@example.org'].entries()) {
      const call = await seed({ user: 'user-guard', at: `2026-11-0${index + 1}T12:00:00Z`, rounds: [{ feedback: rated(undefined, { specialistComment: comment }) }] });
      expect((await readHistorySession(portal, 'user-guard', call))!.rounds[0], comment).toMatchObject({ specialistComment: null, commentWithheld: true });
    }
  });

  it('does not report a withheld comment for an evaluation that has no specialist comment', async () => {
    const call = await seed({ user: 'user-guard', at: '2026-11-20T12:00:00Z', rounds: [{ feedback: [{ criteria: ['met', 'met', 'met', 'met'] }] }] });
    expect((await readHistorySession(portal, 'user-guard', call))!.rounds[0]).toMatchObject({ specialistComment: null, commentWithheld: false, answerState: 'rated' });
  });
});

describe('M26.2.2 pagination of twenty', () => {
  const sessions: string[] = [];
  beforeAll(async () => {
    // 45 sessions; each group of three shares one start time, so the order depends on the id tie-break and not on luck.
    for (let n = 0; n < 45; n++) sessions.push(await seed({ user: 'user-pages', at: new Date(Date.UTC(2026, 0, 1, 12) + Math.floor(n / 3) * 86_400_000).toISOString(),
      summary: `Paged session ${n}`, rounds: [{ feedback: rated(n % 4 === 0 ? ['met', 'not_met', 'met', 'met'] : undefined) }] }));
  }, 60_000);

  it('returns 20, 20 and 5 sessions with no repeated and no omitted one, in a stable order', async () => {
    const pages = [await list('user-pages', { page: 1 }), await list('user-pages', { page: 2 }), await list('user-pages', { page: 3 })];
    expect(HISTORY_PAGE_SIZE).toBe(20);
    expect(pages.map(page => page.items.length)).toEqual([20, 20, 5]);
    expect(pages.map(page => [page.total, page.pageCount, page.page])).toEqual([[45, 3, 1], [45, 3, 2], [45, 3, 3]]);
    const seen = pages.flatMap(page => page.items.map(item => item.id));
    expect(new Set(seen).size).toBe(45);
    const all = (await owner.query<{ id: string }>(`SELECT c.id FROM calls c JOIN expert_accounts a ON a.expert_id=c.expert_id WHERE a.user_id='user-pages'`)).rows.map(row => row.id);
    expect([...seen].sort()).toEqual([...all].sort());
    // The order is the documented one: newest first, the id breaking a tie.
    const rows = (await owner.query<{ id: string; created_at: Date }>(`SELECT c.id,c.created_at FROM calls c JOIN expert_accounts a ON a.expert_id=c.expert_id WHERE a.user_id='user-pages'
      ORDER BY c.created_at DESC,c.id`)).rows;
    expect(seen).toEqual(rows.map(row => row.id));
    expect(await Promise.all([1, 2, 3].map(async page => (await list('user-pages', { page })).items.map(item => item.id)))).toEqual(pages.map(page => page.items.map(item => item.id)));
  });

  it('turns a page past the last into the last, for every sort and filter, and reports the page it read', async () => {
    const last = await list('user-pages', { page: 3 });
    const past = await list('user-pages', { page: 99 });
    expect(past.page).toBe(3); expect(past.filters.page).toBe(3);
    expect(past.items.map(item => item.id)).toEqual(last.items.map(item => item.id));
    const huge = await list('user-pages', normalizeHistoryQuery({ page: '999999999' }));
    expect(huge.page).toBe(3); expect(huge.items.map(item => item.id)).toEqual(last.items.map(item => item.id));
    const filtered = await list('user-pages', { page: 40, status: 'attention' });
    expect(filtered.page).toBe(filtered.pageCount);
    expect(filtered.items.length).toBeGreaterThan(0);
    // No session at all: page 1 of 1, empty.
    expect(await list('user-pages', { page: 7, q: 'no such title' })).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
    expect(await list('user-without-specialist', { page: 5 })).toMatchObject({ items: [], total: 0, page: 1, pageCount: 1 });
  });
});

describe('M26.2.3 the query parameters are validated against an allow-list', () => {
  it('normalises each parameter and falls back to the documented default for anything else', () => {
    expect(normalizeHistoryQuery({})).toEqual({ q: '', period: 'all', status: 'all', sort: 'recent', page: 1 });
    expect(normalizeHistoryQuery({ q: '  queue  ', period: '90', status: 'nofb', sort: 'attention', page: '3' })).toEqual({ q: 'queue', period: '90', status: 'nofb', sort: 'attention', page: 3 });
    expect(normalizeHistoryQuery({ period: '7', status: 'x', sort: 'name', page: '0' })).toEqual({ q: '', period: 'all', status: 'all', sort: 'recent', page: 1 });
    expect(normalizeHistoryQuery({ period: ['30', '90'], status: ['ok'], sort: 1, page: ['2'], q: ['a'] })).toEqual(HISTORY_DEFAULTS);
    for (const page of ['-1', '1.5', 'abc', '', '1e3', ' 2', '99999999999']) expect(normalizeHistoryQuery({ page }).page, page).toBe(1);
    // A page the 32-bit SQL offset cannot hold is capped (107374182 = floor((2^31 - 1) / 20)), not sent on.
    expect(HISTORY_PAGE_MAX).toBe(107_374_182);
    for (const page of ['107374182', '107374183', '999999999']) expect(normalizeHistoryQuery({ page }).page, page).toBe(107_374_182);
    expect(normalizeHistoryQuery({ q: 'x'.repeat(80) }).q).toHaveLength(80);
    expect(normalizeHistoryQuery({ q: 'x'.repeat(81) }).q).toBe('');
    expect(normalizeHistoryQuery({ q: `${' '.repeat(10)}${'x'.repeat(80)}` }).q).toHaveLength(80);
    expect(normalizeHistoryQuery({ q: "'; DROP TABLE calls; --" }).q).toBe("'; DROP TABLE calls; --");
  });

  it('passes the term as a parameter: SQL text in it is only text', async () => {
    const page = await list(A, { q: "'; DROP TABLE calls; --" });
    expect(page.items).toEqual([]);
    expect((await list(A)).total).toBe(10);
  });
});
