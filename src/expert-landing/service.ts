import { createHmac } from 'node:crypto';
import { withTransaction, type DatabasePool, type DatabaseClient } from '../db/pool.js';
import { ConflictError } from '../domain/errors.js';
import { COPY_VERSION, type LandingConfig } from './config.js';
import type { McpWaitlistEntry, Registration, events } from './schema.js';

export class LandingService {
  constructor(private readonly pool: DatabasePool, private readonly config: LandingConfig) {}

  async metric(event: typeof events[number], source = 'direct', outcome = 'ok', client: DatabasePool | DatabaseClient = this.pool): Promise<void> {
    await client.query(`INSERT INTO expert_landing_metrics(event,source,outcome,copy_version) VALUES($1,$2,$3,$4)
      ON CONFLICT(day,event,source,outcome,copy_version) DO UPDATE SET count = expert_landing_metrics.count + 1`,
    [event, source, outcome, COPY_VERSION]);
  }

  async rate(ip: string, kind: 'submit' | 'event'): Promise<number> {
    const hash = createHmac('sha256', this.config.rateSecret).update(ip).digest('hex');
    const result = await this.pool.query<{ attempts: number; retry: number }>(`
      INSERT INTO expert_landing_rate_limits(bucket,attempts,expires_at) VALUES($1,1,now()+interval '1 minute')
      ON CONFLICT(bucket) DO UPDATE SET
        attempts = CASE WHEN expert_landing_rate_limits.expires_at <= now() THEN 1 ELSE expert_landing_rate_limits.attempts + 1 END,
        expires_at = CASE WHEN expert_landing_rate_limits.expires_at <= now() THEN now()+interval '1 minute' ELSE expert_landing_rate_limits.expires_at END
      RETURNING attempts, ceil(extract(epoch FROM expires_at-now()))::integer AS retry`, [kind + ':' + hash]);
    const row = result.rows[0]!;
    return row.attempts > (kind === 'submit' ? 8 : 60) ? Math.max(1, row.retry) : 0;
  }

  async save(key: string, value: Registration): Promise<void> {
    // HMAC avoids storing an offline dictionary hash of a private form payload.
    // Preserve hashes for pre-phone submissions and retries with an empty phone.
    const { phone, ...previousFields } = value;
    const hashPayload = phone ? value : previousFields;
    const hash = createHmac('sha256', this.config.rateSecret).update(JSON.stringify(hashPayload)).digest('hex');
    await withTransaction(this.pool, async client => {
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [key]);
      const existing = await client.query<{ payload_hash: string }>(
        'SELECT payload_hash FROM expert_pre_registration_requests WHERE idempotency_key=$1', [key]);
      if (existing.rows[0]) {
        if (existing.rows[0].payload_hash !== hash)
          throw new ConflictError('IDEMPOTENCY_CONFLICT', 'This retry key was used for different details. Submit your updated details with a new key.');
        return;
      }
      const inserted = await client.query<{ id: string }>(`INSERT INTO expert_pre_registrations
        (full_name,email,specialty,other_specialty,experience,linkedin,consent_version,copy_version,source,phone,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now()+($11 * interval '1 day'))
        ON CONFLICT(email) DO NOTHING RETURNING id`,
      [value.fullName,value.email,value.specialty,value.otherSpecialty,value.experience,value.linkedin,
        this.config.privacyVersion,COPY_VERSION,value.source,value.phone,this.config.retentionDays]);
      let id = inserted.rows[0]?.id;
      if (id) await this.metric('waitlist_submit_success', value.source, 'ok', client);
      else {
        const original = await client.query<{ id: string }>('SELECT id FROM expert_pre_registrations WHERE email=$1 FOR KEY SHARE', [value.email]);
        id = original.rows[0]?.id;
        if (!id) throw new Error('PRE_REGISTRATION_DEDUPLICATION_FAILED');
      }
      await client.query('INSERT INTO expert_pre_registration_requests(idempotency_key,payload_hash,registration_id) VALUES($1,$2,$3)', [key,hash,id]);
    });
  }

  /** Repeats keep the original consent and retention, and do not reveal whether an email was already listed.
   * No conflict target: inferring one needs SELECT on email, which the write-only public role lacks. */
  async joinMcpWaitlist(value: McpWaitlistEntry): Promise<void> {
    await this.pool.query(`INSERT INTO mcp_waitlist(email,language,consent_version,expires_at)
      VALUES($1,$2,$3,now()+($4 * interval '1 day')) ON CONFLICT DO NOTHING`,
    [value.email, value.language, this.config.privacyVersion, this.config.retentionDays]);
  }
}
