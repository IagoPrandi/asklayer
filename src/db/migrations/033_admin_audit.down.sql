DO $$ BEGIN
  IF EXISTS (SELECT FROM admin_audit_events) THEN
    RAISE EXCEPTION 'ADMIN_AUDIT_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
DROP TABLE admin_audit_events;
DROP FUNCTION admin_audit_events_append_only();
