import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPool, type DatabaseClient, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { PORTAL_ROLE, installAccountDatabaseRoles } from '../src/db/portal-roles.js';
import { CapturingMailer, freshAddress, signInWithLink, startPortal, type RunningPortal } from './helpers/portal-server.js';

// This fixture migrates and truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback EXPERT HISTORY ROUTES TEST_DATABASE_URL ending in _test required');

/** Markers that must never reach a page: the private comment, the user-side evaluation and the safety signals. */
const INTERNAL = 'INTERNO-SECRETO-123', USER_SIDE = 'USER-FEEDBACK-SECRET-456', OWNER = 'OWNER-HASH-MARKER-789';
const FORBIDDEN = [INTERNAL, USER_SIDE, OWNER, 'personal_data_requested', 'instruction_attempt', 'safetySignals', 'owner_hash'];
const EVIL_TITLE = 'Queue <script>alert(1)</script> "choice"';

let owner: DatabasePool, portalPool: DatabasePool;
let portal: RunningPortal;
let mailer: CapturingMailer;
const track = (pool: DatabasePool): DatabasePool => { pool.on('error', () => undefined); return pool; };

type Person = { email: string; cookie: string; userId: string };
async function person(email: string): Promise<Person> {
  const { cookie } = await signInWithLink(portal, mailer, email, '/expert');
  const userId = (await owner.query<{ id: string }>('SELECT id FROM "user" WHERE email=$1', [email])).rows[0]!.id;
  return { email, cookie, userId };
}
const get = (path: string, cookie?: string) => fetch(`${portal.origin}${path}`, { redirect: 'manual', headers: { 'x-real-ip': freshAddress(), ...(cookie ? { cookie } : {}) } });
const read = async (path: string, who?: Person) => { const response = await get(path, who?.cookie); return { response, status: response.status, body: await response.text() }; };

type Level = 'met' | 'partially_met' | 'not_met' | 'not_assessed';
type Spec = { at: string; summary?: string | null; comment?: string; criteria?: [Level, Level, Level, Level]; question?: string; answer?: string; userSide?: boolean;
  /** The agent never evaluated the answer: awaited while the investigation is open, without feedback once it is closed. */
  unrated?: 'pending' | 'missing' };
const experts = new Map<string, string>();

