import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { z } from 'zod';

/** Codex CLI transport verification, without starting a model turn or another agent. */
export async function connectCodexMcp(environment: NodeJS.ProcessEnv, remote?: { url: string; caPath?: string; home: string }) {
  const cli = process.env.CODEX_CLI_PATH ?? 'codex';
  const serverName = remote ? 'askhuman_m4' : 'askhuman';
  const configured = remote ? undefined : z
    .object({
      transport: z.object({
        type: z.literal('stdio'),
        command: z.string(),
        args: z.array(z.string()),
        cwd: z.string(),
      }),
    })
    .parse(
      JSON.parse(
        execFileSync(cli, ['mcp', 'get', 'askhuman', '--json'], {
          cwd: process.cwd(),
          encoding: 'utf8',
          windowsHide: true,
        }),
      ),
    );
  const config = {
    mcp_servers: {
      [serverName]: {
        ...(remote ? { url: remote.url, bearer_token_env_var: 'ASKHUMAN_M4_TEST_TOKEN' } : {
          command: configured!.transport.command,
          args: configured!.transport.args,
          cwd: process.cwd(),
          env: Object.fromEntries(
            Object.entries(environment).filter((entry) => entry[1] !== undefined),
          ),
        }),
        enabled: true,
        startup_timeout_sec: 60,
        tool_timeout_sec: 120,
      },
    },
    features: { apps: false },
    plugins: {},
  };
  const process_ = spawn(cli, ['app-server', '--stdio'], {
    cwd: remote?.home ?? process.cwd(),
    windowsHide: true,
    env: { ...process.env, PAYMENTS_ENABLED: 'false', ...(remote ? {
      ...environment, CODEX_HOME: remote.home,
      ...(remote.caPath ? { SSL_CERT_FILE: remote.caPath, CODEX_CA_CERTIFICATE: remote.caPath } : {}),
    } : {}) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let sequence = 0;
  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (reason: Error) => void }
  >();
  const lines = createInterface({ input: process_.stdout });
  lines.on('line', (line) => {
    const message = z
      .object({
        id: z.number().optional(),
        result: z.unknown().optional(),
        error: z.unknown().optional(),
      })
      .safeParse(JSON.parse(line));
    if (!message.success || message.data.id === undefined) return;
    const request = pending.get(message.data.id);
    if (!request) return;
    pending.delete(message.data.id);
    if (message.data.error)
      request.reject(
        new Error(`Codex protocol request failed: ${JSON.stringify(message.data.error)}`),
      );
    else request.resolve(message.data.result);
  });
  process_.stderr.on('data', () => {
    /* Diagnostics may contain environment details; do not print them. */
  });
  process_.on('error', () => {
    for (const request of pending.values()) request.reject(new Error('Codex CLI failed to start'));
    pending.clear();
  });
  process_.on('exit', () => {
    for (const request of pending.values())
      request.reject(new Error('Codex CLI exited before completing the request'));
    pending.clear();
  });
  const request = (method: string, params: unknown): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`Codex ${method} timed out`));
      }, 120_000);
      pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (reason) => {
          clearTimeout(timer);
          reject(reason);
        },
      });
      process_.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
    });
  const close = async () => {
    lines.close();
    if (process_.exitCode === null) {
      const closed = new Promise<void>(resolve => process_.once('close', () => resolve()));
      process_.stdin.end();
      const force = setTimeout(() => process_.kill(), 2000);
      try { await closed; } finally { clearTimeout(force); }
    }
  };
  try {
    await request('initialize', {
      clientInfo: { name: 'askhuman_transport_validation', version: '1.0.0' },
      capabilities: { experimentalApi: true },
    });
    process_.stdin.write(`${JSON.stringify({ method: 'initialized' })}\n`);
    const thread = z.object({ thread: z.object({ id: z.string() }) }).parse(
      await request('thread/start', {
        cwd: remote?.home ?? process.cwd(),
        ephemeral: true,
        config,
        approvalPolicy: 'never',
        sandbox: 'danger-full-access',
      }),
    );
    const inventory = z
      .object({
        data: z.array(
          z.object({
            name: z.string(),
            tools: z.record(z.string(), z.unknown()),
            toolsError: z.string().nullable(),
          }),
        ),
      })
      .parse(
        await request('mcpServerStatus/list', {
          threadId: thread.thread.id,
          serverName,
        }),
      );
    const server = inventory.data.find((item) => item.name === serverName);
    const expected = ['ask_expert', 'end_session', 'get_answer', 'get_consultation_context', 'get_session', 'wait_for_answer', 'start_session', 'stop_responses'];
    if (!server || server.toolsError || (remote ? !Object.hasOwn(server.tools, 'get_service_status')
      : JSON.stringify(Object.keys(server.tools).sort()) !== JSON.stringify(expected)))
      throw new Error(remote ? `Codex public discovery failed: ${server?.toolsError ?? 'no tool inventory'}; tools=${Object.keys(server?.tools ?? {}).join(',')}`
        : 'Codex CLI did not discover the eight AskHuman stdio tools');
    return {
      close,
      callTool: async (tool: string, arguments_: Record<string, unknown>) =>
        z
          .object({
            structuredContent: z.record(z.string(), z.unknown()).optional(),
            isError: z.boolean().optional(),
            content: z.array(z.unknown()),
          })
          .parse(
            await request('mcpServer/tool/call', {
              threadId: thread.thread.id,
              server: serverName,
              tool,
              arguments: arguments_,
            }),
          ),
    };
  } catch (error) {
    await close();
    throw error;
  }
}
