/** Public OAuth addresses derived from the portal origin. Dependency-free: the MCP function imports them without the auth stack. */
export const AUTH_BASE_PATH = '/api/auth';
export const mcpResource = (origin: string) => `${origin}/mcp`;
export const authIssuer = (origin: string) => `${origin}${AUTH_BASE_PATH}`;
export const authJwksUrl = (origin: string) => `${authIssuer(origin)}/jwks`;
/** RFC 9728 metadata address of the MCP resource, advertised in every 401 challenge. */
export const protectedResourceMetadataUrl = (origin: string) => `${origin}/.well-known/oauth-protected-resource/mcp`;