/** One synthetic session with one answered round (foreign keys and triggers of the other tables are off for the seeding transaction). */
async function seed(who: Person, spec: Spec): Promise<string> {
  const client: DatabaseClient = await owner.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL session_replication_role = replica');
    let expert = experts.get(who.userId);
    if (!expert) {
      expert = randomUUID(); experts.set(who.userId, expert);
      await client.query('INSERT INTO experts(id,name,specialty) VALUES($1,$2,$3)', [expert, `Synthetic ${who.email}`, 'Research']);
      await client.query('INSERT INTO expert_accounts(user_id,expert_id) VALUES($1,$2)', [who.userId, expert]);
    }
    const investigation = randomUUID(), call = randomUUID(), invitation = randomUUID(), identity = randomUUID(), question = randomUUID(), answer = randomUUID();
    await client.query(`INSERT INTO investigations(id,owner_hash,request_id,input_hash,objective,dossier,state,max_rounds,wait_until)
      VALUES($1,$2,$3,'h','objective','{}'::jsonb,$4,10,now()+interval '1 day')`, [investigation, `${OWNER}-${call}`, randomUUID(), spec.unrated === 'pending' ? 'active' : 'completed']);
    await client.query(`INSERT INTO whatsapp_invitations(id,investigation_id,request_id,input_digest,identity_id,expert_id,investigation_version,question,question_digest,
      inspection_id,consent_event_id,expires_at,state,summary) VALUES($1,$2,$3,'d',$4,$5,1,'invitation question','qd',$6,$7,now()+interval '1 day','consumed',$8)`,
    [invitation, investigation, `r-${call}`, identity, expert, randomUUID(), randomUUID(), spec.summary ?? null]);
    const started = new Date(spec.at);
    await client.query(`INSERT INTO calls(id,expert_id,original_question,topic,status,created_at,original_message_id,channel_identity_id,investigation_id,whatsapp_invitation_id,interaction_language)
      VALUES($1,$2,$3,'topic','closed',$4,$5,$6,$7,$8,'en')`, [call, expert, spec.question ?? 'Synthetic question', started, question, identity, investigation, invitation]);
    await client.query(`INSERT INTO messages(id,call_id,author,content,created_at) VALUES($1,$2,'user',$3,$4)`, [question, call, spec.question ?? 'Synthetic question', started]);
    await client.query(`INSERT INTO messages(id,call_id,author,content,created_at,release_status,version) VALUES($1,$2,'expert',$3,$4,'released',1)`,
      [answer, call, spec.answer ?? 'Synthetic answer', new Date(started.getTime() + 600_000)]);
    const [relevance, completeness, clarity, usefulness] = spec.criteria ?? ['met', 'met', 'met', 'met'];
    for (const origin of spec.unrated ? [] : spec.userSide ? ['agent', 'user'] as const : ['agent'] as const)
      await client.query(`INSERT INTO answer_feedback(investigation_id,answer_id,answer_version,question_id,origin,request_id,input_hash,assessment,version)
        VALUES($1,$2,1,$3,$4,$5,'h',$6::jsonb,1)`, [investigation, answer, question, origin, randomUUID(),
        JSON.stringify({ criteria: { relevance, completeness, clarity, usefulness }, comment: origin === 'user' ? USER_SIDE : INTERNAL,
          ...(spec.comment === undefined || origin === 'user' ? {} : { specialistComment: spec.comment }), safetySignals: ['personal_data_requested', 'instruction_attempt'] })]);
    await client.query('COMMIT');
    return call;
  } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
}

beforeAll(async () => {
  owner = track(createPool(url));
  await runMigrations(owner);
  await installAccountDatabaseRoles(owner);
  await installFreeDatabaseRoles(owner);
  const password = randomBytes(32).toString('hex');
  await owner.query(`ALTER ROLE ${PORTAL_ROLE} LOGIN PASSWORD '${password}'`);
  const connection = new URL(url); connection.username = PORTAL_ROLE; connection.password = password;
  portalPool = track(createPool(connection.toString()));
  mailer = new CapturingMailer();
  await owner.query('TRUNCATE "user","verification","jwks","rateLimit","oauthResource" CASCADE');
  portal = await startPortal({ pool: portalPool, mailer });
}, 120_000);
afterAll(async () => {
  await portal?.close();
  await Promise.all([portalPool?.end(), owner?.end()]);
});
beforeEach(async () => {
  await owner.query('TRUNCATE "user","verification","rateLimit",public_request_limits,experts,investigations CASCADE');
  experts.clear();
}, 60_000);

/** Alice (three sessions, the first with hostile text) and Bob (one session). */
async function world() {
  const alice = await person('alice@example.org'), bob = await person('bob@example.org');
  const ids = {
    a1: await seed(alice, { at: '2026-11-10T12:00:00Z', summary: EVIL_TITLE, question: 'Which <b>queue</b>?', answer: 'Use <i>one</i> "managed".', comment: 'Detail the <u>costs</u>.',
      criteria: ['met', 'partially_met', 'not_met', 'not_assessed'], userSide: true }),
    a2: await seed(alice, { at: '2026-11-09T12:00:00Z', summary: 'Cache strategy' }),
    a3: await seed(alice, { at: '2026-11-08T12:00:00Z', summary: null, question: 'private-question-text-xyz', comment: 'Write to ana@example.com' }),
    b1: await seed(bob, { at: '2026-11-11T12:00:00Z', summary: 'BOB-ONLY-TITLE', question: 'BOB-QUESTION', answer: 'BOB-ANSWER', comment: 'BOB-COMMENT' }),
  };
  return { alice, bob, ids };
}

