DO $$ BEGIN
  IF EXISTS (SELECT FROM public_owners) OR EXISTS (SELECT FROM public_credentials) THEN
    RAISE EXCEPTION 'PUBLIC_IDENTITY_ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN';
  END IF;
END $$;
DROP TABLE public_request_limits;
DROP TABLE public_credentials;
DROP TABLE public_owners;
