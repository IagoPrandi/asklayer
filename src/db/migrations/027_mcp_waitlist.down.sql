DO $$ BEGIN
  IF EXISTS(SELECT 1 FROM mcp_waitlist) THEN
    RAISE EXCEPTION 'Refusing to discard MCP waitlist entries';
  END IF;
END $$;
DROP TABLE mcp_waitlist;
