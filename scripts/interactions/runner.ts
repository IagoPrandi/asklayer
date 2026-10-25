import { access, appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { z } from 'zod';
import { buildApp } from '../../src/app.js';
import type { DatabasePool } from '../../src/db/pool.js';
import {
  AppError,
  InputError,
  ServiceUnavailableError,
} from '../../src/domain/errors.js';
import type { PrivacyService } from '../../src/interactions/privacy.js';
import { PrivacyService as PrivacyGate } from '../../src/interactions/privacy.js';
import { parseInput } from '../../src/interactions/service.js';
import { monitorPage } from './monitor.js';
import { PaymentService } from '../../src/payments/service.js';
import { HttpAskHumanApi } from '../../src/mcp/api-client.js';
import { registerMcpHttpRoute } from '../../src/mcp/http.js';
import { createTestPayments } from './payments.js';

const commandSchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('status') }),
  z.object({ command: z.literal('pause') }),
  z.object({ command: z.literal('resume') }),
  z.object({ command: z.literal('stop') }),
  z.object({ command: z.literal('snapshot') }),
  z.object({ command: z.literal('scenario'), name: z.string().min(1).max(100) }),
  z.object({ command: z.literal('participant'), role: z.enum(['user','agent','operations','implementation']), text: z.string().min(1).max(24000) }),
  z.object({ command: z.literal('native_session'), role: z.enum(['user','agent','operations','implementation','reviewer']),
    sessionId: z.string().min(1).max(200), model: z.enum(['gpt-6-luna','gpt-6.1-sol','inherited-native']),
    effort: z.enum(['low','inherited']) }),
  z.object({ command: z.literal('recording'), file: z.string().min(1).max(200), active: z.boolean() }),
  z.object({ command: z.literal('charge'), expert: z.enum(['operations','implementation']), enabled: z.boolean() }),
  z.object({ command: z.literal('advance_clock'), seconds: z.number().int().min(1).max(604800) }),
  z.object({ command: z.literal('payments_tick'), callId: z.string().uuid() }),
  z.object({ command: z.literal('feedback_receipt'), expert: z.enum(['operations','implementation']), deliveryId: z.string().uuid() }),
  z.object({ command: z.literal('advance'), checkpointId: z.string().uuid() }),
  z.object({
    command: z.literal('inject'),
    fault: z.enum([
      'inspection_unavailable',
      'inspection_inconclusive',
      'transport_uncertain',
      'feedback_uncertain',
    ]),
    enabled: z.boolean(),
  }),
  z.object({command:z.literal('expert_message'),expert:z.enum(['operations','implementation']),text:z.string().min(1).max(4000)}),
  z.object({
    command: z.literal('expert_reply'),
    expert: z.enum(['operations', 'implementation']),
    replyToMessageId: z.number().int().positive(),
    text: z.string().min(1).max(4000),
  }),
]);
interface Event {
  sequence: number;
  at: string;
  runId: string;
  kind: string;
  data: Record<string, unknown>;
}
/** Fault injection decorates the real gate; it never synthesizes an approval. */
class RunnerPrivacy extends PrivacyGate {
  constructor(
    private readonly base: PrivacyService,
    private readonly unavailable: () => boolean,
    private readonly inconclusive: () => boolean,
  ) {
    super();
  }
  override get configured() {
    return this.base.configured;
  }
  override approve(text: string) {
    if (this.inconclusive()) return Promise.reject(new InputError('PRIVACY_REVIEW_REQUIRED', 'Injected inconclusive inspection; reformulate before a new inspection'));
    if (this.unavailable())
      return Promise.reject(
        new ServiceUnavailableError(
          'PRIVACY_CHECK_UNAVAILABLE',
          'Injected inspection unavailability',
        ),
      );
    return this.base.approve(text);
  }
  override approveEnvelope(envelope: string, sharedText: string) {
    if (this.inconclusive()) return Promise.reject(new InputError('PRIVACY_REVIEW_REQUIRED', 'Injected inconclusive inspection; reformulate before a new inspection'));
    if (this.unavailable())
      return Promise.reject(
        new ServiceUnavailableError(
          'PRIVACY_CHECK_UNAVAILABLE',
          'Injected inspection unavailability',
        ),
      );
    return this.base.approveEnvelope(envelope, sharedText);
  }
}
export async function createInteractionRunner(options: {
  pool: DatabasePool;
  runId: string;
  outputDirectory: string;
  controlToken: string;
  privacy: PrivacyService;
}) {
  await mkdir(options.outputDirectory, { recursive: true, mode: 0o700 });
  const events: Event[] = [];
  const startedAt = new Date().toISOString();
  const sessions: { role: string; sessionId: string; model: string; effort: string }[] = [];
  let recording: string | null = null, scenario = 'preflight', clockOffset = 0;
  let writes = Promise.resolve(),
    paused = true,
    stopping = false,
    enabled = false,
    sequence = 0,
    messageId = 100,
    updateId = 1;
  const faults = {
    inspection_unavailable: false,
    inspection_inconclusive: false,
    transport_uncertain: false,
    feedback_uncertain: false,
  };
  const pending = new Map<
    string,
    { stage: string; resolve: () => void; reject: (error: Error) => void }
  >();
  const inbox: {
    expert: string;
    messageId: number;
    content: string;
    kind: string;
  }[] = [];
  function event(kind: string, data: Record<string, unknown> = {}) {
    const row = {
      sequence: ++sequence,
      at: new Date().toISOString(),
      runId: options.runId,
      kind,
      data: { scenario, ...data },
    };
    events.push(row);
    writes = writes.then(() =>
      appendFile(
        path.join(options.outputDirectory, 'events.jsonl'),
        JSON.stringify(row) + '\n',
        { encoding: 'utf8', mode: 0o600 },
      ),
    );
  }
  const state = () => ({
    runId: options.runId,
    label: 'Functional test — synthetic participants and data',
    paused,
    stopping,
    checkpoints: [...pending].map(([id, p]) => ({ id, stage: p.stage })),
    faults: { ...faults },
    inbox,
    scenario,
    sessions,
    recording,
    preflight: {
      status: options.privacy.configured && recording && ['user','agent','operations','implementation'].every(role => sessions.some(s => s.role === role)) ? 'ready' : 'blocked',
      blockers: [
        ...(!options.privacy.configured
          ? ['Contextual privacy analyzer is not configured.']
          : []),
        ...(['user','agent','operations','implementation'].filter(role => !sessions.some(s => s.role === role)).map(role => `Native ${role} session is not registered by the executor.`)),
        ...(!recording ? ['Live monitor recording is not registered by the executor.'] : []),
      ],
      requestedModels: {
        user: 'gpt-luna',
        experts: 'gpt-luna',
        agent: 'gpt-6.1',
        agentEffort: 'low',
      },
      allowedNativeMapping: {
        'gpt-luna': 'gpt-6-luna',
        'gpt-6.1': 'gpt-6.1-sol',
      },
      documents: 'not_run',
      paidScenarios: 'available_synthetic_gateway',
    },
  });
  async function exportEvidence(status: string) {
    await writes;
    const manifest = {
      schemaVersion: 2, runId: options.runId, startedAt, updatedAt: new Date().toISOString(), status,
      source: { commit: process.env.INTERACTION_TEST_COMMIT ?? 'not_recorded', workingTree: 'see source-snapshot.json' },
      requestedModels: state().preflight.requestedModels, allowedNativeMapping: state().preflight.allowedNativeMapping,
      nativeSessions: sessions, modelSelection: 'executor-attested; see native spawn evidence',
      reasoningEffort: sessions.filter(s => s.role === 'agent').map(s => s.effort),
      tokenUsage: 'not_reported_by_environment', inferenceAPIs: false,
      externalAdapters: ['native-session transport inbox', 'synthetic payment gateway and buyer'],
      privacyAnalyzer: options.privacy.configured ? 'configured_native_loopback_boundary' : 'unavailable',
      video: recording ?? 'not_registered', retentionDays: 7, documents: 'not_run',
      scenarios: [...new Set(events.map(e => e.data.scenario))],
      limits: { checkpointSeconds: 120, simulatedBudgetBaseUnits: '6000000', tokenDecimals: 6 },
      evaluation: 'Requires independent observed-state checks and human review; registration does not establish a pass.',
      excludedSecrets: ['control-session.json', 'agent-session.json'],
    };
    await writeFile(path.join(options.outputDirectory, 'manifest.json'), JSON.stringify(manifest, null, 2), { encoding: 'utf8', mode: 0o600 });
    const transcript = events.filter(e => ['participant_message','expert_inbox','expert_notice','expert_reply_submitted','mcp_tool','control','scenario_started','checkpoint','checkpoint_expired','stopped','resources_closed'].includes(e.kind))
      .map(e => `## ${e.at} · #${e.sequence} · ${e.kind}\n\n${JSON.stringify(e.data, null, 2)}\n`).join('\n');
    await writeFile(path.join(options.outputDirectory, 'transcript.md'),
      '# Functional test — synthetic participants and data\n\nPrivate user fixture messages are explicitly labelled; expert_inbox/expert_notice are actual transport deliveries. MCP errors redact rejected candidates.\n\n' + transcript,
      { encoding: 'utf8', mode: 0o600 });
  }
  async function checkpoint(stage: string) {
    if (!enabled) return;
    if (stopping) throw new AppError('TEST_STOPPED', 'The synthetic run has stopped', 503);
    const id = randomUUID();
    event('checkpoint', { id, stage });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        event('checkpoint_expired', { id });
        reject(new AppError('TEST_CHECKPOINT_TIMEOUT', 'Checkpoint was not released within 120 seconds', 503));
      }, 120000);
      pending.set(id, { stage,
        resolve: () => { clearTimeout(timer); pending.delete(id); resolve(); },
        reject: error => { clearTimeout(timer); pending.delete(id); reject(error); },
      });
    });
  }
  const adapters = await createTestPayments(options.pool, checkpoint, event);
  const messenger = {
    sendMessage(user: string, content: string) {
      if (faults.transport_uncertain) {
        event('transport_uncertain');
        return Promise.reject(new Error('Injected uncertain transport'));
      }
      const id = messageId++;
      const expert = user === '70001' ? 'operations' : 'implementation';
      inbox.push({ expert, messageId: id, content, kind: 'question' });
      event('expert_inbox', { expert, messageId: id, content });
      return Promise.resolve(id);
    },
    sendNotice(user: string, content: string) {
      const expert = user === '70001' ? 'operations' : 'implementation';
      // Simulate an accepted send whose acknowledgement was lost, not a fabricated receipt.
      inbox.push({ expert, messageId: messageId++, content, kind: 'notice' });
      event('expert_notice', { expert, content });
      if (faults.feedback_uncertain) {
        event('notice_delivery_unknown');
        return Promise.reject(new Error('Injected uncertain notice'));
      }
      return Promise.resolve();
    },
  };
  const payments = new PaymentService(options.pool, messenger, {
    totalBudget: 6000000n, budgetScope: `mtest:${options.runId}`, fundAmount: 1000000n, feeAmount: 100000n,
    responseTimeoutMs: 900000, depositWindowMs: 120000, maxDispatchAttempts: 2,
    settleGraceMs: 300000, maxSettleAttempts: 2, retryBackoffMs: 1,
  }, adapters.gateway, () => new Date(Date.now() + clockOffset));
  const app = buildApp({
    pool: options.pool,
    payments,
    privacy: new RunnerPrivacy(
      options.privacy,
      () => faults.inspection_unavailable,
      () => faults.inspection_inconclusive,
    ),
    telegram: {
      webhookSecret: options.controlToken,
      messenger,
    },
  });
  app.addHook('onRequest', async (request) => {
    if (enabled && stopping && !request.url.startsWith('/test/control') && !request.url.startsWith('/monitor') && request.url !== '/health')
      throw new AppError('TEST_STOPPED', 'The synthetic run has stopped', 503);
    if (
      !enabled ||
      !/^(?:\/calls(?:\/|$)|\/sessions(?:\/|$)|\/investigations\/.*\/share|\/telegram\/webhook)/.test(
        request.url,
      )
    )
      return;
    await checkpoint(`${request.method} ${request.url.split('?')[0]}`);
  });
  app.addHook('onResponse', (request, reply) => {
    if (
      !request.url.startsWith('/test/') &&
      !request.url.startsWith('/monitor')
    )
      event('http_result', {
        method: request.method,
        path: request.url.split('?')[0],
        statusCode: reply.statusCode,
      });
    return Promise.resolve();
  });
  app.get('/monitor', (_request, reply) =>
    reply
      .type('text/html; charset=utf-8')
      .header('cache-control', 'no-store')
      .send(monitorPage),
  );
  app.get('/monitor/events', () => ({ state: state(), events }));
  const accessToken = randomBytes(32).toString('base64url');
  app.addHook('onRequest', async (request, reply) => {
    if (request.url.startsWith('/test/mcp') || request.url === '/test/observations') {
      if (request.headers.authorization !== `Bearer ${accessToken}`)
        return reply.code(401).send({ error: { code: 'TEST_AGENT_UNAUTHORIZED' } });
    }
  });
  // Separate endpoint uses the production MCP schemas/client and a declared test buyer.
  registerMcpHttpRoute(app, () => api, '/test/mcp');
  app.post('/test/observations', { bodyLimit: 2 * 1024 * 1024 }, request => {
    const input = parseInput(z.object({ name: z.string().max(100), arguments: z.record(z.string(), z.unknown()),
      result: z.record(z.string(), z.unknown()) }), request.body);
    event('mcp_tool', { tool: input.name, arguments: input.result.isError ? 'redacted_rejected_candidate' : input.arguments, result: input.result });
    return { ok: true };
  });
  app.post('/test/control', async (request, reply) => {
    const received = request.headers.authorization;
    const expected = `Bearer ${options.controlToken}`;
    if (
      typeof received !== 'string' ||
      Buffer.byteLength(received) !== Buffer.byteLength(expected) ||
      !timingSafeEqual(Buffer.from(received), Buffer.from(expected))
    )
      return reply
        .code(401)
        .send({ error: { code: 'TEST_CONTROL_UNAUTHORIZED' } });
    const input = parseInput(commandSchema, request.body);
    if (input.command === 'status') return state();
    event('control', {
      command: input.command,
      ...(input.command === 'inject'
        ? { fault: input.fault, enabled: input.enabled }
        : {}),
    });
    if (input.command === 'participant') event('participant_message', { role: input.role, text: input.text });
    if (input.command === 'scenario') { scenario = input.name; event('scenario_started', { name: scenario }); }
    if (input.command === 'native_session') {
      if (input.role === 'agent' ? input.model !== 'gpt-6.1-sol' || input.effort !== 'low' :
        input.role !== 'reviewer' && input.model !== 'gpt-6-luna')
        throw new InputError('TEST_MODEL_MISMATCH', 'Use the explicitly required native model and agent effort');
      sessions.push(input); event('native_session', { ...input, attestation: 'executor-observed native selection' });
    }
    if (input.command === 'recording') {
      if (input.active) {
        if (!/^video\/[^/\\]+\.webm$/.test(input.file))
          throw new InputError('TEST_RECORDING_NOT_READY', 'Choose the actual WebM inside this run video directory');
        try {
          const ready = z.object({ startedAt: z.string().datetime(), source: z.literal('live_application_monitor') })
            .parse(JSON.parse(await readFile(path.join(options.outputDirectory, 'video', 'recording-ready.json'), 'utf8')));
          if (Date.parse(ready.startedAt) < Date.parse(startedAt)) throw new Error('Stale recording');
          await access(path.join(options.outputDirectory, input.file));
          await access(path.join(options.outputDirectory, 'video', 'monitor-start.png'));
        } catch {
          throw new InputError('TEST_RECORDING_NOT_READY', 'The live recorder must publish readiness, its WebM and initial screenshot before testing');
        }
      }
      recording = input.active ? input.file : null;
      event('recording', input);
    }
    if (input.command === 'charge' || input.command === 'feedback_receipt') {
      const user = input.expert === 'operations' ? 70001 : 70002;
      const text = input.command === 'charge' ? `/charge ${input.enabled ? 'on' : 'off'}` : `/feedback_received ${input.deliveryId}`;
      if (input.command === 'feedback_receipt' && !inbox.some(m => m.expert === input.expert && m.kind === 'notice' && m.content.includes(`/feedback_received ${input.deliveryId}`)))
        throw new InputError('TEST_RECEIPT_INVALID', 'A receipt requires a notice actually delivered to this specialist');
      const currentUpdate = updateId++;
      void app.inject({ method: 'POST', url: '/telegram/webhook',
        headers: { 'x-telegram-bot-api-secret-token': options.controlToken }, payload: {
          update_id: currentUpdate, message: { message_id: currentUpdate + 10000, from: { id: user },
            chat: { id: user, type: 'private' }, text },
        } }).then(response => event('specialist_command_result', { command: input.command, statusCode: response.statusCode }));
    }
    if (input.command === 'advance_clock') { clockOffset += input.seconds * 1000; event('financial_clock_advanced', { seconds: input.seconds }); }
    if (input.command === 'payments_tick') {
      void payments.advance(input.callId).then(() => event('payments_tick', { callId: input.callId }),
        () => event('payments_tick_error', { callId: input.callId }));
    }
    if (input.command === 'snapshot') {
      const snapshot = {} as Record<string, unknown>;
      for (const table of ['investigations','calls','messages','answer_feedback','feedback_deliveries','feedback_delivery_receipts','privacy_inspections','call_escrows','budget_rounds','consultation_sessions'])
        snapshot[table] = (await options.pool.query(`SELECT * FROM ${table}`)).rows;
      const filename = `snapshot-${sequence}.json`;
      await writeFile(path.join(options.outputDirectory, filename), JSON.stringify(snapshot, null, 2), { encoding: 'utf8', mode: 0o600 });
      event('snapshot', { filename });
      await exportEvidence('in_progress');
    }
    if (input.command === 'pause') paused = true;
    if (input.command === 'resume') paused = false;
    if (input.command === 'advance') {
      if (paused)
        throw new InputError(
          'TEST_PAUSED',
          'Resume before releasing a checkpoint',
        );
      const checkpoint = pending.get(input.checkpointId);
      if (!checkpoint)
        throw new InputError(
          'TEST_CHECKPOINT_NOT_FOUND',
          'Checkpoint is no longer pending',
        );
      checkpoint.resolve();
    }
    if (input.command === 'inject') faults[input.fault] = input.enabled;
    if (input.command === 'expert_reply' || input.command === 'expert_message') {
      const user = input.expert === 'operations' ? 70001 : 70002;
      if (
        input.command === 'expert_reply' && !inbox.some(
          (m) =>
            m.expert === input.expert &&
            m.messageId === input.replyToMessageId &&
            m.kind === 'question',
        )
      )
        throw new InputError(
          'TEST_REPLY_INVALID',
          'Reply must refer to an actual question delivered to this synthetic specialist',
        );
      const currentUpdate = updateId++;
      event('expert_reply_submitted', {
        expert: input.expert,
        ...(input.command === 'expert_reply' ? {replyToMessageId:input.replyToMessageId}:{}),
        content: input.text,
      });
      void app
        .inject({
          method: 'POST',
          url: '/telegram/webhook',
          headers: { 'x-telegram-bot-api-secret-token': options.controlToken },
          payload: {
            update_id: currentUpdate,
            message: {
              message_id: currentUpdate + 10000,
              from: { id: user },
              chat: { id: user, type: 'private' },
              text: input.text,
              ...(input.command === 'expert_reply' ? {reply_to_message:{message_id:input.replyToMessageId}}:{}),
            },
          },
        })
        .then((response) =>
          event('expert_reply_result', { statusCode: response.statusCode }),
        );
    }
    if (input.command === 'stop') {
      stopping = true;
      paused = true;
      for (const checkpoint of pending.values())
        checkpoint.reject(
          new AppError('TEST_STOPPED', 'The synthetic run has stopped', 503),
        );
      event('stopped', {
        resources:
          'Only this run is stopped; evidence and isolated schema are retained.',
      });
      await writes;
      await exportEvidence('stopped_pending_evaluation');
    }
    return state();
  });
  await options.pool
    .query(`INSERT INTO experts(name,specialty,telegram_user_id,charges,education) VALUES
    ('Synthetic operations specialist','Operations',70001,false,'Private synthetic education'),
    ('Synthetic implementation specialist','Operations',70002,false,'Private synthetic education')`);
  await options.pool.query("UPDATE experts SET wallet_address='11111111111111111111111111111113'");
  // Establish synthetic publication consent through the actual authenticated entry point.
  for (const [user, fields] of [
    [
      70001,
      {
        country: 'Brazil',
        publicEducation: 'Business administration and operations training',
        specializations: 'Customer onboarding | Operations',
        languages: 'English',
      },
    ],
    [
      70002,
      {
        country: 'Canada',
        publicEducation: 'Software engineering and implementation training',
        specializations: 'Implementation | Logistics',
        languages: 'English',
      },
    ],
  ] as const) {
    let version = 1;
    for (const [field, value] of Object.entries(fields)) {
      for (const text of [
        `/professional set ${field} ${value}`,
        '/professional preview',
        `/professional publish ${field} ${version + 1}`,
      ]) {
        const currentUpdate = updateId++;
        const result = await app.inject({
          method: 'POST',
          url: '/telegram/webhook',
          headers: { 'x-telegram-bot-api-secret-token': options.controlToken },
          payload: {
            update_id: currentUpdate,
            message: {
              message_id: currentUpdate + 10000,
              from: { id: user },
              chat: { id: user, type: 'private' },
              text,
            },
          },
        });
        if (result.statusCode !== 200)
          throw new Error('Synthetic professional profile setup failed');
      }
      version += 2;
    }
  }
  const origin = await app.listen({ host: '127.0.0.1', port: 0 });
  const api = new HttpAskHumanApi({ baseUrl: origin, accessToken, buyer: adapters.buyer });
  await writeFile(path.join(options.outputDirectory, 'agent-session.json'), JSON.stringify({ origin, accessToken }), { encoding: 'utf8', mode: 0o600 });
  enabled = true;
  event('runner_started', {
    origin,
    monitor: `${origin}/monitor`,
    externalAdapters: ['native-session transport inbox'],
    payments: 'synthetic_gateway_and_buyer_no_chain_or_real_wallet',
    modelsInvokedByRunner: false,
  });
  await writeFile(
    path.join(options.outputDirectory, 'manifest.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        runId: options.runId,
        startedAt,
        origin,
        status: 'preflight_only',
        models: state().preflight.requestedModels,
        modelSelection: 'not_verified',
        nativeSessionIds: [],
        reasoningEffort: 'not_verified',
        tokenUsage: 'not_reported',
        inferenceAPIs: false,
        externalAdapters: ['native-session transport inbox','synthetic payment gateway and buyer'],
        privacyAnalyzer: options.privacy.configured
          ? 'configured_loopback_boundary'
          : 'unavailable',
        retentionDays: 7,
        video: 'not_recorded',
        scenarios: 'not_run',
        commit: process.env.INTERACTION_TEST_COMMIT ?? 'not_recorded',
      },
      null,
      2,
    ),
    { encoding: 'utf8', mode: 0o600 },
  );
  return {
    app,
    origin,
    state,
    async close() {
      stopping = true;
      for (const checkpoint of pending.values())
        checkpoint.reject(
          new AppError('TEST_STOPPED', 'Runner is closing', 503),
        );
      await app.close();
      event('resources_closed');
      await writes;
      await exportEvidence('closed_pending_evaluation');
    },
  };
}
