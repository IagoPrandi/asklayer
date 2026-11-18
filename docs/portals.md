# Account portals, MCP on Vercel and release runbook — PRD-21

This is the operating guide for the pieces that PRD-21 (E21) adds to `www.useaskhuman.com`: the account portal, the
specialist portal, the admin portal and the public MCP endpoint, all served by Vercel functions of the same project as the
landing. It states what runs where, which variables each function needs, the release order, the local preview, the
rollback and what to measure after the endpoint opens around the clock. The OAuth and key contract of the MCP endpoint is
in [public-access.md](public-access.md); the landing in [expert-landing.md](expert-landing.md); the WhatsApp worker in
[aws-worker.md](aws-worker.md).

Nothing in this document authorizes a release. A release needs the explicit authorization of the product owner for the
concrete deployment, as in `.claude/skills/askhuman-post-change/references/production.md`.

## What runs where

| Public path | Function (`vercel.json` rewrite) | Database role | Purpose |
| --- | --- | --- | --- |
| `/mcp` | `api/mcp.ts` | `askhuman_interaction_api` | `POST /mcp`: `ah_` keys and OAuth access tokens, 24 hours (consultations only 09:00–21:00 America/Sao_Paulo) |
| `/admin`, `/admin/*` | `api/admin.ts` | `askhuman_admin_web` | Review queue, specialists, accounts, operation, audit |
| `/sign-in`, `/consent`, `/app`, `/app/*`, `/expert`, `/expert/*`, `/api/auth/*`, `/.well-known/*`, `/portal-assets/*` | `api/portal.ts` | `askhuman_portal` | Sign-in (Google and e-mail link), OAuth server, the person's pages and the specialist checklist |
| everything else (`/`, `/experts/*`, `/terms`, `/public/*`, `/internal/maintenance`) | `api/index.ts` | landing roles, own database | Unchanged landing |

`/experts` belongs to the landing and `/expert` to the portal: the rewrites match whole path segments, so neither captures the
other (`test/vercel-routing.test.ts` checks both directions, and that `/expertise`, `/appendix` and similar names stay on the
landing). The first matching rewrite wins and the catch-all is last. `/api/auth/*` does not collide with Vercel's `api/`
folder convention because no file `api/auth*` exists; the four function files are also reachable by their own path
(`/api/portal`, `/api/admin`, `/api/mcp`, `/api/index`), where each answers 404 because its routes are mounted on the public
paths only.

Every function stops at startup when its configuration is missing or invalid; none has a fallback
(`test/vercel-functions.integration.test.ts`). The portal and admin functions also refuse to serve when the database login
holds more than its role may (`ACCOUNT_DATABASE_ROLE_*`); the invocation fails with `PORTAL_START_FAILED <code>` or
`ADMIN_START_FAILED <code>` in the logs and is retried on the next request.

## Variables per function

A Vercel project keeps **one set of environment variables for all its functions**. Each function reads only the variables below,
but all of them are present in every function's process. The isolation between the functions is therefore the database role
(least privilege, verified at startup), not the secrecy of the other functions' variables. Splitting into separate Vercel
projects is the way to isolate them further; it is not done here.