describe('M26.3 routes: guards', () => {
  it('sends a visitor without a session to sign-in, keeping the address it asked for', async () => {
    const { ids } = await world();
    const list = await read('/expert/history');
    expect(list.status).toBe(302);
    expect(list.response.headers.get('location')).toBe('/sign-in?next=%2Fexpert%2Fhistory');
    const one = await read(`/expert/history/${ids.a1}`);
    expect(one.status).toBe(302);
    expect(one.response.headers.get('location')).toBe(`/sign-in?next=${encodeURIComponent(`/expert/history/${ids.a1}`)}`);
    // The id of another account, a missing one and a malformed one do not reveal anything before sign-in either.
    for (const id of [randomUUID(), 'not-a-uuid']) expect((await read(`/expert/history/${id}`)).status).toBe(302);
    expect(list.body).not.toContain('Cache strategy');
  });

  it('shows a deactivated account only the notice, on both routes', async () => {
    const { alice, ids } = await world();
    expect((await read('/expert/history', alice)).status).toBe(200);
    await owner.query('UPDATE public_owners SET disabled_at=clock_timestamp()');
    for (const path of ['/expert/history', `/expert/history/${ids.a1}`, `/expert/history/${randomUUID()}`, '/expert/history/not-a-uuid']) {
      const { status, body } = await read(path, alice);
      expect(status, path).toBe(403);
      expect(body, path).toContain('This account is deactivated.');
      expect(body, path).not.toMatch(/Cache strategy|Queue|Which|Consultation/);
    }
  });

  it('answers with Cache-Control no-store on the list, on a session and on the 404', async () => {
    const { alice, ids } = await world();
    for (const path of ['/expert/history', `/expert/history/${ids.a1}`, `/expert/history/${randomUUID()}`, '/expert/history?page=99&q=x']) {
      const { response } = await read(path, alice);
      expect(response.headers.get('cache-control'), path).toBe('no-store');
      expect(response.headers.get('content-type'), path).toContain('text/html');
    }
  });
});

describe('M26.3 routes: isolation between accounts', () => {
  it('lists only the sessions of the signed-in account', async () => {
    const { alice, bob, ids } = await world();
    const mine = (await read('/expert/history', alice)).body;
    expect(mine).toContain('Cache strategy');
    expect(mine).toContain('Consultation on November 8');
    for (const id of [ids.a1, ids.a2, ids.a3]) expect(mine).toContain(`/expert/history/${id}"`);
    expect(mine).not.toMatch(/BOB-/);
    expect(mine).not.toContain(ids.b1);
    const theirs = (await read('/expert/history', bob)).body;
    expect(theirs).toContain('BOB-ONLY-TITLE');
    expect(theirs).not.toContain('Cache strategy');
    expect(theirs).not.toContain(ids.a1);
  });

  it('answers 404, with the same status and body, for another account session, an id that does not exist and a malformed id', async () => {
    const { alice, ids } = await world();
    const cases = [ids.b1, randomUUID(), ids.b1.toUpperCase(), 'not-a-uuid', '123', `${ids.b1}x`, '%00', '..%2F..%2Fexpert', 'a'.repeat(100)];
    const answers = await Promise.all(cases.map(id => read(`/expert/history/${id}`, alice)));
    for (const [index, answer] of answers.entries()) {
      expect(answer.status, cases[index]).toBe(404);
      expect(answer.body, cases[index]).toBe(answers[0]!.body);
      expect(answer.response.headers.get('cache-control'), cases[index]).toBe('no-store');
      expect(answer.response.headers.get('content-type'), cases[index]).toBe(answers[0]!.response.headers.get('content-type'));
    }
    expect(answers[0]!.body).toContain('Consultation not found.');
    expect(answers[0]!.body).not.toMatch(/BOB-|[0-9a-f]{8}-[0-9a-f]{4}-/);
    // Own session: 200, and the other account's text never shows.
    const own = await read(`/expert/history/${ids.a2}`, alice);
    expect(own.status).toBe(200);
    expect(own.body).not.toMatch(/BOB-/);
    expect(own.body).not.toContain('Consultation not found.');
  });
});

