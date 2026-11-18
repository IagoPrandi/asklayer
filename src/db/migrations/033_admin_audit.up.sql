-- PRD-21 M21.6: the audit of what an administrator does in /admin. Append-only, a justification is mandatory, and the
-- metadata stays small (no e-mail, destination, key or message text).
CREATE TABLE admin_audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id text NOT NULL REFERENCES "user"(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('expert_approved', 'expert_information_requested', 'expert_suspended',
    'expert_reactivated', 'user_deactivated', 'credential_revoked', 'app_revoked', 'accepting_work_paused', 'accepting_work_resumed')),
  target_type text NOT NULL CHECK (target_type IN ('expert', 'user', 'credential', 'app', 'whatsapp_account')),
  target_id text NOT NULL CHECK (char_length(target_id) BETWEEN 1 AND 200),
  justification text NOT NULL CHECK (char_length(btrim(justification)) BETWEEN 10 AND 1000),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(metadata) = 'object' AND pg_column_size(metadata) <= 2048),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX admin_audit_events_created_idx ON admin_audit_events (created_at DESC, id);
CREATE INDEX admin_audit_events_target_idx ON admin_audit_events (target_type, target_id, created_at);
CREATE FUNCTION admin_audit_events_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_events is append-only';
END $$;
CREATE TRIGGER admin_audit_events_append_only BEFORE UPDATE OR DELETE ON admin_audit_events
  FOR EACH ROW EXECUTE FUNCTION admin_audit_events_append_only();
