-- The HTTP producer may cancel pending work, but never claim, send or revive it.
-- This is an additional boundary to the column grants installed by free-roles.ts.
CREATE FUNCTION guard_free_api_outbox() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_user = 'askhuman_interaction_api' AND
    (OLD.state <> 'pending' OR NEW.state <> 'cancelled') THEN
    RAISE EXCEPTION 'FREE_API_DISPATCH_FORBIDDEN' USING ERRCODE='42501';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER free_api_outbox_guard BEFORE UPDATE ON channel_outbox
  FOR EACH ROW EXECUTE FUNCTION guard_free_api_outbox();
