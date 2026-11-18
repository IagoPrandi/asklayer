export type Rewrite = { source: string; destination: string };

/**
 * The subset of Vercel's path-to-regexp syntax that `vercel.json` uses: literal segments, a trailing `/:name*` (zero or more
 * segments, so it also matches the bare prefix) and the catch-all `(.*)`. Any other construct throws, so a new kind of source
 * is reviewed before this matcher is trusted for it. The routing test and the local site preview share it.
 */
export function rewriteMatcher(source: string): RegExp {
  const parts = source.split(/(\/:[a-z]+\*|\(\.\*\))/);
  const pattern = parts.map(part => {
    if (part === '(.*)') return '(?:.*)';
    if (/^\/:[a-z]+\*$/.test(part)) return '(?:/[^/?#]+(?:/[^/?#]+)*)?';
    if (!/^[A-Za-z0-9/._-]*$/.test(part)) throw new Error(`Unsupported rewrite syntax: ${source}`);
    return part.replace(/[.]/g, '\\.');
  }).join('');
  return new RegExp(`^${pattern}/?$`);
}

/** The destination of the first rewrite that matches the path (the query string is ignored), as Vercel orders them. */
export function routeDestination(rewrites: readonly Rewrite[], path: string): string | undefined {
  const pathname = path.split('?')[0]!;
  return rewrites.find(rewrite => rewriteMatcher(rewrite.source).test(pathname))?.destination;
}
