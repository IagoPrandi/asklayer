import { readFile } from 'node:fs/promises';
import { createPool } from '../src/db/pool.js';
import { prunePreRegistrations, recordReview } from '../src/expert-landing/operations.js';

const databaseUrl = process.env.EXPERT_LANDING_OPERATOR_DATABASE_URL;
if (!databaseUrl) throw new Error('EXPERT_LANDING_OPERATOR_DATABASE_URL is required for authorized operations');
const pool = createPool(databaseUrl);
try {
  const [operation, file] = process.argv.slice(2);
  if (operation === 'prune') console.log(`Expired pre-registrations removed: ${await prunePreRegistrations(pool)}`);
  else if (operation === 'review' && file) {
    await recordReview(pool, JSON.parse(await readFile(file, 'utf8')) as unknown);
    console.log('Review recorded. No active expert account was created.');
  } else throw new Error('Usage: experts:operate prune | review <private-decision-json-file>');
} catch {
  // Review evidence and contact data must not leak into process logs.
  process.stderr.write('EXPERT_OPERATION_FAILED: check the private decision and operator permissions.\n');
  process.exitCode = 1;
} finally { await pool.end(); }
