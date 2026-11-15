import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { createPool, withTransaction, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { FREE_API_ROLE, FREE_IDENTITY_ROLE, FREE_WORKER_ROLE, installFreeDatabaseRoles } from '../src/db/free-roles.js';
import { digest, PrivacyService, FREE_CONNECTION_POLICY_VERSION } from '../src/interactions/privacy.js';
import { bindBaileysAccount } from '../src/whatsapp/baileys/identity.js';
import { createFreeApiDomain } from '../src/runtime/free-api.js';
import { createPublicFunction, PUBLIC_LIMITS } from '../src/runtime/public-function.js';
import { createPublicOwnerApi } from '../src/runtime/public-api.js';
import { authenticatePublicCredential, issuePublicCredential, revokePublicCredential, takePublicLimit } from '../src/runtime/public-identity.js';
import { publicMcpHttps } from './helpers/public-mcp-https.js';
import { connectCodexMcp } from './helpers/codex-mcp.js';

// This fixture migrates/truncates. It must never select a hosted or existing product database.
const url = process.env.TEST_DATABASE_URL;
if (!url || !['localhost', '127.0.0.1'].includes(new URL(url).hostname) || !new URL(url).pathname.endsWith('_test'))
  throw new Error('Explicit loopback PUBLIC TEST_DATABASE_URL ending in _test required');
const clock = () => new Date('2026-11-15T15:00:00Z');
const account = { namespace: `baileys:${randomUUID()}`, accountJid: '15550000001@s.whatsapp.net' };
let owner: DatabasePool, api: DatabasePool, operator: DatabasePool, worker: DatabasePool;
let apiUrl: string;
let operatorUrl: string;
let alice: Awaited<ReturnType<typeof issuePublicCredential>>, bob: typeof alice;
let aliceDomain: string, investigationId: string, callId: string, legacyId: string;

beforeAll(async () => {
  owner = createPool(url);
  await runMigrations(owner); await installFreeDatabaseRoles(owner);
  const connections = [];
  for (const role of [FREE_API_ROLE, FREE_IDENTITY_ROLE, FREE_WORKER_ROLE]) {
    const password = randomBytes(32).toString('hex');
    await owner.query(`ALTER ROLE ${role} LOGIN PASSWORD '${password}'`);
    const connection = new URL(url); connection.username = role; connection.password = password;
    connections.push(connection.toString());
  }
  apiUrl = connections[0]!;
  operatorUrl = connections[1]!;
  api = createPool(apiUrl); operator = createPool(connections[1]!); worker = createPool(connections[2]!);
}, 60_000);
afterAll(async () => { await Promise.all([api?.end(), operator?.end(), worker?.end(), owner?.end()]); });
beforeEach(async () => {
  await owner.query('TRUNCATE public_owners,public_request_limits,experts,investigations,baileys_accounts CASCADE');
  await withTransaction(owner, client => bindBaileysAccount(client, account, account.accountJid));
  alice = await issuePublicCredential(operator); bob = await issuePublicCredential(operator);
  aliceDomain = (await authenticatePublicCredential(api, alice.token))!.domainToken;
  investigationId = (await owner.query<{ id: string }>(`INSERT INTO investigations(owner_hash,request_id,input_hash,objective,dossier,max_rounds,wait_until)
    VALUES($1,$2,'synthetic','Private comparison','{}',10,clock_timestamp()+interval '1 hour') RETURNING id`,
  [digest(aliceDomain), randomUUID()])).rows[0]!.id;
  const expertId = (await owner.query<{ id: string }>("INSERT INTO experts(name,specialty,charges,telegram_user_id) VALUES('Synthetic public specialist','Research',false,100000001) RETURNING id")).rows[0]!.id;
  callId = randomUUID(); legacyId = randomUUID();
  for (const [id, investigation, status] of [[callId, investigationId, 'open'], [legacyId, null, 'closed']] as const) {
    await owner.query(`WITH inserted AS (
      INSERT INTO calls(id,expert_id,original_question,topic,investigation_id,status,original_message_id,pending_message_id)
      VALUES($1,$2,'Private question','Research',$3,$4,$5,CASE WHEN $4::call_status='open' THEN $5::uuid END) RETURNING id)
      INSERT INTO messages(id,call_id,author,content) SELECT $5,id,'user','Private question' FROM inserted`,
    [id, expertId, investigation, status, randomUUID()]);
  }
}, 60_000);
function service() {
  return createPublicFunction({ env: { FREE_API_DATABASE_URL: apiUrl, PAYMENTS_ENABLED: 'false', WHATSAPP_PAID_ENABLED: 'false',
    WHATSAPP_ACCOUNT_NAMESPACE: account.namespace, WHATSAPP_ACCOUNT_JID: account.accountJid,
    FREE_PUBLIC_ALLOWED_ORIGINS: '["https://client.example"]' }, now: clock });
}
const payload = (name = 'get_service_status', args: Record<string, unknown> = {}) => JSON.stringify({
  jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args },
});
function request(token: string | null = alice.token, body = payload(), headers: Record<string, string> = {}, path = '/mcp', method = 'POST') {
  return new Request(`https://fixture.invalid${path}`, { method, headers: {
    'content-type': 'application/json', accept: 'application/json, text/event-stream',
    ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
  }, ...(method === 'POST' ? { body } : {}) });
}
async function owned(token: string) {
  const identity = (await authenticatePublicCredential(api, token))!;
  return createPublicOwnerApi(api, identity.domainToken,
    async () => (await createFreeApiDomain(api, account, PrivacyService.forFreeConnection(), clock)).api(identity.domainToken));
}