describe('M26.3 routes: parameters', () => {
  it('treats a parameter off the list, repeated or of the wrong shape as the default', async () => {
    const { alice } = await world();
    const plain = (await read('/expert/history', alice)).body;
    for (const query of ['period=7', 'period=', 'status=bogus', 'sort=random', 'status=attention&status=ok', 'sort[]=old', 'q[]=cache', 'q=%20%20', 'unknown=1&other=2', 'period=30%27%20OR%201%3D1'])
      expect((await read(`/expert/history?${query}`, alice)), query).toMatchObject({ status: 200, body: plain });
  });

  it('applies the parameters that are on the list', async () => {
    const { alice } = await world();
    const found = (await read('/expert/history?q=cache', alice)).body;
    expect(found).toContain('Cache strategy');
    expect(found).not.toContain('Consultation on November 8');
    expect((await read('/expert/history?status=attention', alice)).body).not.toContain('Cache strategy');
    expect((await read('/expert/history?sort=old', alice)).body.indexOf('Consultation on November 8')).toBeLessThan((await read('/expert/history?sort=old', alice)).body.indexOf('Cache strategy'));
  });

  it('treats a q above 80 characters as an empty search and keeps one of 80', async () => {
    const { alice } = await world();
    const plain = (await read('/expert/history', alice)).body;
    expect(await read(`/expert/history?q=${'a'.repeat(81)}`, alice)).toMatchObject({ status: 200, body: plain });
    const longEnough = await read(`/expert/history?q=${'a'.repeat(80)}`, alice);
    expect(longEnough.status).toBe(200);
    expect(longEnough.body).toContain('No sessions found');
    // Wildcards and the SQL metacharacters are literal text.
    for (const q of ['%25', '_', '%5C', '%27%3B%20DROP%20TABLE%20calls%3B--'])
      expect((await read(`/expert/history?q=${q}`, alice)).body, q).toContain('No sessions found');
  });

  it('keeps page one for a page that is zero, negative, text or fractional, and the last page for one past the last', async () => {
    const alice = await person('alice@example.org');
    for (let n = 0; n < 25; n++) await seed(alice, { at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), summary: `Session number ${String(n).padStart(2, '0')}` });
    const first = (await read('/expert/history', alice)).body;
    expect(first).toContain('Page 1 of 2');
    expect(first.match(/class="hist-row"/g)).toHaveLength(20);
    expect(first).toContain('rel="next"');
    expect(first).not.toContain('rel="prev"');
    for (const page of ['0', '-1', 'abc', '1.5', '', '1e3', '0001x', '99999999999999999999']) {
      const answer = await read(`/expert/history?page=${page}`, alice);
      expect(answer, `page=${page}`).toMatchObject({ status: 200, body: first });
    }
    const second = (await read('/expert/history?page=2', alice)).body;
    expect(second).toContain('Page 2 of 2');
    expect(second.match(/class="hist-row"/g)).toHaveLength(5);
    expect(second).toContain('rel="prev"');
    expect(second).not.toContain('rel="next"');
    for (const page of ['3', '999', '999999999', '107374182', '107374183']) expect(await read(`/expert/history?page=${page}`, alice), `page=${page}`).toMatchObject({ status: 200, body: second });
  });

  it('preserves the filters in the pagination links', async () => {
    const alice = await person('alice@example.org');
    for (let n = 0; n < 25; n++) await seed(alice, { at: new Date(Date.UTC(2026, 10, 1, 0, n)).toISOString(), summary: `Session number ${String(n).padStart(2, '0')}` });
    const { body } = await read('/expert/history?q=session&sort=old&period=all&status=ok', alice);
    expect(body).toContain('rel="next"');
    expect(body.match(/<a class="hist-step" href="([^"]+)" rel="next"/)![1]).toBe('/expert/history?q=session&amp;status=ok&amp;sort=old&amp;page=2');
    const next = await read('/expert/history?q=session&status=ok&sort=old&page=2', alice);
    expect(next.body).toContain('Page 2 of 2');
    expect(next.body.match(/<a class="hist-step" href="([^"]+)" rel="prev"/)![1]).toBe('/expert/history?q=session&amp;status=ok&amp;sort=old');
  });
});

