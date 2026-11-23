import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createPool, type DatabasePool } from '../src/db/pool.js';
import { runMigrations } from '../src/db/migrate.js';
import { buildLandingApp } from '../src/expert-landing/app.js';
import { loadLandingConfig, type LandingConfig } from '../src/expert-landing/config.js';
import { prunePreRegistrations, recordReview } from '../src/expert-landing/operations.js';
import { assertLandingDatabaseRole } from '../src/expert-landing/access.js';
import { areaOptions } from '../src/expert-landing/areas.js';

const databaseUrl = process.env.LANDING_TEST_DATABASE_URL;
if (!databaseUrl || !new URL(databaseUrl).pathname.endsWith('_test'))
  throw new Error('LANDING_TEST_DATABASE_URL must select an isolated database ending in _test');
const config: LandingConfig = { origin: 'http://127.0.0.1:3001', privacyUrl: 'http://127.0.0.1:3001/experts/privacy',
  privacyVersion: 'test-v1', supportEmail: 'support@example.org', retentionDays: 90, reviewOwner: 'test-reviewer', rateSecret: 'test-only-secret-with-at-least-32-characters' };
const valid = { fullName: 'María 李', email: 'Expert+first@Example.org', specialty: 'logistics',
  otherSpecialty: '', experience: 'under_3', linkedin: '', consent: true, source: 'direct', website: '' };
let pool: DatabasePool;
let app: FastifyInstance;
const submit = (payload: unknown = valid, key: string = randomUUID(), origin = config.origin) => app.inject({
  method: 'POST', url: '/public/expert-pre-registrations', headers: { origin, 'idempotency-key': key, 'content-type': 'application/json' }, payload: JSON.stringify(payload),
});

beforeAll(async () => { pool = createPool(databaseUrl); await runMigrations(pool); app = buildLandingApp(pool, config); });
beforeEach(async () => { await pool.query('TRUNCATE expert_pre_registrations,expert_pre_registration_requests,expert_pre_registration_reviews,expert_landing_rate_limits,expert_landing_metrics,mcp_waitlist CASCADE'); });
afterAll(async () => { await app?.close(); await pool?.end(); });

