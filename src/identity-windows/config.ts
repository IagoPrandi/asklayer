export interface IdentityWindowConfig {
  price: bigint;
  periodSeconds: number;
  requestTtlSeconds: number;
  publicUrl?: string;
  cluster?: 'devnet' | 'localnet';
}

export function loadIdentityWindowConfig(env: NodeJS.ProcessEnv): IdentityWindowConfig | undefined {
  if (env.PAYMENTS_ENABLED !== 'true') return undefined;
  const cluster = env.SOLANA_CLUSTER ?? 'devnet';
  if (cluster !== 'devnet' && cluster !== 'localnet') throw new Error('Identity payments support only devnet or localnet');
  const price = env.IDENTITY_WINDOW_PRICE ?? '1000000';
  if (!/^\d+$/.test(price) || BigInt(price) < 1n || BigInt(price) > 9_223_372_036_854_775_807n)
    throw new Error('IDENTITY_WINDOW_PRICE must contain positive integer base units');
  const integer = (key: string, defaultValue: number, max: number) => {
    const raw = env[key] ?? String(defaultValue);
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || !Number.isSafeInteger(value) || value < 1 || value > max)
      throw new Error(`${key} is out of range`);
    return value;
  };
  const publicUrl = env.IDENTITY_WINDOW_PUBLIC_URL?.trim();
  if (publicUrl) {
    const url = new URL(publicUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/')
      throw new Error('IDENTITY_WINDOW_PUBLIC_URL must be an HTTPS origin without credentials');
  }
  return {
    cluster,
    price: BigInt(price),
    periodSeconds: integer('IDENTITY_WINDOW_SECONDS', 86400, 31536000),
    requestTtlSeconds: integer('IDENTITY_WINDOW_REQUEST_TTL_SECONDS', 600, 86400),
    ...(publicUrl ? { publicUrl: new URL(publicUrl).origin } : {}),
  };
}
