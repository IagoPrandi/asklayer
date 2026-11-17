import { createPublicMcp, keyOnlyCredentials, type PublicMcpOptions } from './public-mcp.js';

export { PUBLIC_LIMITS, publicOrigins } from './public-mcp.js';

/**
 * The Neon Function of the first free launch: `ah_` keys only, closed outside 09:00 to 21:00. The OAuth-capable
 * endpoint that opens the window only for consultations is `createPublicMcpFunction` (PRD-21 M21.3); this keeps the
 * deployed contract until the Vercel function replaces it (M21.7).
 */
export function createPublicFunction(options: PublicMcpOptions = {}) {
  return createPublicMcp({ ...options, credentials: () => keyOnlyCredentials });
}