| Function | Required | Optional |
| --- | --- | --- |
| `api/index.ts` (landing) | unchanged: `EXPERT_LANDING_*`, `CRON_SECRET` (see [expert-landing.md](expert-landing.md)) | — |
| `api/portal.ts` | `PORTAL_ORIGIN`, `BETTER_AUTH_SECRET` (32 characters or more), `PORTAL_DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `PORTAL_EMAIL_FROM`, `PORTAL_SUPPORT_EMAIL`, `PORTAL_WHATSAPP_NUMBER` (E.164) | — |
| `api/admin.ts` | `PORTAL_ORIGIN`, `BETTER_AUTH_SECRET` (the same value as the portal's: the session cookie is shared), `ADMIN_DATABASE_URL` | `ADMIN_RUNBOOK_URL` (HTTPS address of a published runbook; unset, the operation page names `docs/expert-landing.md`) |
| `api/mcp.ts` | `PORTAL_ORIGIN`, `FREE_API_DATABASE_URL` (role `askhuman_interaction_api`, pooled host, TLS), `PAYMENTS_ENABLED=false`, `WHATSAPP_PAID_ENABLED=false`, `WHATSAPP_ACCOUNT_NAMESPACE`, `WHATSAPP_ACCOUNT_JID` (the pinned account) | `FREE_PUBLIC_ALLOWED_ORIGINS` (JSON array; default none, which is right for server-side clients such as Claude and ChatGPT) |
| Operator machine only, never Vercel | `ACCOUNT_OPERATOR_DATABASE_URL` (role `askhuman_account_operator`) for `admin:grant` | — |

`PORTAL_ORIGIN` is `https://www.useaskhuman.com`: it names the OAuth issuer (`${origin}/api/auth`), the protected resource
(`${origin}/mcp`) and the session cookie, so it is fixed per environment and a deployment URL cannot stand in for it. The
Vercel project must not define `DATABASE_URL` or `DATABASE_URL_UNPOOLED` with another login: `api/mcp.ts` refuses
(`PUBLIC_DATABASE_BINDING_MISMATCH`) a variable that differs from `FREE_API_DATABASE_URL`.
`PORTAL_EMAIL_FROM` is `AskHuman <login@notify.useaskhuman.com>` or another address of the verified sending domain. Values go
into Vercel from a private file or standard input, never as a command argument, and are never printed.

## Release order

Each step needs its prerequisite from the previous one. Nothing below has been run against the hosted environment by the
implementation; it is the order to follow after the owner authorizes the release.

1. **Local gates.** `npm run build`, `npx tsc --noEmit`, `npm run lint`, `npx vitest run`, `git diff --check`. Record the source
   revision to be deployed.
2. **Database: migrations and grants.** With the direct owner connection of `askhuman_interaction_dev` in
   `PORTAL_MIGRATION_DATABASE_URL`:
   ```powershell
   npm run db:prepare:portal -- --install --database askhuman_interaction_dev
   ```
   It refuses any database other than an isolated local `_test` one or exactly `askhuman_interaction_dev` on a direct Neon host
   with TLS, and requires the same database name after `--database`. It applies the pending migrations (031 accounts, 032 expert
   portal, 033 admin audit; they are additive, and 032 is required by the API and the worker), then, in one transaction,
   `installAccountDatabaseRoles` and `installFreeDatabaseRoles`. The second includes the corrected worker grant (`SELECT` and
   `INSERT` on `expert_preference_events`) and the `EXECUTE` of the two eligibility functions. The old Neon Function keeps
   serving meanwhile. **Migrations first, roles second:** the admin grants name `admin_audit_events`, which exists only after 033.
3. **Login passwords of the three new roles.** Roles are created without login; this issues the first passwords:
   ```powershell
   npm run db:prepare:portal -- --issue-logins --database askhuman_interaction_dev
   ```
   The connections are written once to `output/portal-logins.env` (`PORTAL_DATABASE_URL` and `ADMIN_DATABASE_URL` on the pooled
   host, `ACCOUNT_OPERATOR_DATABASE_URL` direct); the file is created exclusively, readable only by the current user, and an
   existing file or an issued login is never replaced. Move the values to Vercel and delete the file. Rotation is
   `--rotate-logins` (new passwords; the old ones stop working). Role passwords are cluster-wide: do not run two suites or a
   suite and the preview on the same cluster at once.
4. **Vercel environment.** Add the variables above for the **Production** environment (and for **Preview** only if a preview
   with working sign-in is wanted: its `PORTAL_ORIGIN` would have to equal that preview's own origin, which a fixed value cannot
   do; the routing and startup checks of step 5 do not need it). Landing variables stay as they are.
5. **Preview deployment.** `vercel deploy --target preview`, then check with `vercel curl --deployment <url> <path>` (Deployment
   Protection stays on): `/experts?lang=en` shows the sign-in call to action, `/sign-in` renders, `/admin` answers 302 to the
   sign-in, `/mcp` answers 405 to GET, `/api/auth/jwks` answers JSON, `/internal/maintenance` answers 401. A function that fails
   at startup shows its missing variable in the logs.
