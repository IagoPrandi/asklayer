/** Use the generated deployment origin for a Vercel Preview. Production keeps its configured canonical origin. */
export function vercelPreviewOrigin(env: NodeJS.ProcessEnv): string | undefined {
  if (env.VERCEL_ENV !== 'preview') return undefined;
  const host = env.VERCEL_URL;
  if (!host || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.vercel\.app$/.test(host))
    throw new Error('A Vercel-provided preview hostname is required');
  return `https://${host}`;
}

export function vercelPortalEnvironment(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const origin = vercelPreviewOrigin(env);
  return origin ? { ...env, PORTAL_ORIGIN: origin } : env;
}
