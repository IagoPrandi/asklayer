import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AskHumanApi } from './api-client.js';
import { createAskHumanMcpServer } from './server.js';

export function registerMcpHttpRoute(app: FastifyInstance, api: AskHumanApi | ((request:FastifyRequest)=>AskHumanApi), endpoint = '/mcp'): void {
  app.route({
    method: ['GET', 'DELETE'],
    url: endpoint,
    handler: async (_request, reply) =>
      reply.code(405).send({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Method not allowed' },
        id: null,
      }),
  });

  app.post(endpoint, async (request, reply) => {
    const server = createAskHumanMcpServer(typeof api === 'function' ? api(request) : api);
    const transport = new StreamableHTTPServerTransport();

    reply.hijack();
    reply.raw.once('close', () => {
      void transport.close();
      void server.close();
    });

    try {
      // The SDK's optional callback declarations conflict with exactOptionalPropertyTypes.
      await server.connect(transport as Transport);
      await transport.handleRequest(request.raw, reply.raw, request.body);
    } catch {
      request.log.error({ code:'MCP_REQUEST_FAILED' }, 'MCP request failed');
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'content-type': 'application/json' });
        reply.raw.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32603, message: 'Internal server error' },
            id: null,
          }),
        );
      }
    }
  });
}
