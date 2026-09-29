import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { HttpAskHumanApi } from './api-client.js';
import { createAskHumanMcpServer } from './server.js';

const apiUrl = process.env.ASKHUMAN_API_URL?.trim() || 'http://127.0.0.1:3000';
const server = createAskHumanMcpServer(new HttpAskHumanApi({ baseUrl: apiUrl }));
const transport = new StdioServerTransport();

try {
  await server.connect(transport);
} catch (error) {
  // stdout is reserved for MCP JSON-RPC messages in stdio mode.
  console.error(error);
  process.exitCode = 1;
}
