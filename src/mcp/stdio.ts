import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { HttpAskHumanApi } from './api-client.js';
import { createAskHumanMcpServer } from './server.js';
import { BuyerPaymentError, SolanaBuyer } from '../solana/buyer.js';
import { paymentErrorMessage } from '../solana/errors.js';

const apiUrl = process.env.ASKHUMAN_API_URL?.trim() || 'http://127.0.0.1:3000';
try {
  const enabled = process.env.PAYMENTS_ENABLED ?? 'false';
  if (enabled !== 'true' && enabled !== 'false')
    throw new BuyerPaymentError('PAYMENTS_ENABLED_INVALID');
  const buyer = enabled === 'true' ? await SolanaBuyer.create(process.env) : undefined;
  const server = createAskHumanMcpServer(
    new HttpAskHumanApi({ baseUrl: apiUrl, ...(buyer ? { buyer } : {}),...(process.env.ASKHUMAN_INTERACTION_TOKEN ? {accessToken:process.env.ASKHUMAN_INTERACTION_TOKEN} : {}) }),
  );
  const transport = new StdioServerTransport();
  await server.connect(transport);
} catch (error) {
  // stdout is reserved for MCP JSON-RPC messages in stdio mode.
  console.error(
    `MCP startup failed: ${error instanceof BuyerPaymentError ? `${error.code}${paymentErrorMessage(error.code) ? `: ${paymentErrorMessage(error.code)}` : ''}` : 'MCP_STARTUP_FAILED'}`,
  );
  process.exitCode = 1;
}