6. **Production without domain.** `vercel deploy --prod --skip-domain`. Wait for `READY`, read the build log, and repeat the checks
   of step 5 on the staged URL with the production variables. Never promote an error or timeout.
7. **Connections.** The OAuth issuer is the public origin, so a client can only complete a real connection against
   `https://www.useaskhuman.com/mcp`, that is, after promotion; a staged deployment cannot receive it. Promote, then connect
   Claude (claude.ai), ChatGPT, Claude Code and Codex in turn and call `get_service_status` from each, as the connection
   pages of `/app` describe. If a connection fails, restore the previous production deployment (rollback below) and diagnose
   with the logs.
8. **Promote.** `vercel promote <production-deployment-url>`, then fetch the public URLs without authentication: `/`,
   `/experts`, `/sign-in`, `/.well-known/oauth-authorization-server/api/auth`, `POST /mcp` without credentials (401 with
   `resource_metadata`), `/admin` (302). Grant the first administrator (below) and sign in to `/admin`.
9. **Worker.** After the API and the database are in place, release the worker image that contains the web-link handling
   (`src/whatsapp/web-link.ts`, `LINK <code>`): build the `free-worker` target and follow *Private activation after release
   approval* in [aws-worker.md](aws-worker.md). Until then the portal shows its pending-link state and a specialist cannot
   finish linking; the worker needs its own authorization, budget and participants.
10. **Record and measure.** Update `docs/expert-landing.md` and `WORKLOG.md` with the revision, deployment ids and checks, and
    start the measurement below.

## First administrator

`npm run admin:grant -- <email>` and `npm run admin:revoke -- <email>` change `user.role` through the operator role; the web
roles cannot. The person must have signed in once (otherwise `ACCOUNT_NOT_FOUND`). Load the operator connection into
`ACCOUNT_OPERATOR_DATABASE_URL` in the shell (for example from `output/portal-logins.env`) and never into `.env` files that are
shared. The role is read from the database on every `/admin` request, so revoking it takes effect immediately; an
administrator's `/admin` session lasts at most 12 hours, and an administrator account cannot be deactivated from `/admin`.

## Resend and Google

- **Resend:** the sending domain is `notify.useaskhuman.com` (DKIM and the two `send`/`rsend` records are in the Vercel DNS zone
  and the domain is verified). The key is a Sending access key restricted to that domain; the portal only calls `POST /emails`.
  A delivery failure surfaces as `502 EMAIL_DELIVERY_FAILED`; nothing is retried or logged with the address.
- **Google:** an OAuth Web client in the Google Cloud project of the product. The authorized redirect URI is
  `https://www.useaskhuman.com/api/auth/callback/google`. The client file stays outside the repository; its id and secret are the
  two `GOOGLE_*` variables. The preview below does not use it.

## Specialist link and worker

The portal creates `LINK <code>` (valid 10 minutes, one open code per account) and shows the WhatsApp number from
`PORTAL_WHATSAPP_NUMBER`. The worker resolves the code inside the transaction that receives the message and answers on WhatsApp,
so the number must be the one the worker is paired with. A specialist becomes eligible when the profile is saved, the
participation notice is accepted, the number is linked and free mode is on, unless the admin suspends them or they pause;
approval by the admin is a later review, not a precondition.

## Local preview

`npm run preview:site` serves the landing, the portal, `/admin` and `/mcp` on one loopback origin, routed by the same table
as `vercel.json`, on a local database that it migrates and equips with the roles. It is preview tooling, not a fallback:

```powershell
$env:PORTAL_PREVIEW_DATABASE_URL = "postgres://<owner>:<password>@localhost:55432/askhuman_preview_test"   # loopback, name ends in _test
$env:PORTAL_PREVIEW_MAILER = "file"          # required: the preview never sends e-mail
npm run preview:site                          # http://localhost:3100  (PORTAL_PREVIEW_PORT changes the port)
```