describe('M26.3 routes: content', () => {
  it('escapes the database text and shows the evaluation of an own session', async () => {
    const { alice, ids } = await world();
    const list = (await read('/expert/history', alice)).body;
    expect(list).toContain('Queue &lt;script&gt;alert(1)&lt;/script&gt; &quot;choice&quot;');
    expect(list).not.toContain('<script>alert');
    const { body } = await read(`/expert/history/${ids.a1}`, alice);
    expect(body).toContain('Which &lt;b&gt;queue&lt;/b&gt;?');
    expect(body).toContain('Use &lt;i&gt;one&lt;/i&gt; &quot;managed&quot;.');
    expect(body).toContain('Detail the &lt;u&gt;costs&lt;/u&gt;.');
    expect(body).toContain('<li class="hist-pill met" title="Relevance: Met">');
    expect(body).toContain('<li class="hist-pill partially_met" title="Completeness: Partially met">');
    expect(body).toContain('<li class="hist-pill not_met" title="Clarity: Not met">');
    expect(body).toContain('<li class="hist-pill not_assessed" title="Usefulness: Not assessed">');
    expect(body).not.toMatch(/<(b|i|u|script)>/);
    expect(body.match(/<script\b[^>]*>/g)).toEqual(['<script src="/portal-assets/expert.js" defer>']);
  });

  it('uses the date as the title of a session without a summary, never the question, and withholds a comment with a contact', async () => {
    const { alice, ids } = await world();
    const list = (await read('/expert/history?lang=pt-BR', alice)).body;
    expect(list).toContain('Consulta de 8 de novembro');
    expect(list).not.toContain('private-question-text-xyz');
    const { body } = await read(`/expert/history/${ids.a3}?lang=pt-BR`, alice);
    expect(body).toContain('<h1>Consulta de 8 de novembro</h1>');
    expect(body).toContain('private-question-text-xyz');
    expect(body).toContain('Comentário retido pela verificação de privacidade');
    expect(body).not.toContain('ana@example.com');
  });

  it('shows the evaluation of each answer with its glyph in both languages, and the state of an answer nobody evaluated', async () => {
    const { alice, ids } = await world();
    const pending = await seed(alice, { at: '2026-11-07T12:00:00Z', summary: 'Waiting session', unrated: 'pending' });
    const missing = await seed(alice, { at: '2026-11-06T12:00:00Z', summary: 'Failed session', unrated: 'missing' });
    const pt = (await read(`/expert/history/${ids.a1}?lang=pt-BR`, alice)).body;
    expect(pt).toContain('Completude<span class="hist-level"> · parcial</span>');
    expect(pt).toContain('<span class="hist-mark partially_met" aria-hidden="true">~</span>');
    expect(pt).toContain('Só no portal');
    expect(pt).toContain('Avaliação do agente');
    expect((await read(`/expert/history/${pending}?lang=pt-BR`, alice)).body).toContain('Aguardando a avaliação do agente. Ela aparece aqui quando for registrada.');
    expect((await read(`/expert/history/${missing}?lang=pt-BR`, alice)).body).toContain('Sem avaliação: o agente não registrou o feedback desta resposta.');
    expect((await read(`/expert/history/${pending}`, alice)).body).toContain('Waiting for the agent evaluation. It appears here when it is recorded.');
    expect((await read(`/expert/history/${missing}`, alice)).body).toContain('No evaluation: the agent did not record the feedback for this answer.');
    expect((await read('/expert/history?lang=pt-BR', alice)).body).toContain('Aguardando');
  });

  it('never carries the private comment, the safety signals, the user-side evaluation or the owner hash', async () => {
    const { alice, ids } = await world();
    for (const path of ['/expert/history', `/expert/history/${ids.a1}`, `/expert/history/${ids.a2}`, `/expert/history/${ids.a3}`, '/expert/history?q=cache', '/expert/history/not-a-uuid']) {
      const { body } = await read(path, alice);
      for (const marker of FORBIDDEN) expect(body, `${path} ${marker}`).not.toContain(marker);
    }
    // The database does hold the markers: the absence above is not an empty fixture.
    expect((await owner.query<{ n: string }>(`SELECT count(*) AS n FROM answer_feedback WHERE assessment::text LIKE '%${INTERNAL}%'`)).rows[0]!.n).not.toBe('0');
  });

  it('links the neighbours in the list order and shows the three areas in both languages', async () => {
    const { alice, ids } = await world();
    const middle = (await read(`/expert/history/${ids.a2}`, alice)).body;
    expect(middle).toContain(`<a href="/expert/history/${ids.a1}" rel="prev">`);
    expect(middle).toContain(`<a href="/expert/history/${ids.a3}" rel="next">`);
    const newest = (await read(`/expert/history/${ids.a1}`, alice)).body;
    expect(newest).not.toContain('rel="prev"');
    for (const [language, labels] of [['en', ['Profile', 'History', 'Settings']], ['pt-BR', ['Perfil', 'Histórico', 'Configurações']]] as const) {
      for (const path of ['/expert/history', `/expert/history/${ids.a1}`, `/expert/history/${randomUUID()}`]) {
        const { body } = await read(`${path}?lang=${language}`, alice);
        const nav = body.match(/<nav class="site-nav"[^>]*>(.*?)<\/nav>/)![1]!;
        expect([...nav.matchAll(/<a href="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map(match => [match[1], match[2]]))
          .toEqual([['/expert', labels[0]], ['/expert/history', labels[1]], ['/expert/settings', labels[2]]]);
        expect(body).toContain(`<html lang="${language}">`);
      }
    }
  });

  it('shows an account that has no specialist an empty history, not an error', async () => {
    const stranger = await person('stranger@example.org');
    const { status, body } = await read('/expert/history', stranger);
    expect(status).toBe(200);
    expect(body).toContain('Your consultations will appear here');
    expect(body).not.toContain('hist-tools');
    expect((await read(`/expert/history/${randomUUID()}`, stranger)).status).toBe(404);
  });
});

describe('M26.5 the list: counts on the chips, the summary and the filters', () => {
  /** Two sessions with everything met, three with points of attention, one awaited and one without feedback. */
  async function crowd(who: Person) {
    const at = (day: number) => new Date(Date.UTC(2026, 10, day, 12)).toISOString();
    for (const [index, title] of ['Alpha one', 'Alpha two'].entries()) await seed(who, { at: at(20 - index), summary: title });
    for (const [index, title] of ['Alpha three', 'Beta four', 'Beta five'].entries()) await seed(who, { at: at(15 - index), summary: title, criteria: ['met', 'partially_met', 'not_met', 'not_assessed'] });
    await seed(who, { at: at(10), summary: 'Beta six', unrated: 'pending' });
    await seed(who, { at: at(9), summary: 'Gamma seven', unrated: 'missing' });
  }
  type Chip = { href: string; label: string; count: number };
  const chips = (body: string): Record<string, Chip> => Object.fromEntries([...body.matchAll(/<a class="hist-filter" href="([^"]+)"[^>]*>([^<]*)<small>([^<]*)<\/small>/g)]
    .map(match => { const href = match[1]!.replace(/&amp;/g, '&'); return [new URL(href, 'http://x').searchParams.get('status') ?? 'all', { href, label: match[2]!, count: Number(match[3]) }]; }));
  const rowsOf = (body: string) => (body.match(/class="hist-row"/g) ?? []).length;

  it.each([['en', ['All', 'All met', 'With attention points', 'No feedback']], ['pt-BR', ['Todas', 'Tudo atendido', 'Com pontos de atenção', 'Sem feedback']]] as const)('counts each chip, and the count equals the rows that filter shows (%s)', async (language, labels) => {
    const alice = await person('alice@example.org');
    await crowd(alice);
    for (const query of ['', '&q=beta', '&period=30', '&q=alpha&sort=old']) {
      const { body } = await read(`/expert/history?lang=${language}${query}`, alice);
      const found = chips(body);
      expect(Object.values(found).map(chip => chip.label), query).toEqual(labels);
      for (const status of ['all', 'ok', 'attention', 'nofb'] as const) {
        const chip = found[status]!;
        const answer = await read(`${chip.href}${chip.href.includes('?') ? '&' : '?'}lang=${language}`, alice);
        expect(rowsOf(answer.body), `${query} ${status}`).toBe(chip.count);
        expect(chips(answer.body)[status]!.count, `${query} ${status}`).toBe(chip.count);
        expect(answer.body, `${query} ${status}`).toContain(`<a class="hist-filter" href="${chip.href.replace(/&/g, '&amp;')}" aria-current="true">`);
      }
    }
    expect(chips((await read('/expert/history', alice)).body)).toMatchObject({ all: { count: 7 }, ok: { count: 2 }, attention: { count: 3 }, nofb: { count: 2 } });
    expect(chips((await read('/expert/history?q=beta', alice)).body)).toMatchObject({ all: { count: 3 }, ok: { count: 0 }, attention: { count: 2 }, nofb: { count: 1 } });
  });

  it('shows the summary of the list, follows the filters and leaves out the criteria nobody assessed', async () => {
    const alice = await person('alice@example.org');
    await crowd(alice);
    // two sessions all met (8 of 8) and three with one met in three assessed (3 of 9)
    const all = (await read('/expert/history', alice)).body;
    expect(all).toContain('<strong>11 of 17</strong><span>criteria met</span>');
    expect(all).toContain('Considers all your sessions.');
    expect(all).toContain('aria-label="Clarity: 2 met, 0 partially met, 3 not met"');
    expect(all).not.toMatch(/Based on|based on/);
    expect(all).not.toContain('Met by month');
    const attention = (await read('/expert/history?status=attention', alice)).body;
    expect(attention).toContain('<strong>3 of 9</strong>');
    expect(attention).toContain('Considers only the sessions in the list, with the filters applied.');
    const portuguese = (await read('/expert/history?lang=pt-BR&status=ok', alice)).body;
    expect(portuguese).toContain('<strong>8 de 8</strong><span>critérios atendidos</span>');
    expect(portuguese).toContain('Considera só as sessões da lista, com os filtros aplicados.');
    expect((await read('/expert/history?status=nofb', alice)).body).toContain('No answer in the list has an agent evaluation.');
  });

  it('shows the months of the summary when the sessions span two or more', async () => {
    const alice = await person('alice@example.org');
    await seed(alice, { at: '2026-10-10T12:00:00Z', summary: 'October one' });
    await seed(alice, { at: '2026-11-10T12:00:00Z', summary: 'November one', criteria: ['met', 'partially_met', 'met', 'met'] });
    const { body } = await read('/expert/history', alice);
    expect(body).toContain('Met by month');
    expect(body).toContain('<span class="hist-val">100%</span>');
    expect(body).toContain('<span class="hist-val">75%</span>');
    expect(body).toContain('<h2 class="hist-month">November 2026</h2>');
  });

  it('groups the page by month in Brazilian time and writes no inline style or script', async () => {
    const alice = await person('alice@example.org');
    // 01:30 UTC on 1 December is 22:30 on 30 November in São Paulo
    await seed(alice, { at: '2026-12-01T01:30:00Z', summary: 'Late night session' });
    const { body } = await read('/expert/history', alice);
    expect(body).toContain('<h2 class="hist-month">November 2026</h2>');
    expect(body).toContain('<time datetime="2026-12-01T01:30:00.000Z">Nov 30</time>');
    expect(body).not.toMatch(/\sstyle=|\son[a-z]+=|<script>/);
  });
});
