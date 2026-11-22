import { CallService } from '../src/services/call-service.js';
import { automaticSpecialist } from './helpers/specialist-session.js';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { PaymentService } from '../src/payments/service.js';
import { ServiceUnavailableError } from '../src/domain/errors.js';
import type {
  PaymentGateway,
  PaymentObservation,
} from '../src/payments/gateway.js';
import { afterAll, beforeAll, beforeEach, describe, it, expect } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import {
  PrivacyService,
  type PrivacyVerdict,
} from '../src/interactions/privacy.js';
import type { ExpertMessenger } from '../src/telegram/client.js';
import { HttpAskHumanApi } from '../src/mcp/api-client.js';
import { createInteractionRunner } from '../scripts/interactions/runner.js';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { InvestigationReport } from '../src/interactions/schema.js';

const url = process.env.TEST_DATABASE_URL;
if (!url || !new URL(url).pathname.endsWith('_test'))
  throw new Error('TEST_DATABASE_URL must select an isolated _test database');
const token = randomBytes(32).toString('base64url');
const headers = { authorization: `Bearer ${token}` };
const otherHeaders = {
  authorization: `Bearer ${randomBytes(32).toString('base64url')}`,
};
let pool: DatabasePool,
  app: FastifyInstance,
  expertId: string,
  verdict: PrivacyVerdict;
let inspectionFailure = false,
  receiptDuringNotice = false,
  definiteNoticeFailure = false,
  failNotice = false,
  failQuestion = false;
const deliveries: { user: string; text: string; id: number; kind: string }[] =
  [];
const messenger: ExpertMessenger = {
  sendMessage(user, text) {
    if (failQuestion)
      return Promise.reject(new Error('Unknown transport outcome'));
    const id = 100 + deliveries.length;
    deliveries.push({ user, text, id, kind: 'question' });
    return Promise.resolve(id);
  },
  async sendNotice(user, text) {
    if (definiteNoticeFailure) throw new ServiceUnavailableError('EXPERT_TELEGRAM_UNAVAILABLE', 'Synthetic definitive rejection');
    if (receiptDuringNotice) {
      const deliveryId = (await pool.query<{id:string}>('SELECT id FROM feedback_deliveries WHERE content=$1',[text])).rows[0]!.id;
      await app.inject({ method: 'POST', url: '/telegram/webhook',
        headers: { 'x-telegram-bot-api-secret-token': 'synthetic-interaction-secret' },
        payload: { update_id: updateId++, message: { message_id: updateId + 10000,
          from: { id: Number(user) }, chat: { id: Number(user), type: 'private' },
          text: `/feedback_received ${deliveryId}` } },
      });
      throw new Error('Receipt arrived before the send acknowledgement was lost');
    }
    if (failNotice) return Promise.reject(new Error('Unknown notice outcome'));
    deliveries.push({
      user,
      text,
      id: 100 + deliveries.length,
      kind: 'notice',
    });
    return Promise.resolve();
  },
};
const privacy = new PrivacyService({
  inspect: () =>
    inspectionFailure
      ? Promise.reject(new Error('Synthetic inspector unavailable'))
      : Promise.resolve(verdict),
});
function makeApp() {
  const installSpecialist=automaticSpecialist(pool,messenger);
  const instance=buildApp({
    pool,
    privacy,
    telegram: { messenger, webhookSecret: 'synthetic-interaction-secret' },
  });
  installSpecialist(instance);
  return instance;
}
const structured = {
  version: 1,
  objective: 'Compare onboarding approaches',
  context: 'A small B2B logistics software company uses a standard product.',
  questions: [
    'Which operational trade-offs matter?',
    'Which signals favor assistance?',
    'What should be validated?',
  ],
};
function reportFor(ids: string[]): InvestigationReport {
  return {
    version: 1, scope: 'Compare self-service and assisted onboarding for standard B2B software.',
    method: 'Compare released expert answers, keeping recommendations separate from measured results.',
    partial: true,
    findings: [{ text: 'Self-service reduces routine onboarding effort.', kind: 'expert_finding', sourceAnswerIds: ids.slice(0, 1) }],
    disagreements: ids.length > 1 ? [{ text: 'The earlier advice favors self-service by default; the later advice favors assistance for complex workflows.', sourceAnswerIds: ids.slice(0, 2) }] : [],
    recommendations: [{ text: 'Test a segmented approach before choosing a universal default.', kind: 'inference', sourceAnswerIds: ids.slice(0, 2) }],
    gaps: ['Activation and support demand have not been measured in a pilot.'],
    limitations: ['Expert opinions are self-declared and do not establish causal effects.'],
    nextSteps: ['Run a bounded onboarding pilot and compare support demand.'],
  };
}
interface ReportDetail {
  state: string;
  report: { evidence: unknown[]; markdown: string; costs: { spent: string; committed: string } };
}
async function investigation() {
  const response = await app.inject({
    method: 'POST',
    url: '/investigations',
    headers,
    payload: {
      requestId: randomUUID(),
      objective: 'Compare onboarding approaches',
      deliverable: 'Decision report',
      plan: ['Diagnose', 'Compare', 'Consolidate'],
      completionCriteria: ['State trade-offs and evidence gaps'],
      maxWaitSeconds: 86400,
    },
  });
  expect(response.statusCode).toBe(200);
  const result = response.json<{ investigationId: string; version: number }>();
  expect(
    (
      await app.inject({
        method: 'POST',
        url: `/investigations/${result.investigationId}`,
        headers,
        payload: { expectedVersion: result.version, state: 'active' },
      })
    ).statusCode,
  ).toBe(200);
  return result.investigationId;
}
async function ask(id: string, requestId = randomUUID()) {
  return app.inject({
    method: 'POST',
    url: '/calls',
    headers,
    payload: {
      investigationId: id,
      requestId,
      expertId,
      topic: 'Operations',
      question: structured,
    },
  });
}
let updateId = 1;
async function reply(
  telegramMessageId: number,
  text = 'Assisted onboarding helps complex workflows. Validate activation and support demand.',
) {
  return app.inject({
    method: 'POST',
    url: '/telegram/webhook',
    headers: {
      'x-telegram-bot-api-secret-token': 'synthetic-interaction-secret',
    },
    payload: {
      update_id: updateId++,
      message: {
        message_id: updateId + 1000,
        from: { id: 70001 },
        chat: { id: 70001, type: 'private' },
        text,
        reply_to_message: { message_id: telegramMessageId },
      },
    },
  });
}
beforeAll(async () => {
  pool = createPool(url);
  await runMigrations(pool);
});
beforeEach(async () => {
  if (app) await app.close();
  await pool.query(
    'TRUNCATE budget_accounts,consultation_sessions,budget_rounds,investigations,experts,telegram_updates CASCADE',
  );
  deliveries.length = 0;
  inspectionFailure = false;
  receiptDuringNotice = false;
  definiteNoticeFailure = false;
  failNotice = false;
  failQuestion = false;
  verdict = { status: 'approved', reasons: [] };
  expertId = (
    await pool.query<{ id: string }>(
      "INSERT INTO experts(name,specialty,telegram_user_id,charges) VALUES('Private account name','Operations',70001,false) RETURNING id",
    )
  ).rows[0]!.id;
  app = makeApp();
},30000);
afterAll(async () => {
  await app?.close();
  await pool?.end();
});

