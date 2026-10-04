-- Downgrade would remove the persistent spending guard. Refuse while it holds history.
DO $$ BEGIN IF EXISTS(SELECT 1 FROM budget_rounds) OR EXISTS(SELECT 1 FROM consultation_sessions)
  THEN RAISE EXCEPTION 'Budget history must be retained; downgrade is unsafe'; END IF; END $$;
DROP TABLE budget_rounds;
DROP TABLE consultation_sessions;
DROP TABLE budget_accounts;
