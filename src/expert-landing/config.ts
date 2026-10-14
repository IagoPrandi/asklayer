export const LAUNCH_DATE = '2026-11-20';
export const LAUNCH_LABEL = new Intl.DateTimeFormat('en-US', {
  year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC',
}).format(new Date(`${LAUNCH_DATE}T12:00:00Z`));
export const COPY_VERSION = 'experts-2026-11-20-search-areas';

export interface LandingConfig {
  origin: string;
  privacyUrl: string;
  privacyVersion: string;
  supportEmail: string;
  retentionDays: number;
  reviewOwner: string;
  rateSecret: string;
}

export function loadLandingConfig(env: NodeJS.ProcessEnv = process.env): LandingConfig | undefined {
  if (!env.EXPERT_LANDING_ENABLED || env.EXPERT_LANDING_ENABLED === 'false') return undefined;
  if (env.EXPERT_LANDING_ENABLED !== 'true') throw new Error('EXPERT_LANDING_ENABLED must be true or false');
  const required = (key: string): string => {
    const value = env[key]?.trim();
    if (!value) throw new Error(`${key} is required before enabling the expert landing`);
    return value;
  };
  const origin = required('EXPERT_LANDING_ORIGIN');
  const originUrl = new URL(origin);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(originUrl.hostname);
  if (originUrl.origin !== origin || (!local && originUrl.protocol !== 'https:') ||
      !['http:', 'https:'].includes(originUrl.protocol)) throw new Error('EXPERT_LANDING_ORIGIN must be an HTTPS origin (HTTP allowed only on loopback)');
  const privacyUrl = required('EXPERT_LANDING_PRIVACY_URL');
  const privacy = new URL(privacyUrl);
  if (privacy.protocol !== 'https:' || privacy.username || privacy.password || privacy.hash)
    throw new Error('EXPERT_LANDING_PRIVACY_URL must be a real HTTPS policy URL');
  const supportEmail = required('EXPERT_LANDING_SUPPORT_EMAIL');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail)) throw new Error('EXPERT_LANDING_SUPPORT_EMAIL is invalid');
  const retentionDays = Number(required('EXPERT_LANDING_RETENTION_DAYS'));
  if (!Number.isInteger(retentionDays) || retentionDays < 1 || retentionDays > 730)
    throw new Error('EXPERT_LANDING_RETENTION_DAYS must be between 1 and 730');
  if (required('EXPERT_LANDING_CLAIMS_REVIEWED') !== 'true')
    throw new Error('EXPERT_LANDING_CLAIMS_REVIEWED must confirm the PRD publication evidence');
  const rateSecret = required('EXPERT_LANDING_RATE_SECRET');
  if (rateSecret.length < 32) throw new Error('EXPERT_LANDING_RATE_SECRET must have at least 32 characters');
  return { origin, privacyUrl, supportEmail, retentionDays, rateSecret,
    privacyVersion: required('EXPERT_LANDING_PRIVACY_VERSION'), reviewOwner: required('EXPERT_LANDING_REVIEW_OWNER') };
}
