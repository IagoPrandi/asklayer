import type { DatabasePool } from './pool.js';

// Only the isolated interaction database is provisioned with these roles.
export const FREE_API_ROLE = 'askhuman_interaction_api';
export const FREE_WORKER_ROLE = 'askhuman_interaction_worker';
export const FREE_IDENTITY_ROLE = 'askhuman_identity_operator';
const readTables = [
  'schema_migrations', 'experts',
  'expert_professional_profiles', 'expert_privacy_settings', 'expert_channel_identities', 'baileys_accounts',
  'whatsapp_operations', 'whatsapp_participation_events', 'channel_inbox_events',
  'channel_outbox', 'channel_delivery_evidence', 'calls', 'messages', 'call_escrows',
  'investigations', 'investigation_operations', 'privacy_inspections', 'answer_feedback',
  'feedback_deliveries', 'feedback_delivery_receipts', 'whatsapp_invitations',
  'whatsapp_consultation_outputs', 'consultation_response_windows', 'consultation_reminders',
  'expert_answer_drafts', 'whatsapp_workflow_sessions', 'expert_identity_windows',
];
const apiWrites = ['investigations', 'investigation_operations', 'privacy_inspections',
  'calls', 'messages', 'answer_feedback', 'whatsapp_invitations',
  'whatsapp_consultation_outputs', 'consultation_response_windows'];

/** Owner-only, explicit setup after migrations; never called by an API/worker isolate. */
export async function installFreeDatabaseRoles(pool: Pick<DatabasePool, 'query'>): Promise<void> {
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${FREE_API_ROLE}') THEN
      CREATE ROLE ${FREE_API_ROLE} NOLOGIN;
    END IF;
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${FREE_WORKER_ROLE}') THEN
      CREATE ROLE ${FREE_WORKER_ROLE} NOLOGIN;
    END IF;
  END $$`);
  await pool.query(`DO $$ BEGIN
    EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM PUBLIC, ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}', current_database());
  END $$`);
  await pool.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
  await pool.query(`REVOKE CREATE ON SCHEMA public FROM ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  await pool.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  await pool.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  await pool.query(`GRANT SELECT ON ${readTables.join(',')} TO ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  await pool.query(`GRANT INSERT, UPDATE ON ${apiWrites.join(',')} TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT INSERT ON feedback_deliveries TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT DELETE ON expert_answer_drafts TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT SELECT, UPDATE(state,content) ON whatsapp_control_notices TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT UPDATE(id) ON experts, expert_channel_identities TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT INSERT(identity_id,operation_key,source_key,purpose,content,envelope_digest,inspection_id,inspection_policy)
    ON channel_outbox TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT UPDATE(state,failure_code) ON channel_outbox TO ${FREE_API_ROLE}`);
  const workerWrites = readTables.filter(table => !['schema_migrations', 'call_escrows', 'expert_identity_windows', 'expert_privacy_settings'].includes(table));
  await pool.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ${workerWrites.join(',')},
    whatsapp_control_notices, whatsapp_control_delivery_evidence, whatsapp_feedback_receipts,
    expert_registration_drafts, expert_profile_events, professional_profile_events,
    channel_identity_events, channel_message_mappings, channel_link_challenges TO ${FREE_WORKER_ROLE}`);
  await pool.query(`GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO ${FREE_WORKER_ROLE}`);
  // M21.5: the single eligibility rule (catalog, invitations) and the worker side of the web link. The API role reads
  // nothing of the portal tables: the function runs with its own SELECT on experts and identities.
  await pool.query(`REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  await pool.query(`GRANT EXECUTE ON FUNCTION expert_can_participate(uuid, text), expert_is_eligible(uuid, text)
    TO ${FREE_API_ROLE}, ${FREE_WORKER_ROLE}`);
  // The worker resolves a code that arrives from WhatsApp: it reads and settles the challenge, binds the account
  // to the specialist and records the event. It cannot create a challenge (the portal does).
  await pool.query(`GRANT SELECT, UPDATE ON expert_web_link_challenges TO ${FREE_WORKER_ROLE}`);
  // CHARGE OFF on the chat records the preference change; without this the worker role fails on the very command the free
  // release asks every specialist to send (found by running the chat flow as the real worker role, M21.5).
  await pool.query(`GRANT SELECT, INSERT ON expert_preference_events TO ${FREE_WORKER_ROLE}`);
  await pool.query(`GRANT SELECT, INSERT ON expert_accounts, expert_review_events TO ${FREE_WORKER_ROLE}`);
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='${FREE_IDENTITY_ROLE}') THEN
      CREATE ROLE ${FREE_IDENTITY_ROLE} NOLOGIN;
    END IF;
    EXECUTE format('REVOKE CREATE, TEMPORARY ON DATABASE %I FROM ${FREE_IDENTITY_ROLE}', current_database());
  END $$`);
  await pool.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${FREE_IDENTITY_ROLE}`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${FREE_IDENTITY_ROLE}`);
  await pool.query(`GRANT SELECT,INSERT,UPDATE ON public_owners,public_credentials TO ${FREE_IDENTITY_ROLE}`);
  await pool.query(`GRANT SELECT ON public_owners,public_credentials TO ${FREE_API_ROLE}`);
  // The /mcp endpoint records when a key was last used (at most hourly); no other column of the table is writable.
  await pool.query(`GRANT UPDATE(last_used_at) ON public_credentials TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT SELECT ON budget_rounds TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT SELECT,INSERT,UPDATE,DELETE ON public_request_limits TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT INSERT(call_id) ON whatsapp_feedback_offers TO ${FREE_API_ROLE}`);
  await pool.query(`GRANT SELECT, INSERT, UPDATE ON whatsapp_feedback_offers TO ${FREE_WORKER_ROLE}`);
}
