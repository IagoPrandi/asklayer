import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { AskHumanApi } from './api-client.js';
import { createAskHumanMcpServer, type McpServerOptions } from './server.js';
import { DEFAULT_WAIT_MODE } from './wait.js';

/** Fetch contract for Neon Functions. Deployment/public identity is deliberately not wired in M2. */
export function createMcpFetchHandler(options: {
  api: (request: Request) => AskHumanApi | Promise<AskHumanApi>;
  authorize: (request: Request) => boolean | Promise<boolean>;
  allowedOrigins: readonly string[];
  instructions?: string;
  financialTools?: boolean;
  server?: McpServerOptions;
}) {
  return async (request: Request): Promise<Response> => {
    const error = (status: number, message: string) => Response.json({ jsonrpc: '2.0', id: null,
      error: { code: -32000, message } }, { status });
    if (new URL(request.url).pathname !== '/mcp') return error(404, 'Not found');
    try {
      if (!await options.authorize(request)) return error(401, 'Authentication required');
      const origin = request.headers.get('origin');
      if (origin !== null && !options.allowedOrigins.includes(origin)) return error(403, 'Origin forbidden');
      if (request.method !== 'POST') return error(405, 'Method not allowed');
      const server = createAskHumanMcpServer(await options.api(request), options.instructions, options.financialTools, options.server);
      // Progress notifications of a long wait only reach the client on a stream (SSE); every other call stays a single JSON response.
      const streaming = (options.server?.waitMode ?? DEFAULT_WAIT_MODE) === 'long' && await asksProgress(request);
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: !streaming, maxRequestBodySize: 16 * 1024,
      });
      let handedOver = false;
      try {
        await server.connect(transport);
        const response = await transport.handleRequest(request);
        if (!streaming || !response.body) return response;
        // The stream outlives this call: close the server only when the client has read it to the end or left.
        handedOver = true;
        const closing = () => { void server.close(); };
        const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ flush: closing }), { preventCancel: false });
        request.signal.addEventListener('abort', closing, { once: true });
        return new Response(body, { status: response.status, headers: response.headers });
      } finally {
        if (!handedOver) await server.close();
      }
    } catch {
      return error(503, 'Service unavailable');
    }
  };
}

/** A tools/call that carries a progressToken and waits (wait_for_answer, or get_expert_invitation with timeoutSeconds): the requests whose progress notifications need a stream. */
async function asksProgress(request: Request): Promise<boolean> {
  try {
    const body = await request.clone().json() as unknown;
    const message: unknown = Array.isArray(body) ? (body as unknown[])[0] : body;
    const params = message as { method?: unknown; params?: { name?: unknown; arguments?: { timeoutSeconds?: unknown }; _meta?: { progressToken?: unknown } } } | null;
    if (params?.method !== 'tools/call' || params.params?.name === undefined || params.params._meta?.progressToken === undefined) return false;
    // The wait for an invitation streams only when it asks to wait (timeoutSeconds); without it the tool is a single read.
    return params.params.name === 'wait_for_answer' || (params.params.name === 'get_expert_invitation' && params.params.arguments?.timeoutSeconds !== undefined);
  } catch { return false; }
}
