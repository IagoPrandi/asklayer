export type Rewrite = { source: string; destination: string };

/**
 * The subset of Vercel's path-to-regexp syntax used here: literal segments and an unnamed catch-all `(.*)`.
 * Reject named captures, which Vercel can append to the request query when the destination omits them.
 */
export function rewriteMatcher(source: string): RegExp {
  const parts = source.split(/(\(\.\*\))/);
  const pattern = parts.map(part => {
    if (part === '(.*)') return '(?:.*)';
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