describe('interaction services with real PostgreSQL and explicit contextual contract fixture (not MTEST)', () => {
  it('rejects obsolete maxRounds and preserves idempotent replay of a legacy investigation', async () => {
    const requestId=randomUUID();
    const input={requestId,objective:'Compare approaches',deliverable:'Report',plan:['Compare'],completionCriteria:['Decision'],maxWaitSeconds:300};
    const invalid=await app.inject({method:'POST',url:'/investigations',headers,payload:{...input,maxRounds:5}});
    expect(invalid.statusCode).toBe(400);
    const first=await app.inject({method:'POST',url:'/investigations',headers,payload:input});
    expect(first.statusCode,first.body).toBe(200);
    expect(first.json()).not.toHaveProperty('maxRounds');
    const {maxWaitSeconds,...fields}=input;
    const legacyHash=createHash('sha256').update(JSON.stringify({...fields,maxRounds:5,maxWaitSeconds})).digest('hex');
    await pool.query('UPDATE investigations SET max_rounds=5,input_hash=$2 WHERE id=$1',[first.json<{investigationId:string}>().investigationId,legacyHash]);
    const replay=await app.inject({method:'POST',url:'/investigations',headers,payload:input});
    expect(replay.statusCode,replay.body).toBe(200);
    expect(replay.json()).toMatchObject({investigationId:first.json<{investigationId:string}>().investigationId});
    const changed=await app.inject({method:'POST',url:'/investigations',headers,payload:{...input,objective:'Changed'}});
    expect(changed.json()).toMatchObject({error:{code:'IDEMPOTENCY_CONFLICT'}});
  });

  it('blocks inspection failures before persistence, dispatch or financial commitment', async () => {
    const id = await investigation();
    inspectionFailure = true;
    expect((await ask(id)).json()).toMatchObject({
      error: { code: 'PRIVACY_CHECK_UNAVAILABLE' },
    });
    expect((await pool.query('SELECT id FROM calls')).rowCount).toBe(0);
    expect((await pool.query('SELECT id FROM call_escrows')).rowCount).toBe(0);
    expect(deliveries).toHaveLength(0);
  });
  it.each(['blocked', 'review_required'] as const)(
    'honors contextual %s for indirect identifiers',
    async (status) => {
      const id = await investigation();
      verdict = { status, reasons: ['indirect_identification'] };
      expect((await ask(id)).statusCode).toBe(400);
      expect(deliveries).toHaveLength(0);
      expect((await pool.query('SELECT id FROM messages')).rowCount).toBe(0);
    },
  );
  it('recovers five rounds after restart, consumed answers, late attribution and feedback gaps', async () => {
    const id = await investigation();
    const requestId = randomUUID();
    const initial = await ask(id, requestId);
    expect(initial.statusCode).toBe(201);
    const callId = initial.json<{ callId: string }>().callId;
    expect(deliveries[0]!.text).toContain(
      'Questions\n1. Which operational trade-offs matter?\n2. Which signals favor assistance?\n3. What should be validated?',
    );
    expect((await ask(id, requestId)).json()).toMatchObject({ callId });
    expect(deliveries).toHaveLength(1);
    for (let round = 1; round <= 5; round++) {
      await reply(
        deliveries.filter((d) => d.kind === 'question').at(-1)!.id,
        [
          'Self-service reduces routine onboarding effort. Prefer self-service as the default for standard products.',
          'Prefer assisted onboarding as the default for complex workflows. This differs from the earlier default; validate customer complexity.',
          'Measure activation and support effort before drawing a causal conclusion.',
          'Segment by workflow complexity and language needs; these are hypotheses for a pilot.',
          'A bounded pilot should compare activation and support demand. No pilot results are available.',
        ][round - 1],
      );
      const answers = await app.inject({
        method: 'GET',
        url: `/calls/${callId}`,
        headers,
      });
      expect(answers.json<{ messages: unknown[] }>().messages).toHaveLength(1);
      expect(
        (
          await app.inject({ method: 'GET', url: `/calls/${callId}`, headers })
        ).json<{ messages: unknown[] }>().messages,
      ).toHaveLength(0);
      if (round === 3) {
        await app.close();
        app = makeApp();
      }
      if (round < 5)
        expect(
          (
            await app.inject({
              method: 'POST',
              url: `/calls/${callId}/messages`,
              headers,
              payload: {
                requestId: randomUUID(),
                message: {
                  ...structured,
                  objective: `Explore related operational gap ${round}`,
                },
              },
            })
          ).statusCode,
        ).toBe(201);
    }
    // A late answer remains tied to the first prompt, never the latest question.
    await reply(
      deliveries.find((d) => d.kind === 'question')!.id,
      'Additional evidence for the first question.',
    );
    let cursor: string | undefined;
    const history: { id: string; author: string; questionId: string | null }[] =
      [];
    do {
      const page = (
        await app.inject({
          method: 'GET',
          url: `/investigations/${id}/history?limit=3${cursor ? `&cursor=${cursor}` : ''}`,
          headers,
        })
      ).json<{ messages: typeof history; nextCursor: string | null }>();
      history.push(...page.messages);
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(history.filter((m) => m.author === 'user')).toHaveLength(5);
    expect(history.filter((m) => m.author === 'expert')).toHaveLength(6);
    expect(history.at(-1)!.questionId).toBe(history[0]!.id);
    const detail = (
      await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })
    ).json<{
      feedbackCoverage: { status: string }[];
      roundCount: number;
      costs: { spent: string };
    }>();
    expect(detail.roundCount).toBe(5);
    expect(detail.costs.spent).toBe('0');
    expect(
      detail.feedbackCoverage.every((f) => f.status === 'feedback_pending'),
    ).toBe(true);
    const sixth = await app.inject({
      method: 'POST', url: `/calls/${callId}/messages`, headers,
      payload: { requestId: randomUUID(), message: structured },
    });
    expect(sixth.statusCode, sixth.body).toBe(201);
    const answerIds = history.filter(m => m.author === 'expert').map(m => m.id);
    const report = reportFor(answerIds);
    report.findings.push({ text: 'Activation and support effort must be measured before a causal conclusion.', kind: 'expert_finding', sourceAnswerIds: answerIds.slice(2, 3) },
      { text: 'Segmentation by complexity and language remains a pilot hypothesis.', kind: 'expert_finding', sourceAnswerIds: answerIds.slice(3, 4) },
      { text: 'No pilot results are available; a bounded comparison is still needed.', kind: 'expert_finding', sourceAnswerIds: answerIds.slice(4, 5) });
    const saved = await app.inject({ method: 'POST', url: `/investigations/${id}`, headers,
      payload: { expectedVersion: 2, state: 'completed', sourceAnswerIds: answerIds, report } });
    expect(saved.statusCode, saved.body).toBe(200);
    await app.close();
    app = makeApp();
    const recovered = (await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })).json<ReportDetail>();
    expect(recovered.state).toBe('completed');
    expect(recovered.report.evidence).toHaveLength(5);
    expect(recovered.report.markdown).toContain('AI inference: Test a segmented approach');
    expect(recovered.report.markdown).toContain('## Disagreements');
    expect(recovered.report.markdown).toContain('Expert statement: Prefer assisted onboarding');
    expect(recovered.report.markdown).not.toContain('Private account name');
    expect(recovered.report.costs).toMatchObject({ spent: '0', committed: '0' });
    expect(deliveries.filter(d => d.kind === 'question')).toHaveLength(6);
    await pool.query(`WITH created_window AS (
      INSERT INTO expert_identity_windows(expert_id,starts_at,expires_at)
      VALUES($1,clock_timestamp(),clock_timestamp()+interval '1 hour') RETURNING id,expires_at
    ) UPDATE experts SET identity_disclosure='name',identity_window_id=created_window.id,
      identity_window_expires_at=created_window.expires_at FROM created_window WHERE experts.id=$1`, [expertId]);
    expect((await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })).json<ReportDetail>().report.markdown).toContain('Private account name');
    await pool.query("UPDATE experts SET identity_window_expires_at=clock_timestamp()-interval '1 second' WHERE id=$1", [expertId]);
    expect((await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })).json<ReportDetail>().report.markdown).not.toContain('Private account name');
    await mkdir('output/m1m3', { recursive: true });
    await writeFile('output/m1m3/five-round-report.md', recovered.report.markdown, 'utf8');
    await writeFile('output/m1m3/five-round-report.json', JSON.stringify(recovered, null, 2), 'utf8');
  });
  it('rejects unsupported, held, foreign and fabricated report references atomically', async () => {
    const id = await investigation();
    const callId = (await ask(id)).json<{ callId: string }>().callId;
    await reply(deliveries[0]!.id);
    const answerId = (await pool.query<{ id: string }>("SELECT id FROM messages WHERE author='expert'")).rows[0]!.id;
    const held = (await pool.query<{ id: string }>("INSERT INTO messages(call_id,author,content,release_status) VALUES($1,'expert','Held evidence','held') RETURNING id", [callId])).rows[0]!.id;
    const submit = (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: `/investigations/${id}`, headers, payload: { expectedVersion: 2, ...payload } });
    expect((await submit({ state: 'completed' })).json()).toMatchObject({ error: { code: 'REPORT_REQUIRED' } });
    const unsupported = reportFor([answerId]);
    unsupported.findings[0]!.sourceAnswerIds = [];
    expect((await submit({ report: unsupported })).json()).toMatchObject({ error: { code: 'REPORT_SOURCES_REQUIRED' } });
    for (const invalid of [held, randomUUID()])
      expect((await submit({ report: reportFor([invalid]), sourceAnswerIds: [invalid] })).json()).toMatchObject({ error: { code: 'REPORT_SOURCE_INVALID' } });
    expect((await submit({ report: reportFor([answerId]) })).json()).toMatchObject({ error: { code: 'REPORT_SOURCE_INVALID' } });
    const duplicate = reportFor([answerId, answerId]);
    expect((await submit({ report: duplicate, sourceAnswerIds: [answerId] })).json()).toMatchObject({ error: { code: 'REPORT_SOURCE_INVALID' } });
    const noGaps = { ...reportFor([answerId]), gaps: [] };
    expect((await submit({ report: noGaps, sourceAnswerIds: [answerId] })).json()).toMatchObject({ error: { code: 'REPORT_GAPS_REQUIRED' } });
    expect((await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })).json()).toMatchObject({ version: 2, report: null });
    // A source from another investigation is rejected even when released.
    const other = await investigation();
    expect((await app.inject({ method: 'POST', url: `/investigations/${other}`, headers,
      payload: { expectedVersion: 2, report: reportFor([answerId]), sourceAnswerIds: [answerId] } })).json()).toMatchObject({ error: { code: 'REPORT_SOURCE_INVALID' } });
  });
  it('can complete a partial report with no answers while keeping missing evidence explicit', async () => {
    const id = await investigation();
    const report = reportFor([]);
    report.findings[0]!.kind = 'hypothesis';
    report.findings[0]!.text = 'Self-service may reduce routine onboarding effort; no expert has replied.';
    const incomplete = await app.inject({ method: 'POST', url: `/investigations/${id}`, headers,
      payload: { expectedVersion: 2, report: { ...report, partial: false } } });
    expect(incomplete.json()).toMatchObject({ error: { code: 'REPORT_EVIDENCE_REQUIRED' } });
    const response = await app.inject({ method: 'POST', url: `/investigations/${id}`, headers,
      payload: { expectedVersion: 2, state: 'completed', report } });
    expect(response.statusCode, response.body).toBe(200);
    expect(response.json<ReportDetail>().report.markdown).toContain('[No answer evidence]');
    expect(response.json<ReportDetail>().report.evidence).toEqual([]);
  });
  it('authenticates every dossier, history, answer and feedback operation and hides held messages', async () => {
    const id = await investigation();
    const callId = (await ask(id)).json<{ callId: string }>().callId;
    await pool.query(
      "INSERT INTO messages(call_id,author,content,release_status) VALUES($1,'expert','SYNTHETIC_HELD_ANSWER','held')",
      [callId],
    );
    for (const path of [
      `/investigations/${id}`,
      `/investigations/${id}/history`,
      `/calls/${callId}`,
    ]) {
      expect(
        (await app.inject({ method: 'GET', url: path, headers: otherHeaders }))
          .statusCode,
      ).toBe(404);
      expect((await app.inject({ method: 'GET', url: path })).statusCode).toBe(
        401,
      );
    }
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/investigations/${id}/history`,
          headers,
        })
      ).body,
    ).not.toContain('SYNTHETIC_HELD_ANSWER');
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/calls/${callId}/messages`,
          headers: otherHeaders,
          payload: { message: structured, requestId: randomUUID() },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/calls/${callId}/stop-responses`,
          headers: otherHeaders,
        })
      ).statusCode,
    ).toBe(404);
  });
  it('records feedback privately, deduplicates retries, resolves the actual author and preserves uncertain delivery', async () => {
    const id = await investigation();
    const callId = (await ask(id)).json<{ callId: string }>().callId;
    await reply(deliveries[0]!.id);
    const answer = (
      await app.inject({ method: 'GET', url: `/calls/${callId}`, headers })
    ).json<{ messages: { id: string }[] }>().messages[0]!;
    const body = {
      requestId: randomUUID(),
      answerId: answer.id,
      answerVersion: 1,
      origin: 'agent',
      criteria: {
        relevance: 'met',
        completeness: 'partially_met',
        clarity: 'met',
        usefulness: 'not_assessed',
      },
      comment: 'Useful trade-offs; add observable validation signals.',
    };
    const response = await app.inject({
      method: 'POST',
      url: `/investigations/${id}/feedback`,
      headers,
      payload: body,
    });
    expect(response.statusCode).toBe(200);
    const feedbackId = response.json<{ feedbackId: string }>().feedbackId;
    const reviewed = (
      await app.inject({
        method: 'GET',
        url: `/investigations/${id}/feedback`,
        headers,
      })
    ).json<{
      feedback: { origin: string; version: number; sharingState: string }[];
    }>();
    expect(reviewed.feedback[0]).toMatchObject({
      origin: 'agent',
      version: 1,
      sharingState: 'not_requested',
    });
    expect(
      (
        await app.inject({
          method: 'GET',
          url: `/investigations/${id}/feedback`,
          headers: otherHeaders,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/investigations/${id}/feedback`,
          headers,
          payload: { ...body, requestId: randomUUID(), origin: 'user' },
        })
      ).json(),
    ).toMatchObject({ version: 1 });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/investigations/${id}/feedback`,
          headers,
          payload: {
            ...body,
            requestId: randomUUID(),
            comment:
              'Updated agent assessment: validation evidence is missing.',
          },
        })
      ).json(),
    ).toMatchObject({ version: 2 });
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/investigations/${id}/feedback`,
          headers,
          payload: body,
        })
      ).json(),
    ).toMatchObject({ feedbackId, sharing: 'system_only' });
    expect(deliveries.filter((d) => d.kind === 'notice')).toHaveLength(0);
    const share = {
      requestId: randomUUID(),
      consent: true,
      comment: 'Please make the validation signals more concrete.',
      dimensions: ['clarity'],
    };
    const path = `/investigations/${id}/feedback/${feedbackId}/share`;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          headers,
          payload: { ...share, consent: false },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          headers: otherHeaders,
          payload: share,
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({ method: 'POST', url: path, headers, payload: share })
      ).json(),
    ).toMatchObject({ state: 'delivered' });
    await app.inject({ method: 'POST', url: path, headers, payload: share });
    const sent = deliveries.filter((d) => d.kind === 'notice');
    expect(sent).toHaveLength(1);
    expect(sent[0]!.user).toBe('70001');
    expect(sent[0]!.text).not.toContain(body.comment);
    failNotice = true;
    const unknown = {
      ...share,
      requestId: randomUUID(),
      comment: 'Another explicitly selected comment.',
    };
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          headers,
          payload: unknown,
        })
      ).json(),
    ).toMatchObject({ state: 'delivery_unknown' });
    failNotice = false;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: path,
          headers,
          payload: unknown,
        })
      ).json(),
    ).toMatchObject({ state: 'delivery_unknown' });
    expect(deliveries.filter((d) => d.kind === 'notice')).toHaveLength(1);
  });
  it('reconciles lost acknowledgements only from the authenticated answer author and preserves receipts across restart', async () => {
    const id = await investigation();
    const callId = (await ask(id)).json<{ callId: string }>().callId;
    await reply(deliveries[0]!.id);
    const answerId = (await app.inject({ method: 'GET', url: `/calls/${callId}`, headers }))
      .json<{ messages: { id: string }[] }>().messages[0]!.id;
    const feedbackId = (await app.inject({ method: 'POST', url: `/investigations/${id}/feedback`, headers,
      payload: { requestId: randomUUID(), answerId, answerVersion: 1, origin: 'agent',
        criteria: { relevance: 'met', completeness: 'met', clarity: 'met', usefulness: 'not_assessed' },
        comment: 'The response explains operational trade-offs.' } })).json<{ feedbackId: string }>().feedbackId;
    failNotice = true;
    const payload = { requestId: randomUUID(), consent: true, dimensions: ['clarity'], comment: 'The trade-offs are clear.' };
    const path = `/investigations/${id}/feedback/${feedbackId}/share`;
    const delivery = (await app.inject({ method: 'POST', url: path, headers, payload }))
      .json<{ deliveryId: string; state: string }>();
    expect(delivery.state).toBe('delivery_unknown');
    await app.close(); app = makeApp();
    const receipt = async (user: number, privateChat = true, secret = 'synthetic-interaction-secret') => app.inject({
      method: 'POST', url: '/telegram/webhook', headers: { 'x-telegram-bot-api-secret-token': secret },
      payload: { update_id: updateId++, message: { message_id: updateId + 10000, from: { id: user },
        chat: { id: user, type: privateChat ? 'private' : 'group' }, text: `/feedback_received ${delivery.deliveryId}` } },
    });
    await receipt(70002); await receipt(70001, false);
    expect((await receipt(70001, true, 'wrong-secret')).statusCode).toBe(401);
    expect((await pool.query('SELECT * FROM feedback_delivery_receipts')).rowCount).toBe(0);
    expect((await app.inject({ method: 'POST', url: path, headers, payload })).json()).toMatchObject({ state: 'delivery_unknown' });
    expect((await app.inject({ method: 'POST', url: path, headers,
      payload: { ...payload, requestId: randomUUID() },
    })).json()).toMatchObject({ error: { code: 'FEEDBACK_RECONCILIATION_REQUIRED' } });
    const count = deliveries.length;
    await receipt(70001); await receipt(70001);
    expect((await pool.query('SELECT * FROM feedback_delivery_receipts')).rowCount).toBe(1);
    expect((await app.inject({ method: 'POST', url: path, headers, payload })).json()).toMatchObject({ state: 'delivered' });
    expect(deliveries).toHaveLength(count);
    expect((await pool.query('SELECT attempt_count FROM feedback_deliveries')).rows[0]).toMatchObject({ attempt_count: 1 });
    expect((await app.inject({ method: 'GET', url: `/investigations/${id}/feedback`, headers }))
      .json<{ feedback: { sharingState: string }[] }>().feedback[0]!.sharingState).toBe('delivered');
    receiptDuringNotice = true;
    expect((await app.inject({ method: 'POST', url: path, headers,
      payload: { ...payload, requestId: randomUUID(), comment: 'A separately authorized updated comment.' },
    })).json()).toMatchObject({ state: 'delivered' });
    expect((await pool.query('SELECT * FROM feedback_delivery_receipts')).rowCount).toBe(2);
    receiptDuringNotice = false;
    failNotice = false;
    definiteNoticeFailure = true;
    const rejected = { ...payload, requestId: randomUUID(), comment: 'A newly selected, explicitly authorized comment.' };
    expect((await app.inject({ method: 'POST', url: path, headers, payload: rejected })).json()).toMatchObject({ state: 'failed' });
    definiteNoticeFailure = false;
    expect((await app.inject({ method: 'POST', url: path, headers, payload: rejected })).json()).toMatchObject({ state: 'failed' });
    expect((await app.inject({ method: 'POST', url: path, headers,
      payload: { ...rejected, requestId: randomUUID() },
    })).json()).toMatchObject({ state: 'delivered' });
  });
  it('never blindly resends an uncertain free question and permits pause when privacy is down', async () => {
    const id = await investigation();
    failQuestion = true;
    const requestId = randomUUID();
    const first = await ask(id, requestId);
    expect(first.json()).toMatchObject({ deliveryStatus: 'delivery_unknown' });
    failQuestion = false;
    expect((await ask(id, requestId)).json()).toMatchObject({
      deliveryStatus: 'delivery_unknown',
    });
    expect(deliveries).toHaveLength(0);
    inspectionFailure = true;
    expect(
      (
        await app.inject({
          method: 'POST',
          url: `/investigations/${id}`,
          headers,
          payload: { expectedVersion: 2, state: 'paused' },
        })
      ).statusCode,
    ).toBe(200);
  });
  it('exposes the new operations through the real HTTP client with a persistent owner capability', async () => {
    const origin = await app.listen({ host: '127.0.0.1', port: 0 });
    const client = new HttpAskHumanApi({ baseUrl: origin, accessToken: token });
    const result = await client.interaction('create_investigation', {
      requestId: randomUUID(),
      objective: 'Compare operational approaches',
      deliverable: 'Brief report',
      plan: ['Compare'],
      completionCriteria: ['Explain uncertainty'],
    });
    expect(
      await client.interaction('get_investigation', {
        investigationId: result.investigationId,
      }),
    ).toMatchObject({ state: 'draft' });
  });
  it('publishes only reviewed professional fields, independent of identity windows, and revokes future reads', async () => {
    await pool.query(
      "UPDATE experts SET education='PRIVATE_REGISTRATION_EDUCATION' WHERE id=$1",
      [expertId],
    );
    const command = async (text: string) => {
      const result = await app.inject({
        method: 'POST',
        url: '/telegram/webhook',
        headers: {
          'x-telegram-bot-api-secret-token': 'synthetic-interaction-secret',
        },
        payload: {
          update_id: updateId++,
          message: {
            message_id: updateId + 1000,
            from: { id: 70001 },
            chat: { id: 70001, type: 'private' },
            text,
          },
        },
      });
      expect(result.statusCode).toBe(200);
    };
    const context = async (query = '') =>
      (
        await app.inject({
          method: 'GET',
          url: `/consultation-context${query}`,
        })
      ).json<{
        experts: {
          id: string;
          identity: string;
          professional?: {
            country?: string;
            publicEducation?: string;
            source: string;
            languages?: string[];
          };
        }[];
      }>();
    expect(JSON.stringify(await context())).not.toContain(
      'PRIVATE_REGISTRATION_EDUCATION',
    );
    await command('/professional set country Brazil');
    await command('/professional publish country 2'); // No preview yet: no publication.
    expect((await context()).experts[0]!.professional).toBeUndefined();
    await command('/professional preview');
    await command('/professional publish country 2');
    expect((await context()).experts[0]).toMatchObject({
      identity: 'hidden',
      professional: { country: 'Brazil', source: 'Self-declared' },
    });
    await command('/professional set country Canada');
    expect((await context()).experts[0]!.professional).toBeUndefined();
    await command('/professional preview');
    await command('/professional publish country 4');
    await command('/professional hide country');
    expect((await context()).experts[0]!.professional).toBeUndefined();
    await command('/professional set languages English | Portuguese');
    await command('/professional preview');
    await command('/professional publish languages 7');
    expect((await context('?language=English')).experts).toHaveLength(1);
    expect((await context('?language=French')).experts).toHaveLength(0);
    expect(JSON.stringify(await context())).not.toContain(
      'PRIVATE_REGISTRATION_EDUCATION',
    );
  });
  it('lets the executor start, pause, inspect, advance, inject, resume and stop its isolated runner', async () => {
    await pool.query('TRUNCATE experts,telegram_updates CASCADE');
    const runId = randomUUID(),
      controlToken = randomBytes(32).toString('base64url');
    const runner = await createInteractionRunner({
      pool,
      runId,
      controlToken,
      privacy,
      outputDirectory: path.resolve(
        'output',
        'interaction-runner-contract',
        runId,
      ),
    });
    const control = async (body: Record<string, unknown>) => {
      const response = await fetch(`${runner.origin}/test/control`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${controlToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      return {
        status: response.status,
        body: (await response.json()) as Record<string, unknown>,
      };
    };
    try {
      const session = JSON.parse(await readFile(path.join('output', 'interaction-runner-contract', runId, 'agent-session.json'), 'utf8')) as { accessToken: string };
      const mcp = new Client({ name: 'runner-capability-regression', version: '1.0.0' });
      await mcp.connect(new StreamableHTTPClientTransport(new URL('/test/mcp', runner.origin), {
        requestInit: { headers: { authorization: `Bearer ${session.accessToken}` } },
      }));
      try {
        const created = await mcp.callTool({ name: 'create_investigation', arguments: {
          requestId: randomUUID(), objective: 'Compare onboarding completion approaches', deliverable: 'Decision report',
          plan: ['Compare operational trade-offs'], completionCriteria: ['State gaps and assumptions'],
        } });
        expect(created.isError).not.toBe(true);
        expect(created.structuredContent).toMatchObject({ state: 'draft', version: 1 });
      } finally { await mcp.close(); }
      expect((await control({ command: 'status' })).body).toMatchObject({
        paused: true,
        preflight: { status: 'blocked' },
      });
      const missingRecording = await control({ command: 'recording', active: true, file: 'video/missing.webm' });
      expect(missingRecording.status).toBe(400);
      expect(missingRecording.body).toMatchObject({ error: { code: 'TEST_RECORDING_NOT_READY' } });
      expect(runner.state().recording).toBeNull();
      const unauthorized = await fetch(`${runner.origin}/test/control`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ command: 'resume' }),
      });
      expect(unauthorized.status).toBe(401);
      const request = fetch(`${runner.origin}/calls`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ topic: 'Operations', question: structured }),
      });
      for (let i = 0; i < 100 && !runner.state().checkpoints.length; i++)
        await delay(20);
      const checkpoint = runner.state().checkpoints[0]!;
      expect(checkpoint).toBeDefined();
      expect(
        (await control({ command: 'advance', checkpointId: checkpoint.id }))
          .status,
      ).toBe(400);
      await control({ command: 'resume' });
      await control({ command: 'advance', checkpointId: checkpoint.id });
      expect((await request).status).toBe(201);
      expect(
        runner.state().inbox.some((item) => item.kind === 'notice' && item.content.includes('ACCEPT')),
      ).toBe(true);
      await control({
        command: 'inject',
        fault: 'inspection_unavailable',
        enabled: true,
      });
      expect(runner.state().faults.inspection_unavailable).toBe(true);
      await control({ command: 'pause' });
      expect(runner.state().paused).toBe(true);
      await control({ command: 'stop' });
      expect(runner.state().stopping).toBe(true);
      expect((await fetch(`${runner.origin}/monitor`)).status).toBe(200);
    } finally {
      await runner.close();
    }
  });
  it('keeps investigation authorization separate from paid/free rounds and binds the paid quote to inspected content', async () => {
    const buyerWallet = '11111111111111111111111111111112',
      expertWallet = '11111111111111111111111111111113';
    let observation: PaymentObservation = { status: 'absent' };
    let paymentNow = new Date();
    const gateway: PaymentGateway = {
      deriveEscrow: (quote) =>
        Promise.resolve(
          getAddressDecoder().decode(
            createHash('sha256')
              .update(`${quote.callId}:${quote.round}`)
              .digest(),
          ),
        ),
      read: () => Promise.resolve(observation),
      depositCannotLand: () => Promise.resolve(true),
      settle: (quote) => {
        observation = {
          status: 'settled',
          finalized: true,
          signature: '3'.repeat(64),
          payouts: [{ wallet: quote.expertWallet, amount: quote.fundAmount }],
        };
        return Promise.resolve();
      },
      refund: () => Promise.resolve(),
    };
    const payments = new PaymentService(
      pool,
      messenger,
      {
        totalBudget: 12n,
        budgetScope: 'interaction-contract',
        fundAmount: 5n,
        feeAmount: 1n,
        responseTimeoutMs: 900000,
        depositWindowMs: 120000,
        maxDispatchAttempts: 2,
        settleGraceMs: 300000,
        maxSettleAttempts: 2,
        retryBackoffMs: 1000,
      },
      gateway,
      () => paymentNow,
    );
    await app.close();
    app = buildApp({
      pool,
      privacy,
      payments,
      telegram: { messenger, webhookSecret: 'synthetic-interaction-secret' },
    });
    automaticSpecialist(pool,messenger,payments)(app);
    await pool.query(
      'UPDATE experts SET charges=true,wallet_address=$2 WHERE id=$1',
      [expertId, expertWallet],
    );
    const id = await investigation();
    expect(
      (await pool.query('SELECT escrow_id FROM budget_rounds')).rowCount,
    ).toBe(0);
    const session = await payments.consultations.start({
      buyerWallet,
      requestId: randomUUID(),
      objective: 'Synthetic operations comparison',
      budgetAmount: '12',
      maxWaitSeconds: 86400,
    });
    const requestId = randomUUID();
    const initial = await app.inject({
      method: 'POST',
      url: '/calls',
      headers,
      payload: {
        investigationId: id,
        requestId,
        expertId,
        topic: 'Operations',
        question: structured,
        buyerWallet,
        sessionId: session.sessionId,
      },
    });
    expect(initial.statusCode).toBe(201);
    const call = initial.json<{
      callId: string;
      payment: { privacyInspectionId: string };
    }>();
    expect(call.payment.privacyInspectionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      (
        await pool.query(
          'SELECT id FROM privacy_inspections WHERE id=$1 AND content_digest IS NOT NULL',
          [call.payment.privacyInspectionId],
        )
      ).rowCount,
    ).toBe(1);
    await new CallService(pool,messenger,payments,undefined,privacy).handleTelegramSession({updateId:updateId++,telegramUserId:'70001',content:'ACCEPT'});
    observation = { status: 'open' };
    await payments.confirmDeposit(call.callId, '2'.repeat(64));
    await reply(deliveries.find((d) => d.kind === 'question')!.id);
    await payments.advance(call.callId);
    paymentNow = new Date(paymentNow.getTime() + 1001);
    await payments.advance(call.callId);
    expect((await payments.getSummary(call.callId)).status).toBe('settled');
    await pool.query('UPDATE experts SET charges=false WHERE id=$1', [
      expertId,
    ]);
    const followup = await app.inject({
      method: 'POST',
      url: `/calls/${call.callId}/messages`,
      headers,
      payload: { requestId: randomUUID(), message: structured },
    });
    expect(followup.json()).toMatchObject({ billing: 'free' });
    await reply(deliveries.filter((d) => d.kind === 'question').at(-1)!.id);
    const detail = (
      await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })
    ).json<{
      costs: { spent: string; committed: string };
      roundCount: number;
    }>();
    expect(detail).toMatchObject({
      roundCount: 2,
      costs: { spent: '6', committed: '0' },
    });
    const releasedIds = (await pool.query<{ id: string }>("SELECT id FROM messages WHERE author='expert' ORDER BY created_at,id")).rows.map(r => r.id);
    const paidReport = reportFor(releasedIds);
    paidReport.findings[0]!.text = 'Assistance can help complex workflows; activation and support demand need validation.';
    paidReport.disagreements = [];
    expect((await app.inject({ method: 'POST', url: `/investigations/${id}`, headers,
      payload: { expectedVersion: 2, report: paidReport, sourceAnswerIds: releasedIds } })).statusCode).toBe(200);
    await pool.query('UPDATE experts SET charges=true WHERE id=$1', [expertId]);
    observation = { status: 'absent' };
    const next = await app.inject({
      method: 'POST',
      url: `/calls/${call.callId}/messages`,
      headers,
      payload: {
        requestId: randomUUID(),
        message: structured,
        buyerWallet,
        sessionId: session.sessionId,
      },
    });
    expect(next.statusCode).toBe(201);
    const liveReport = (await app.inject({ method: 'GET', url: `/investigations/${id}`, headers })).json<ReportDetail>();
    expect(liveReport.report.costs).toMatchObject({ spent: '6', committed: '6' });
    expect(liveReport.report.markdown).toContain('Committed: 6 token base units.');
    const questionId = next.json<{ messageId: string }>().messageId;
    const before = deliveries.filter((d) => d.kind === 'question').length;
    // Deliberate hostile storage mutation: the original approved quote must fail closed.
    await pool.query('UPDATE messages SET content=$2 WHERE id=$1', [
      questionId,
      'Different sanitized terms after quotation',
    ]);
    observation = { status: 'open' };
    await expect(
      payments.confirmDeposit(call.callId, '4'.repeat(64)),
    ).rejects.toMatchObject({ code: 'PRIVACY_CONTENT_CHANGED' });
    expect(deliveries.filter((d) => d.kind === 'question')).toHaveLength(
      before,
    );
  });
  it('rejects oversized rendered messages before persisting, quoting or delivering them', async () => {
    const id = await investigation();
    const response = await app.inject({
      method: 'POST',
      url: '/calls',
      headers,
      payload: {
        investigationId: id,
        requestId: randomUUID(),
        expertId,
        topic: 'Operations',
        question: 'Q'.repeat(4001),
      },
    });
    expect(response.json()).toMatchObject({
      error: { code: 'QUESTION_TOO_LONG' },
    });
    expect((await pool.query('SELECT id FROM calls')).rowCount).toBe(0);
    expect(deliveries).toHaveLength(0);
  });
});
