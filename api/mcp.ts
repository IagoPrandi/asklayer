import { createPublicMcpFunction } from '../src/runtime/public-mcp.js';
import { vercelPortalEnvironment } from '../src/runtime/vercel-preview.js';

// Public MCP endpoint (`POST /mcp`): ah_ keys and portal OAuth tokens on the role askhuman_interaction_api, available around
// the clock. A valid deployment origin, FREE_API_DATABASE_URL and the free policy variables are required at startup.
const service = createPublicMcpFunction({ env: vercelPortalEnvironment() });

export default { fetch: service.fetch };