describe('expert landing capture', () => {
  it.each(areaOptions)('persists the suggested area $label with its stable code', async area => {
    const response = await submit({ ...valid, specialty: area.code });
    expect(response.statusCode).toBe(200);
    expect((await pool.query('SELECT specialty,copy_version FROM expert_pre_registrations')).rows).toEqual([
      { specialty: area.code, copy_version: 'experts-2026-11-18-portal' },
    ]);
  });
  it.each(['under_5', '5_10'])('persists the new experience range %s without reclassifying older ranges', async experience => {
    expect((await submit({ ...valid, experience })).statusCode).toBe(200);
    expect((await pool.query('SELECT experience FROM expert_pre_registrations')).rows).toEqual([{ experience }]);
  });
  it('works with a restricted public database role and denies private reads/decisions', async () => {
    await expect(assertLandingDatabaseRole(pool)).rejects.toThrow('RESTRICTED_DATABASE_ROLE');
    await pool.query(`DO $$ BEGIN IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname='landing_public_test') THEN CREATE ROLE landing_public_test; END IF; END $$;
      GRANT landing_public_test TO CURRENT_USER;
      GRANT USAGE ON SCHEMA public TO landing_public_test;
      GRANT INSERT ON expert_pre_registrations TO landing_public_test;
      GRANT SELECT(id,email,status), UPDATE(id) ON expert_pre_registrations TO landing_public_test;
      GRANT SELECT,INSERT ON expert_pre_registration_requests TO landing_public_test;
      GRANT SELECT,INSERT,UPDATE ON expert_landing_metrics,expert_landing_rate_limits TO landing_public_test;
      GRANT INSERT ON mcp_waitlist TO landing_public_test;`);
    const restrictedUrl = new URL(databaseUrl);
    restrictedUrl.searchParams.set('options', '-c role=landing_public_test');
    const restricted = createPool(restrictedUrl.toString());
    const publicApp = buildLandingApp(restricted, config);
    try {
      await assertLandingDatabaseRole(restricted);
      const send = () => publicApp.inject({ method:'POST',url:'/public/expert-pre-registrations',headers:{origin:config.origin,'idempotency-key':randomUUID()},payload:valid });
      expect((await send()).statusCode).toBe(200);
      expect((await send()).statusCode).toBe(200);
      await expect(restricted.query('SELECT full_name FROM expert_pre_registrations')).rejects.toThrow('permission denied');
      await expect(restricted.query("UPDATE expert_pre_registrations SET status='approved'")).rejects.toThrow('permission denied');
      await expect(restricted.query('SELECT * FROM experts')).rejects.toThrow('permission denied');
      const join = () => publicApp.inject({ method:'POST',url:'/public/mcp-waitlist',headers:{origin:config.origin},payload:{ email:'agent@example.org',language:'en',consent:true } });
      expect((await join()).statusCode).toBe(200);
      expect((await join()).statusCode).toBe(200);
      await expect(restricted.query('SELECT email FROM mcp_waitlist')).rejects.toThrow('permission denied');
    } finally { await publicApp.close(); await restricted.end(); }
  });
  it('serves English content, real policy link, no launch announcement, assets and isolated public routes', async () => {
    const page = await app.inject('/experts?utm_source=linkedin&email=private@example.org');
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('lang="en"'); expect(page.body).toContain('href="/experts/privacy?lang=en"');
    expect(page.body).not.toMatch(/November 20, 2026|launch|data-launch/i);
    expect(page.body).not.toContain('private@example.org');
    expect(page.headers['content-security-policy']).toContain("script-src 'self'");
    expect(page.headers['content-security-policy']).toContain("img-src 'self'");
    for (const url of ['/experts/assets/language.js','/experts/assets/landing.css']) expect((await app.inject(url)).statusCode).toBe(200);
    expect(page.body).toContain('href="/sign-in?next=/expert&amp;lang=en"'); expect(page.body).not.toContain('id="registration"');
    expect((await app.inject('/experts/assets/landing.js')).statusCode).toBe(404);
    for (const url of ['/experts/assets/askhuman-monogram.svg','/experts/assets/askhuman-wordmark.svg','/experts/assets/askhuman-logo.svg']) {
      const logo = await app.inject(url);
      expect(logo.statusCode).toBe(200); expect(logo.headers['content-type']).toContain('image/svg+xml'); expect(page.body).toContain(url);
    }
    for (const url of ['/experts/registrations','/public/expert-pre-registrations','/mcp','/experts/private','/health','/calls'])
      expect((await app.inject(url)).statusCode).toBe(404);
    const metric = await pool.query('SELECT source,count FROM expert_landing_metrics');
    expect(metric.rows).toEqual([{ source: 'linkedin', count: '1' }]);
  });

  it('commits private consent and pending review, without creating an active expert', async () => {
    const count = (await pool.query<{ count: string }>('SELECT count(*) FROM experts')).rows[0]!.count;
    const response = await submit(); expect(response.statusCode).toBe(200); expect(response.json()).toEqual({ saved: true });
    const row = (await pool.query('SELECT * FROM expert_pre_registrations')).rows[0] as Record<string, unknown>;
    expect(row.full_name).toBe('María 李'); expect(row.email).toBe('expert+first@example.org');
    expect(row.phone).toBe(''); expect(row.status).toBe('pending_review'); expect(row.experience).toBe('under_3');
    expect(row.consent_version).toBe('test-v1'); expect(row.consent_at).toBeInstanceOf(Date);
    expect(row.expires_at).toBeInstanceOf(Date);
    expect((await pool.query<{ count: string }>('SELECT count(*) FROM experts')).rows[0]!.count).toBe(count);
    expect(response.body).not.toContain('María'); expect(response.body).not.toContain('@');
  });

  it.each(['', '+55 (11) 99999-1234'])('persists optional phone %s privately', async phone => {
    const response = await submit({ ...valid, phone });
    expect(response.statusCode).toBe(200);
    expect((await pool.query('SELECT phone FROM expert_pre_registrations')).rows).toEqual([{ phone }]);
    expect(response.body).not.toContain('99999');
  });

  it.each([
    { ...valid, phone: 'invalid' }, { ...valid, phone: '123' }, { ...valid, phone: '1'.repeat(16) },
    { ...valid, consent: false }, { ...valid, fullName: ' ' }, { ...valid, email: 'invalid' },
    { ...valid, specialty: 'other', otherSpecialty: '' }, { ...valid, experience: '' },
    { ...valid, status: 'approved' }, { ...valid, linkedin: 'https://linkedin.com.evil.org/in/person' },
    { ...valid, linkedin: 'http://linkedin.com/in/person' }, { ...valid, linkedin: 'https://linkedin.com/company/person' },
    { ...valid, website: 'spam' }, { ...valid, source: 'personal-tracking-id' },
  ])('rejects invalid fields or unrequested data', async payload => {
    expect((await submit(payload)).statusCode).toBe(400);
    expect((await pool.query('SELECT id FROM expert_pre_registrations')).rowCount).toBe(0);
  });

  it('accepts Other without creating a routable category, and a genuine optional LinkedIn profile', async () => {
    expect((await submit({ ...valid, specialty: 'other', otherSpecialty: 'Urban planning', linkedin: 'https://www.linkedin.com/in/person' })).statusCode).toBe(200);
    expect((await pool.query('SELECT specialty,other_specialty FROM expert_pre_registrations')).rows).toEqual([{ specialty: 'other', other_specialty: 'Urban planning' }]);
  });

  it('serializes concurrent retries, returns generic duplicates and never changes existing private details', async () => {
    const key = randomUUID(); const responses = await Promise.all([submit(valid,key),submit(valid,key),submit(valid,key)]);
    expect(responses.map(response => response.statusCode)).toEqual([200,200,200]);
    expect((await submit({ ...valid, fullName: 'Different person', email: ' expert+FIRST@example.org ' })).statusCode).toBe(200);
    expect((await pool.query('SELECT full_name,consent_version FROM expert_pre_registrations')).rows).toEqual([{ full_name: valid.fullName, consent_version: 'test-v1' }]);
    expect((await submit({ ...valid, fullName: 'Changed payload' },key)).statusCode).toBe(409);
    expect((await pool.query("SELECT count FROM expert_landing_metrics WHERE event='waitlist_submit_success'")).rows).toEqual([{ count: '1' }]);
    expect((await submit({ ...valid, email: 'expert@example.org' })).statusCode).toBe(200);
    expect((await pool.query('SELECT id FROM expert_pre_registrations')).rowCount).toBe(2);
  });

  it('rejects cross-origin, absent keys, oversized bodies and fake forwarding-header rate bypass', async () => {
    expect((await submit(valid,randomUUID(),'https://evil.org')).statusCode).toBe(403);
    expect((await submit(valid,'bad-key')).statusCode).toBe(400);
    expect((await submit({ ...valid, fullName: 'x'.repeat(5000) })).statusCode).toBe(413);
    for (let n = 0; n < 8; n++) await app.inject({ method: 'POST',url:'/public/expert-pre-registrations',headers:{ origin:config.origin,'idempotency-key':randomUUID(),'x-forwarded-for':`203.0.113.${n}` },payload:valid });
    const limited = await submit(); expect(limited.statusCode).toBe(429); expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('rolls back when persistence fails and never returns false success', async () => {
    await pool.query("CREATE FUNCTION landing_test_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic persistence failure'; END $$");
    await pool.query('CREATE TRIGGER landing_test_failure BEFORE INSERT ON expert_pre_registration_requests FOR EACH ROW EXECUTE FUNCTION landing_test_fail()');
    try {
      expect((await submit()).statusCode).toBe(503);
      expect((await pool.query('SELECT id FROM expert_pre_registrations')).rowCount).toBe(0);
      expect((await pool.query("SELECT count FROM expert_landing_metrics WHERE event='waitlist_submit_success'")).rowCount).toBe(0);
    } finally {
      await pool.query('DROP TRIGGER landing_test_failure ON expert_pre_registration_requests'); await pool.query('DROP FUNCTION landing_test_fail()');
    }
  });

  it('blocks unrecorded approvals, records authorized evaluation, and prunes consent/review/retry data', async () => {
    await submit(); const id = (await pool.query<{ id: string }>('SELECT id FROM expert_pre_registrations')).rows[0]!.id;
    await expect(pool.query("UPDATE expert_pre_registrations SET status='approved' WHERE id=$1",[id])).rejects.toThrow('recorded review');
    await expect(recordReview(pool,{ id,status:'approved',reviewer:'operator',justification:'Evidence checked',evaluated:true,validated:false })).rejects.toThrow('completed evaluation');
    await recordReview(pool,{ id,status:'needs_information',reviewer:'operator',justification:'Request professional evidence',evaluated:false,validated:false });
    await recordReview(pool,{ id,status:'approved',reviewer:'operator',justification:'Evaluation and evidence validation complete',evaluated:true,validated:true });
    expect((await pool.query('SELECT status FROM expert_pre_registrations')).rows).toEqual([{ status:'approved' }]);
    await pool.query("UPDATE expert_pre_registrations SET expires_at=now()-interval '1 day' WHERE id=$1",[id]);
    expect(await prunePreRegistrations(pool)).toBe(1);
    for (const table of ['expert_pre_registrations','expert_pre_registration_reviews','expert_pre_registration_requests'])
      expect((await pool.query(`SELECT count(*) FROM ${table}`)).rows).toEqual([{ count:'0' }]);
  });

  it('keeps the first MCP waitlist consent and retention, records no metrics and prunes expired entries', async () => {
    const join = (email: string, language = 'en') => app.inject({ method:'POST',url:'/public/mcp-waitlist',headers:{origin:config.origin},payload:{ email,language,consent:true,website:'' } });
    expect((await join(' Agent@Example.org ','pt-BR')).statusCode).toBe(200);
    const first = (await pool.query('SELECT email,language,consent_version,expires_at FROM mcp_waitlist')).rows;
    expect((await join('agent@example.org')).statusCode).toBe(200);
    expect((await pool.query('SELECT email,language,consent_version,expires_at FROM mcp_waitlist')).rows).toEqual(first);
    expect(first[0]).toMatchObject({ email:'agent@example.org', language:'pt-BR', consent_version:'test-v1' });
    expect((await pool.query('SELECT count(*) FROM expert_landing_metrics')).rows).toEqual([{ count:'0' }]);
    await pool.query("UPDATE mcp_waitlist SET expires_at=now()-interval '1 day'");
    await prunePreRegistrations(pool);
    expect((await pool.query('SELECT count(*) FROM mcp_waitlist')).rows).toEqual([{ count:'0' }]);
  });

  it('does not enable publication with missing policy or unreviewed claims', () => {
    expect(loadLandingConfig({})).toBeUndefined();
    expect(() => loadLandingConfig({ EXPERT_LANDING_ENABLED:'true' })).toThrow('EXPERT_LANDING_ORIGIN');
    const env = { EXPERT_LANDING_ENABLED:'true',EXPERT_LANDING_ORIGIN:config.origin,EXPERT_LANDING_PRIVACY_URL:config.privacyUrl,
      EXPERT_LANDING_PRIVACY_VERSION:'test-v1',EXPERT_LANDING_SUPPORT_EMAIL:config.supportEmail,EXPERT_LANDING_RETENTION_DAYS:'90',
      EXPERT_LANDING_REVIEW_OWNER:'test',EXPERT_LANDING_RATE_SECRET:config.rateSecret,EXPERT_LANDING_CLAIMS_REVIEWED:'false' };
    expect(() => loadLandingConfig(env)).toThrow('CLAIMS_REVIEWED');
    expect(loadLandingConfig({ ...env,EXPERT_LANDING_CLAIMS_REVIEWED:'true' })?.retentionDays).toBe(90);
  });
});