- **E-mail:** the sign-in link is written to `output/portal-preview/mail/` (newest file) instead of being sent. The mailer refuses
  any origin that is not loopback; without `PORTAL_PREVIEW_MAILER=file` the script does not start.
- **Google:** the button uses the client in `PORTAL_PREVIEW_GOOGLE_CLIENT_ID` and `PORTAL_PREVIEW_GOOGLE_CLIENT_SECRET` when both are
  set, otherwise a placeholder. Either way Google ends at an error page unless that client lists
  `http://localhost:3100/api/auth/callback/google` as a redirect URI. Use the e-mail link.
- **Admin:** sign in once, then grant the role with the command the script prints (it writes the preview's operator connection to
  `output/portal-preview/operator.env`).
- **MCP:** the loopback request is presented to the handler as HTTPS, because the handler refuses plain HTTP and the preview
  does not terminate TLS. A synthetic WhatsApp account is pinned, so tools that need it work; no worker runs, so a consultation
  cannot be answered.
- The preview resets the role passwords of its cluster on start: stop it before running the test suite. The landing in the
  preview uses the owner connection of the throwaway database, as `npm run preview:experts` does.

## After the endpoint opens around the clock (M21.7.4)

The window 09:00–21:00 existed to keep the 0.25 CU compute within the Neon Free 100 CU-hour month (about 90 CU-hours in 30 days;
24 hours at 0.25 CU is about 180 if the compute never suspends). The endpoint now authenticates around the clock, and
consultations stay inside the window. The consumption-history API requires the Scale plan, so read the **Neon Console**, project
`askhuman-interaction` (`crimson-brook-35611316`), usage for compute hours.

1. Record the project's CU-hours for the month at the promotion (T0).
2. Record again 24 hours, 72 hours and 7 days after the first real connection, with the number of `/mcp` requests and sign-ins
   in the same period from the Vercel logs.
3. Project the month: the daily increase times the days in the month, plus what was already used. Below 100 CU-hours, the open
   window stays. At or above it, take the numbers to the owner: the options are to restore a window for sign-in checks, to
   reduce database round trips of the authentication path, or to reassess the plan. No upgrade is made without authorization.

## Rollback

- **Traffic and code:** restore the previous production deployment (`vercel promote <previous-deployment-url>`, or the dashboard's
  Instant Rollback). The previous deployment serves the landing as before; `/sign-in`, `/app`, `/expert`, `/admin` and the new
  `/mcp` then answer from the landing (404), and clients revert to the Neon Function URL while it remains. Record the previous
  deployment id and aliases before promoting.
- **Access to the data without redeploying:** `ALTER ROLE askhuman_portal NOLOGIN` (and `askhuman_admin_web`) cuts a portal at the
  database; the functions then cannot connect and nothing is exposed. Restore with `LOGIN` or `--rotate-logins`.
- **Schema:** do not run the down migrations while data exists: 031, 032 and 033 refuse
  (`...ROLLBACK_REQUIRES_EXPLICIT_DATA_PLAN`) when accounts, specialist events or audit events exist. The new tables and columns
  are additive and the previous API and worker run with them; a code rollback needs no schema rollback.
- **Worker:** keep the previous immutable image id in `image.env`; roll back as *Restart, failure and restore* in
  [aws-worker.md](aws-worker.md) describes. A rollback never resurrects revoked keys or remaps owners.
- **Secrets:** a leaked value is rotated at its source (Resend key, Google client secret, `--rotate-logins`, `BETTER_AUTH_SECRET`,
  which also ends every session) and replaced in Vercel; rotation is not a rollback.

## Evidence

`test/vercel-routing.test.ts` (routing table, no collisions, packaging), `test/vercel-functions.integration.test.ts` (the three
entries with real roles, missing configuration, wrong role), `test/fastify-function.test.ts`,
`test/preview-site.integration.test.ts` (preview and file mailer) and
`test/prepare-portal-database.integration.test.ts` (target checks, install, issue, rotate) run on a throwaway loopback `_test`
database. They prove behavior of the source, not of the hosted environment.