describe('M4 first free launch identity, ingress and ownership (no model review, real PostgreSQL)', () => {
  it('issues only digests, rotates atomically with stable ownership and recovers operator-verified loss', async () => {
    const stored = await owner.query('SELECT token_digest FROM public_credentials WHERE id=$1', [alice.credentialId]);
    expect(JSON.stringify(stored.rows)).not.toContain(alice.token);
    const rotated = await issuePublicCredential(operator, alice.ownerId);
    expect(await authenticatePublicCredential(api, alice.token)).toBeUndefined();
    expect((await authenticatePublicCredential(api, rotated.token))!.domainToken).toBe(aliceDomain);
    expect(await (await owned(rotated.token)).interaction!('get_investigation', { investigationId })).toHaveProperty('investigationId', investigationId);
    await revokePublicCredential(operator, rotated.credentialId);
    expect(await authenticatePublicCredential(api, rotated.token)).toBeUndefined();
    const recovered = await issuePublicCredential(operator, alice.ownerId);
    expect((await authenticatePublicCredential(api, recovered.token))!.domainToken).toBe(aliceDomain);
  });
  it('rejects expired and disabled identities without caching successful authentication', async () => {
    const app = service();
    try {
      expect((await app.fetch(request())).status).toBe(200);
      await owner.query("UPDATE public_credentials SET created_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 day' WHERE id=$1", [alice.credentialId]);
      expect((await app.fetch(request())).status).toBe(401);
      await owner.query('UPDATE public_owners SET disabled_at=clock_timestamp() WHERE id=$1', [bob.ownerId]);
      expect((await app.fetch(request(bob.token))).status).toBe(401);
    } finally { await app.close(); }
  });
  it('rolls failed private delivery back without revoking the previous credential', async () => {
    await expect(issuePublicCredential(operator, alice.ownerId, () => Promise.reject(new Error('synthetic delivery failure'))))
      .rejects.toThrow('synthetic delivery failure');
    expect((await authenticatePublicCredential(api, alice.token))!.domainToken).toBe(aliceDomain);
    expect((await owner.query<{ count: string }>('SELECT count(*) FROM public_credentials WHERE owner_id=$1', [alice.ownerId])).rows[0]!.count).toBe('1');
  });
  it('refuses cross-owner investigations, invitations, history, reports and every feedback effect', async () => {
    const other = await owned(bob.token);
    for (const operation of ['get_investigation', 'update_investigation', 'get_investigation_history', 'get_answer_feedback',
      'record_answer_feedback', 'share_answer_feedback', 'invite_expert', 'get_expert_invitation', 'cancel_expert_invitation']) {
      await expect(other.interaction!(operation, { investigationId, invitationId: randomUUID(), feedbackId: randomUUID() }))
        .rejects.toMatchObject({ code: 'INVESTIGATION_NOT_FOUND' });
    }
    expect((await owner.query<{ count: string }>('SELECT count(*) FROM channel_outbox')).rows[0]!.count).toBe('0');
  });
  it('refuses cross-owner calls, follow-ups, consumption, stop and unbound legacy calls', async () => {
    const other = await owned(bob.token);
    for (const id of [callId, legacyId]) {
      for (const operation of [() => other.getAnswer(id), () => other.stopResponses(id), () => other.sendFollowup(id, 'Continue')])
        await expect(operation()).rejects.toMatchObject({ code: 'CALL_NOT_FOUND' });
    }
    await expect(other.askExpert('Question', 'Research', { investigationId })).rejects.toMatchObject({ code: 'INVESTIGATION_NOT_FOUND' });
    await expect(other.askExpert('Question', 'Research')).rejects.toMatchObject({ code: 'INVESTIGATION_REQUIRED' });
    const own = await owned(alice.token);
    await expect(own.getAnswer(legacyId)).rejects.toMatchObject({ code: 'CALL_NOT_FOUND' });
    for (const operation of [() => other.startSession({} as never), () => other.getSession(randomUUID()), () => other.endSession(randomUUID())])
      await expect(operation()).rejects.toMatchObject({ code: 'PAYMENTS_DISABLED' });
    expect((await owner.query<{ status: string }>('SELECT status FROM calls WHERE id=$1', [callId])).rows[0]!.status).toBe('open');
  });
  it('does not consume another owner answer and preserves authorized reads/history after rotation', async () => {
    const answerId = randomUUID();
    await owner.query(`INSERT INTO messages(id,call_id,author,content,reply_to_message_id)
      SELECT $1,id,'expert','Synthetic private answer',original_message_id FROM calls WHERE id=$2`, [answerId, callId]);
    await expect((await owned(bob.token)).getAnswer(callId)).rejects.toMatchObject({ code: 'CALL_NOT_FOUND' });
    expect((await owner.query<{ delivered_to_agent: boolean }>('SELECT delivered_to_agent FROM messages WHERE id=$1', [answerId])).rows[0]!.delivered_to_agent).toBe(false);
    const rotated = await issuePublicCredential(operator, alice.ownerId);
    const own = await owned(rotated.token);
    expect((await own.getAnswer(callId)).messages.map(message => message.id)).toContain(answerId);
    expect(JSON.stringify(await own.interaction!('get_investigation_history', { investigationId }))).toContain('Synthetic private answer');
    expect((await owner.query<{ delivered_to_agent: boolean }>('SELECT delivered_to_agent FROM messages WHERE id=$1', [answerId])).rows[0]!.delivered_to_agent).toBe(true);
  });
  it('supports the first free connection policy without admission/reviewer/answer-evaluation dependencies', async () => {
    const app = service();
    try {
      const context = await app.fetch(request(alice.token, payload('get_consultation_context')));
      expect(context.status).toBe(200);
      const text = await context.text();
      expect(text).toContain(FREE_CONNECTION_POLICY_VERSION);
      expect(text).not.toContain('LAUNCH_ADMISSION_UNAVAILABLE');
      const input = { requestId: randomUUID(), objective: 'Compare methods', deliverable: 'A recommendation',
        plan: ['Ask a specialist'], completionCriteria: ['A confirmed answer'], maxRounds: 2, maxWaitSeconds: 300 };
      const created = await app.fetch(request(alice.token, payload('create_investigation', input)));
      const result = await created.json() as { result: { isError?: boolean; structuredContent: { investigationId: string } } };
      expect(result.result.isError).not.toBe(true);
      expect(await (await owned(alice.token)).interaction!('get_investigation', { investigationId: result.result.structuredContent.investigationId }))
        .toHaveProperty('investigationId', result.result.structuredContent.investigationId);
      expect((await owner.query<{ policy: string }>('SELECT policy FROM privacy_inspections')).rows)
        .toEqual([{ policy: FREE_CONNECTION_POLICY_VERSION }]);
      expect((await owner.query('SELECT FROM call_escrows')).rowCount).toBe(0);
    } finally { await app.close(); }
  });
  it('validates routes, origins, methods, body streams and access without exposing internals', async () => {
    const app = service();
    try {
      for (const [probe, status] of [
        [request(null), 401], [request(`ah_${randomBytes(32).toString('base64url')}`), 401],
        [request(alice.token, payload(), { origin: 'https://attacker.example' }), 403],
        [request(alice.token, '', {}, '/mcp', 'GET'), 405],
        [request(alice.token, payload(), {}, '/calls'), 404], [request(alice.token, payload(), {}, '/mcp?token=x'), 404],
        [request(alice.token, payload(), { 'content-type': 'text/plain' }), 415],
        [request(alice.token, 'x'.repeat(16 * 1024 + 1)), 413],
        [new Request('http://fixture.invalid/mcp', { method: 'POST' }), 400],
      ] as const) {
        const result = await app.fetch(probe); expect(result.status).toBe(status);
        expect(await result.text()).not.toContain(account.accountJid);
      }
      expect((await app.fetch(request(alice.token, payload(), { origin: 'https://client.example' }))).status).toBe(200);
      await revokePublicCredential(operator, alice.credentialId);
      expect((await app.fetch(request())).status).toBe(401);
    } finally { await app.close(); }
  });
  it('initializes and discovers through the real MCP SDK, reconnects and preserves owner after rotation', async () => {
    const app = service();
    const tls = await publicMcpHttps(app.fetch);
    try {
      for (const source of ['alice', 'bob', 'rotate']) {
        const token = source === 'alice' ? alice.token : source === 'bob' ? bob.token : (await issuePublicCredential(operator, alice.ownerId)).token;
        const client = new Client({ name: 'm4-sdk-client', version: '1.0.0' });
        const transport = new StreamableHTTPClientTransport(new URL(tls.url), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
          fetch: tls.fetch,
        });
        try {
          // SDK optional properties conflict with exactOptionalPropertyTypes.
          await client.connect(transport as Transport);
          const names = (await client.listTools()).tools.map(tool => tool.name);
          expect(names).toContain('get_service_status');
          expect(names).toEqual(expect.arrayContaining(['create_investigation', 'ask_expert', 'get_answer', 'send_followup']));
          for (const financialTool of ['start_session', 'get_session', 'end_session']) expect(names).not.toContain(financialTool);
          expect((await client.callTool({ name: 'get_service_status', arguments: {} })).isError).not.toBe(true);
        } finally { await client.close(); }
      }
    } finally { await tls.close(); await app.close(); }
  });
  it('shares atomic limits between connections and restarts, bounding concurrent attempts', async () => {
    const results = await Promise.all(Array.from({ length: 40 }, (_, index) => takePublicLimit(index % 2 ? api : owner, 'concurrent', 7)));
    expect(results.filter(Boolean)).toHaveLength(7);
    const app = service();
    try {
      await owner.query(`INSERT INTO public_request_limits(scope,bucket,requests) VALUES($1,date_trunc('minute',clock_timestamp()),$2)`,
        [`credential:${alice.credentialId}`, PUBLIC_LIMITS.credential]);
      expect((await app.fetch(request())).status).toBe(429);
    } finally { await app.close(); }
    const restarted = service();
    try {
      expect((await restarted.fetch(request())).status).toBe(429);
      expect((await restarted.fetch(request(bob.token))).status).toBe(200);
    } finally { await restarted.close(); }
  });
  it('connects the actual Codex client to HTTPS and calls the permitted status tool without a model turn', async () => {
    const app = service();
    const tls = await publicMcpHttps(app.fetch);
    try {
      const codex = await connectCodexMcp({ ASKHUMAN_M4_TEST_TOKEN: alice.token }, tls);
      try { expect((await codex.callTool('get_service_status', {})).isError).not.toBe(true); }
      finally { await codex.close(); }
    } finally { await tls.close(); await app.close(); }
  }, 120_000);
  it('keeps owner/origin/global limits effective and expires old buckets', async () => {
    for (const scope of [`owner:${alice.ownerId}`, 'origin:https://client.example', 'global']) {
      await owner.query('TRUNCATE public_request_limits');
      const maximum = scope === 'global' ? PUBLIC_LIMITS.global : scope.startsWith('owner:') ? PUBLIC_LIMITS.owner : PUBLIC_LIMITS.origin;
      await owner.query("INSERT INTO public_request_limits VALUES($1,date_trunc('minute',clock_timestamp()),$2)", [scope, maximum]);
      const app = service();
      try { expect((await app.fetch(request(alice.token, payload(), { origin: 'https://client.example' }))).status).toBe(429); }
      finally { await app.close(); }
    }
    await owner.query('TRUNCATE public_request_limits');
    await owner.query("INSERT INTO public_request_limits VALUES('old',date_trunc('minute',clock_timestamp())-interval '1 minute',1)");
    expect(await takePublicLimit(api, 'fresh', 1)).toBe(true);
    expect((await owner.query("SELECT FROM public_request_limits WHERE scope='old'")).rowCount).toBe(0);
  });
  it('denies API/worker credential administration, operator product access, and worker identity reads', async () => {
    for (const sql of ["INSERT INTO public_owners(domain_token) VALUES('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')",
      'UPDATE public_credentials SET revoked_at=NULL', 'CREATE TABLE forbidden(id int)'])
      await expect(api.query(sql)).rejects.toMatchObject({ code: '42501' });
    await expect(worker.query('SELECT * FROM public_credentials')).rejects.toMatchObject({ code: '42501' });
    await expect(operator.query('SELECT * FROM investigations')).rejects.toMatchObject({ code: '42501' });
    await expect(operator.query('DELETE FROM public_owners')).rejects.toMatchObject({ code: '42501' });
  });
  it('runs the operator CLI with private exclusive delivery, rotation and revocation', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'askhuman-m4-delivery-'));
    if (!resolve(directory).startsWith(`${resolve(tmpdir())}${sep}askhuman-m4-delivery-`)) throw new Error('DELIVERY_FIXTURE_CLEANUP_PATH_INVALID');
    const output = join(directory, 'credential.json');
    const execute = (args: string[], file: string) => execFileSync(process.execPath,
      ['node_modules/tsx/dist/cli.mjs', 'scripts/public-access.ts', ...args], {
        windowsHide: true, encoding: 'utf8', env: { ...process.env,
          FREE_IDENTITY_DATABASE_URL: operatorUrl, FREE_ACCESS_DELIVERY_FILE: file },
      });
    try {
      expect(execute(['issue'], output).trim()).toBe('PUBLIC_ACCESS_OPERATION_COMPLETED');
      const issued = JSON.parse(await readFile(output, 'utf8')) as typeof alice;
      expect(await authenticatePublicCredential(api, issued.token)).toBeDefined();
      expect(() => execute(['issue'], output)).toThrow(); // Exclusive creation cannot overwrite the key.
      const replacement = join(directory, 'replacement.json');
      expect(execute(['rotate', issued.ownerId], replacement)).toContain('PUBLIC_ACCESS_OPERATION_COMPLETED');
      expect(await authenticatePublicCredential(api, issued.token)).toBeUndefined();
      const rotated = JSON.parse(await readFile(replacement, 'utf8')) as typeof alice;
      expect(execute(['revoke', rotated.credentialId], replacement)).toContain('PUBLIC_ACCESS_OPERATION_COMPLETED');
      expect(await authenticatePublicCredential(api, rotated.token)).toBeUndefined();
    } finally {
      await rm(directory, { recursive: true, maxRetries: 5, retryDelay: 200 });
    }
  });
  it('upgrades an existing M2 database with exclusive operator issuance and explicit grant reconciliation', async () => {
    await owner.query(`ALTER ROLE ${FREE_IDENTITY_ROLE} NOLOGIN`);
    const output = resolve('output', `m4-operator-test-${randomUUID()}.env`);
    const execute = (mode: string) => execFileSync(process.execPath,
      ['node_modules/tsx/dist/cli.mjs', 'scripts/prepare-public-access.ts', mode], {
        windowsHide: true, encoding: 'utf8', env: { ...process.env,
          FREE_MIGRATION_DATABASE_URL: url, FREE_PUBLIC_OPERATOR_ENV_FILE: output },
      });
    try {
      expect(execute('--issue-operator')).toContain('PUBLIC_DATABASE_PREPARED');
      const contents = await readFile(output, 'utf8');
      operatorUrl = contents.trim().replace(/^FREE_IDENTITY_DATABASE_URL=/, '');
      await operator.end(); operator = createPool(operatorUrl);
      expect((await issuePublicCredential(operator)).token).toMatch(/^ah_/);
      expect(() => execute('--issue-operator')).toThrow();
      expect(execute('--reconcile')).toContain('PUBLIC_DATABASE_PREPARED');
      expect(await authenticatePublicCredential(api, alice.token)).toBeDefined();
    } finally { await unlink(output); }
  });
});
