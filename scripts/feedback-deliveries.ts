import { createPool } from '../src/db/pool.js';

// Operator metadata only. There is deliberately no force-delivered or resend switch.
if (process.argv[2] !== 'inspect') throw new Error('Use feedback:operate -- inspect');
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const pool = createPool(url);
try {
  const result = await pool.query(`SELECT d.id, f.investigation_id, f.answer_id, f.answer_version,
    CASE WHEN d.state='pending' AND d.claimed_at IS NOT NULL THEN 'delivery_unknown' ELSE d.state END state,
    d.attempt_count,d.claimed_at,d.delivered_at,r.received_at receipt_at
    FROM feedback_deliveries d JOIN answer_feedback f ON f.id=d.feedback_id
    LEFT JOIN feedback_delivery_receipts r ON r.delivery_id=d.id
    ORDER BY d.created_at DESC,d.id DESC LIMIT 100`);
  console.log(JSON.stringify({ deliveries: result.rows,
    reconciliation: 'Unknown delivery is never resent. The answer author can send the optional /feedback_received reference from the notice in the authenticated private chat. Without transport evidence the state remains unknown.' }, null, 2));
} finally { await pool.end(); }
