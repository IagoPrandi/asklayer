-- Public credentials are independent of the stable, private domain capability.
CREATE TABLE public_owners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain_token text NOT NULL UNIQUE CHECK (domain_token ~ '^[A-Za-z0-9_-]{43}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  disabled_at timestamptz
);
CREATE TABLE public_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES public_owners(id),
  token_digest text NOT NULL UNIQUE CHECK (token_digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX public_credentials_owner ON public_credentials(owner_id);
CREATE TABLE public_request_limits (
  scope text NOT NULL,
  bucket timestamptz NOT NULL,
  requests integer NOT NULL CHECK (requests > 0),
  PRIMARY KEY(scope, bucket)
);
