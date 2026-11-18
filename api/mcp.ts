import { createPublicMcpFunction } from '../src/runtime/public-mcp.js';

// Public MCP endpoint (`POST /mcp`): ah_ keys and portal OAuth tokens on the role askhuman_interaction_api, available around
// the clock. PORTAL_ORIGIN and FREE_API_DATABASE_URL (plus the free-policy variables) are required: a missing or invalid one
// stops this function at startup, with no fallback.
const service = createPublicMcpFunction();

export default { fetch: service.fetch };
