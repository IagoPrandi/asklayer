-- Closing an owned consultation may cancel a pending draft notice, never send it.
CREATE TRIGGER free_api_control_guard BEFORE UPDATE ON whatsapp_control_notices
  FOR EACH ROW EXECUTE FUNCTION guard_free_api_outbox();
