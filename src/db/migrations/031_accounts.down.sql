DO $$ BEGIN
  IF EXISTS (SELECT FROM "user") OR EXISTS (SELECT FROM public_owners WHERE user_id IS NOT NULL) THEN
    RAISE EXCEPTION 'ACCOUNTS_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
ALTER TABLE public_credentials DROP COLUMN last_used_at;
ALTER TABLE public_credentials DROP COLUMN token_prefix;
ALTER TABLE public_credentials DROP COLUMN label;
ALTER TABLE public_owners DROP COLUMN user_id;
DROP TABLE "rateLimit", "oauthClientAssertion", "oauthConsent", "oauthAccessToken", "oauthRefreshToken",
  "oauthClientResource", "oauthResource", "oauthClient", "jwks", "verification", "account", "session", "user";
