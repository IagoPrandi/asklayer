import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { AskHumanApi } from './api-client.js';
import { createAskHumanMcpServer } from './server.js';

/** Fetch contract for Neon Functions. Deployment/public identity is deliberately not wired in M2. */
export function createMcpFetchHandler(options: {
  api: (request: Request) => AskHumanApi | Promise<AskHumanApi>;
  authorize: (request: Request) => boolean | Promise<boolean>;
  allowedOrigins: readonly string[];
  instructions?: string;
  financialTools?: boolean;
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
      const server = createAskHumanMcpServer(await options.api(request), options.instructions, options.financialTools);
      const transport = new WebStandardStreamableHTTPServerTransport({
        enableJsonResponse: true, maxRequestBodySize: 16 * 1024,
      });
      try {
        await server.connect(transport);
        return await transport.handleRequest(request);
      } finally {
        await server.close();
      }
    } catch {
      return error(503, 'Service unavailable');
    }
  };
}
