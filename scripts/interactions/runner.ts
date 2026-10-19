import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { randomUUID, timingSafeEqual } from 'node:crypto';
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

const commandSchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('status') }),
  z.object({ command: z.literal('pause') }),
  z.object({ command: z.literal('resume') }),
  z.object({ command: z.literal('stop') }),
  z.object({ command: z.literal('advance'), checkpointId: z.string().uuid() }),
  z.object({
    command: z.literal('inject'),
    fault: z.enum([
      'inspection_unavailable',
      'transport_uncertain',
      'feedback_uncertain',
    ]),
    enabled: z.boolean(),
  }),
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
  ) {
    super();
  }
  override get configured() {
    return this.base.configured;
  }
  override approve(text: string) {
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
  let writes = Promise.resolve(),
    paused = true,
    stopping = false,
    enabled = false,
    sequence = 0,
    messageId = 100,
    updateId = 1;
  const faults = {
    inspection_unavailable: false,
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
      data,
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
    preflight: {
      status: 'blocked',
      blockers: [
        ...(!options.privacy.configured
          ? ['Contextual privacy analyzer is not configured.']
          : []),
        'Native session/model selection must be verified by the executor; the runner never invokes inference APIs.',
        'Live monitor recording and native role isolation require executor evidence.',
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
      paidScenarios: 'not_run',
    },
  });
  const app = buildApp({
    pool: options.pool,
    privacy: new RunnerPrivacy(
      options.privacy,
      () => faults.inspection_unavailable,
    ),
    telegram: {
      webhookSecret: options.controlToken,
      messenger: {
        sendMessage(user, content) {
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
        sendNotice(user, content) {
          if (faults.feedback_uncertain) {
            event('notice_delivery_unknown');
            return Promise.reject(new Error('Injected uncertain notice'));
          }
          const expert = user === '70001' ? 'operations' : 'implementation';
          inbox.push({
            expert,
            messageId: messageId++,
            content,
            kind: 'notice',
          });
          event('expert_notice', { expert, content });
          return Promise.resolve();
        },
      },
    },
  });
  app.addHook('onRequest', async (request) => {
    if (
      !enabled ||
      !/^(?:\/calls(?:\/|$)|\/investigations\/.*\/share|\/telegram\/webhook)/.test(
        request.url,
      )
    )
      return;
    if (stopping)
      throw new AppError('TEST_STOPPED', 'The synthetic run has stopped', 503);
    const id = randomUUID(),
      stage = `${request.method} ${request.url.split('?')[0]}`;
    event('checkpoint', { id, stage });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        event('checkpoint_expired', { id });
        reject(
          new AppError(
            'TEST_CHECKPOINT_TIMEOUT',
            'Checkpoint was not released within 120 seconds',
            503,
          ),
        );
      }, 120000);
      pending.set(id, {
        stage,
        resolve: () => {
          clearTimeout(timer);
          pending.delete(id);
          resolve();
        },
        reject: (error) => {
          clearTimeout(timer);
          pending.delete(id);
          reject(error);
        },
      });
    });
  });
  app.addHook('onResponse', (request) => {
    if (
      !request.url.startsWith('/test/') &&
      !request.url.startsWith('/monitor')
    )
      event('http_result', {
        method: request.method,
        path: request.url.split('?')[0],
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
    if (input.command === 'expert_reply') {
      const user = input.expert === 'operations' ? 70001 : 70002;
      if (
        !inbox.some(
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
        replyToMessageId: input.replyToMessageId,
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
              reply_to_message: { message_id: input.replyToMessageId },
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
    }
    return state();
  });
  await options.pool
    .query(`INSERT INTO experts(name,specialty,telegram_user_id,charges,education) VALUES
    ('Synthetic operations specialist','Operations',70001,false,'Private synthetic education'),
    ('Synthetic implementation specialist','Operations',70002,false,'Private synthetic education')`);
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
  enabled = true;
  event('runner_started', {
    origin,
    monitor: `${origin}/monitor`,
    externalAdapters: ['native-session transport inbox'],
    payments: 'disabled',
    modelsInvokedByRunner: false,
  });
  await writeFile(
    path.join(options.outputDirectory, 'manifest.json'),
    JSON.stringify(
      {
        schemaVersion: 1,
        runId: options.runId,
        startedAt: new Date().toISOString(),
        origin,
        status: 'preflight_only',
        models: state().preflight.requestedModels,
        modelSelection: 'not_verified',
        nativeSessionIds: [],
        reasoningEffort: 'not_verified',
        tokenUsage: 'not_reported',
        inferenceAPIs: false,
        externalAdapters: ['native-session transport inbox'],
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
    },
  };
}
