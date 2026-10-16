import { Files } from 'files-sdk';
import { neon } from 'files-sdk/neon';
import type { DatabasePool } from '../db/pool.js';

export function createReportStore(env: NodeJS.ProcessEnv = process.env): Files {
  const required = (name: string): string => {
    const value = env[name]?.trim();
    if (!value) throw new Error(`${name} is required for Neon reports`);
    return value;
  };
  return new Files({ adapter: neon({
    bucket: 'landing-reports', endpoint: required('AWS_ENDPOINT_URL_S3'),
    region: required('AWS_REGION'), accessKeyId: required('AWS_ACCESS_KEY_ID'),
    secretAccessKey: required('AWS_SECRET_ACCESS_KEY'),
  }) });
}

/** Aggregate counters only. No contact details, IP hashes, or free text. */
export async function saveDailyReport(pool: DatabasePool, files: Files): Promise<string> {
  const result = await pool.query<{ day: string; metrics: unknown[] }>(`
    SELECT (CURRENT_DATE - 1)::text AS day,
      COALESCE(jsonb_agg(jsonb_build_object('event',event,'source',source,
        'outcome',outcome,'copyVersion',copy_version,'count',count)
        ORDER BY event,source,outcome,copy_version) FILTER (WHERE event IS NOT NULL),'[]'::jsonb) AS metrics
    FROM expert_landing_metrics WHERE day=CURRENT_DATE - 1`);
  const report = result.rows[0]!;
  const key = `daily/${report.day}.json`;
  await files.upload(key, JSON.stringify({ schemaVersion: 1, ...report }), { contentType: 'application/json' });
  const cutoffResult = await pool.query<{ cutoff: string }>('SELECT (CURRENT_DATE - 365)::text AS cutoff');
  const cutoff = cutoffResult.rows[0]!.cutoff;
  for await (const file of files.listAll({ prefix: 'daily/' })) {
    const match = /^daily\/(\d{4}-\d{2}-\d{2})\.json$/.exec(file.key);
    if (match?.[1] && match[1] < cutoff) await files.delete(file.key);
  }
  return key;
}
