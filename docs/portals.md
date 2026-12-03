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
| `/admin`, `/admin/*` | `api/admin.ts` | `askhuman_admin_web` | Review queue, specialists, accounts, operation, audit. It shares the portal header and footer, so it also needs `PORTAL_SUPPORT_EMAIL` at startup (D-E24-10) |
| `/sign-in`, `/consent`, `/app`, `/app/*`, `/expert`, `/expert/*`, `/api/auth/*`, `/.well-known/*`, `/portal-assets/*` | `api/portal.ts` | `askhuman_portal` | Sign-in (Google and e-mail link), OAuth server, the person's pages and the specialist portal (Profile, History and Settings) |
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

Hosted authentication rate limits use Vercel's `x-vercel-forwarded-for` header. The loopback preview supplies its socket peer
address. The portal role can remove expired buckets from Better Auth's `rateLimit` table, and authentication library errors
write fixed codes without credential values or callback URLs. See [Vercel request headers](https://vercel.com/docs/headers/request-headers).

## Variables per function

A Vercel project keeps **one set of environment variables for all its functions**. Each function reads only the variables below,
but all of them are present in every function's process. The isolation between the functions is therefore the database role
(least privilege, verified at startup), not the secrecy of the other functions' variables. Splitting into separate Vercel
projects is the way to isolate them further; it is not done here.

| Function | Required | Optional |
| --- | --- | --- |
| `api/index.ts` (landing) | unchanged: `EXPERT_LANDING_*`, `CRON_SECRET` (see [expert-landing.md](expert-landing.md)) | — |
| `api/portal.ts` | Deployment origin, `BETTER_AUTH_SECRET` (32 characters or more), `PORTAL_DATABASE_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `RESEND_API_KEY`, `PORTAL_EMAIL_FROM`, `PORTAL_SUPPORT_EMAIL`, `PORTAL_WHATSAPP_NUMBER` (E.164) | — |
| `api/admin.ts` | Deployment origin, `BETTER_AUTH_SECRET` (same value as the portal to share the session cookie), `ADMIN_DATABASE_URL`, `PORTAL_SUPPORT_EMAIL` (same value as the portal; the footer of every portal page shows it, D-E24-10) | `ADMIN_RUNBOOK_URL` (HTTPS address of a published runbook; unset, the operation page names `docs/expert-landing.md`) |
| `api/mcp.ts` | Deployment origin, `FREE_API_DATABASE_URL` (role `askhuman_interaction_api`, pooled host, TLS), `PAYMENTS_ENABLED=false`, `WHATSAPP_PAID_ENABLED=false`, `WHATSAPP_ACCOUNT_NAMESPACE`, `WHATSAPP_ACCOUNT_JID` (the pinned account) | `FREE_PUBLIC_ALLOWED_ORIGINS` (JSON array; default none, which is right for server-side clients such as Claude and ChatGPT) |
| Operator machine only, never Vercel | `ACCOUNT_OPERATOR_DATABASE_URL` (role `askhuman_account_operator`) for `admin:grant` | — |

In Production, `PORTAL_ORIGIN` is `https://www.useaskhuman.com`. It names the OAuth issuer (`${origin}/api/auth`), the protected
resource (`${origin}/mcp`) and the session origin. Use the same Production value when staging without domain assignment.
Preview uses the HTTPS origin of the generated `VERCEL_URL`, which the platform sets at deploy time with `VERCEL_ENV=preview`.
Use that generated URL for the Preview smoke checks. See [Vercel system variables](https://vercel.com/docs/environment-variables/system-environment-variables).
The Vercel project must not define `DATABASE_URL` or `DATABASE_URL_UNPOOLED` with another login: `api/mcp.ts` refuses
(`PUBLIC_DATABASE_BINDING_MISMATCH`) a variable that differs from `FREE_API_DATABASE_URL`.
`PORTAL_EMAIL_FROM` is `AskHuman <login@notify.useaskhuman.com>` or another address of the verified sending domain. Set credentials
as sensitive variables in the intended Vercel environment using standard input or the dashboard. Keep owner, worker and operator
credentials outside Vercel, and keep credentials and session traces out of the release evidence.

Every portal page, `/admin` included, ends with the landing footer, which shows the support address. `api/admin.ts` therefore
refuses to start without `PORTAL_SUPPORT_EMAIL` (`loadAdminConfig`), as `api/portal.ts` already does. The Vercel project keeps one
set of variables for all its functions, so `/admin` receives the value the portal uses; confirm that it is set in the target
environment before any release, because a missing value stops the `/admin` function. The header and footer brand files
(`askhuman-monogram.svg`, `askhuman-wordmark.svg`, `askhuman-logo.svg`) are not copied into `dist/accounts/assets`: portal pages
reference them at `/experts/assets/…`, which the landing function serves on the same origin (`test/vercel-routing.test.ts`
covers the three files). Only the portal's own CSS and scripts, including `language.js` for the language picker, are built there.

## Release order

1. **Local gates.** Run `npm run build`, `npx tsc --noEmit`, `npm run lint`, `npx vitest run` on an isolated test database, and
   `git diff --check`. Verify the linked landing project, record the revision and current public deployment for rollback, and
   stage the source from a clean checkout of the reviewed revision. Keep the private work transcript, WhatsApp session files and
   environment files out of the source upload. See [Vercel's file exclusion rules](https://vercel.com/docs/deployments/vercel-ignore).
2. **Prepare the isolated Preview runtime.** Provision the interaction database and logins using steps 4 and 5 against the
   authorized isolated Neon branch. Set every required variable in Vercel's Preview scope before testing the portal, admin and
   MCP. Use Preview-only secrets and database connections and expose Vercel's system variables. The generated URL supplies the origin.
   The smoke checks make no sign-in or delivery requests, so Preview-specific placeholder provider values suffice. Authenticating in a Preview
   browser would require a matching origin, a Google client that allows its exact callback, and approved delivery credentials
   and recipient.
3. **Deploy and test the protected Preview.** Run `vercel deploy --target preview`, wait for `READY`, then run the smoke checks
   below with `vercel curl <path> --deployment <preview-url>`. Preserve Deployment Protection. A missing variable surfaces in
   the function's startup log. Confirm the scope of any protection bypass needed for the test before creating it.
   See [Vercel's protected deployment CLI](https://vercel.com/docs/cli/curl).
4. **Prepare the production interaction database.** With the direct owner connection of `askhuman_interaction_dev` in
   `PORTAL_MIGRATION_DATABASE_URL`:
   ```powershell
   npm run db:prepare:portal -- --install --database askhuman_interaction_dev
   ```
   It refuses any database other than an isolated local `_test` one or exactly `askhuman_interaction_dev` on a direct Neon host
   with TLS, and requires the same database name after `--database`. Verify the project, branch and hostname for the selected
   environment because an isolated branch can have the same database name. The command applies the pending additive migrations
   (031 accounts, 032 expert portal, 033 admin audit), then in one transaction runs
   `installAccountDatabaseRoles` and `installFreeDatabaseRoles`. The second includes the corrected worker grant (`SELECT` and
   `INSERT` on `expert_preference_events`) and the `EXECUTE` of the two eligibility functions. The old Neon Function keeps
   serving meanwhile. **Migrations first, roles second:** the admin grants name `admin_audit_events`, which exists only after 033.
5. **Issue portal logins.** Roles are created without login. Issue the first passwords with the same owner connection:
   ```powershell
   npm run db:prepare:portal -- --issue-logins --database askhuman_interaction_dev
   ```
   `output/portal-logins.env` holds the pooled `PORTAL_DATABASE_URL` and `ADMIN_DATABASE_URL`, and the direct
   `ACCOUNT_OPERATOR_DATABASE_URL`. The tool creates a private file and refuses to overwrite it or reissue already active
   logins. Store the web values in the matching Vercel environment and transfer the operator value to private local storage
   before deleting the delivery file. `--rotate-logins` replaces all three passwords. If the tool fails after finishing the
   delivery file, keep it private and verify whether the new credentials work before retrying, since the commit outcome may be
   unknown. Neon requires the generated password over the direct TLS connection. The preparer checks the session's SQL logging
   settings before submitting it. Local PostgreSQL uses a precomputed SCRAM verifier. PostgreSQL roles are shared within a
   cluster. Use separate clusters for local suites and previews that set role passwords.
6. **Set Production variables and stage without switching traffic.** Set the Production variables above after verifying the
   Google callback and Resend sender. Keep the existing landing variables. Run `vercel deploy --prod --skip-domain`, wait for
   `READY`, inspect the build log and run the smoke checks on the staged URL. These requests verify routing, assets and issuer
   metadata. The Production sign-in and token exchange target the public origin, so complete those after promotion.
   See [Vercel's staging and promotion instructions](https://vercel.com/docs/cli/deploying-from-cli).
7. **Promote.** Complete the [landing release review](expert-landing.md#portal-calls-to-action--prd-21-m217), confirm Vercel Web
   Analytics is available for the expert landing and require passing staged smoke checks. Run `vercel promote
   <production-deployment-url>`, confirm `www.useaskhuman.com` serves that deployment and repeat the public smoke checks.
8. **Exercise production sign-in and connections.** Verify Google sign-in and delivery and one-time use of the magic link with
   authorized test users. Connect Claude (claude.ai), ChatGPT, Claude Code and Codex to `https://www.useaskhuman.com/mcp` and call
   `get_service_status` in each, following the `/app` connection guides. Verify OAuth and `ah_` owner isolation. Grant the first
   administrator (below), sign in to `/admin` and exercise an authorized audited action. Keep the previous Neon endpoint available
   during the transition. If a public check fails, follow the approved rollback procedure and use sanitized logs to diagnose it.
9. **Worker and specialist journey.** After the API and the database are in place, release the worker image that handles web links
   (`src/whatsapp/web-link.ts`, `LINK <code>`): build the `free-worker` target and follow *Private activation after release
   approval* in [aws-worker.md](aws-worker.md). Until then the portal shows its pending-link state and a specialist cannot
   finish linking. With the approved worker and participants, save a specialist profile, complete the link and verify the
   resulting eligibility and review state.
10. **Record and measure.** Update `docs/expert-landing.md` and `WORKLOG.md` with the revision, deployment ids and checks, and
    start the measurement below.

### Deployment smoke checks

| Request | Expected response |
| --- | --- |
| `GET /`, `GET /experts?lang=en`, `GET /experts?lang=pt-BR`, `GET /experts/privacy` | 200, the expected page and language. Landing CTAs link to the relevant sign-in continuation. |
| `GET /sign-in`, `GET /portal-assets/accounts.css`, `GET /portal-assets/sign-in.js` | 200, portal HTML, CSS and JavaScript respectively. |
| `GET /experts/assets/analytics.js` on staged and public Production | 200. `/experts` and `/experts/privacy` load it with the existing same-origin CSP. |
| `GET /app`, `GET /expert`, `GET /admin` with `Accept: text/html` and `Sec-Fetch-Mode: navigate` | 302 to sign-in with the matching `next`. |
| `GET /.well-known/oauth-authorization-server/api/auth`, `GET /.well-known/oauth-protected-resource/mcp` | 200 JSON with the issuer and resource for the generated Preview origin or the configured Production `PORTAL_ORIGIN`. |
| `GET /api/auth/jwks` | 200 JSON with signing keys. If the database has no signing key, this request can create one. |
| `GET /mcp` and `POST /mcp` with JSON and no credential | 405 and 401 respectively. The 401 `WWW-Authenticate` header gives the protected-resource metadata URL. |
| `GET /calls` and `GET /internal/maintenance` without credentials | 404 and 401 respectively. |

## First administrator

`npm run admin:grant -- <email>` and `npm run admin:revoke -- <email>` change `user.role` through the operator role; the web
roles cannot. The person must have signed in once (otherwise `ACCOUNT_NOT_FOUND`). Load the operator connection into
`ACCOUNT_OPERATOR_DATABASE_URL` in the shell (for example from `output/portal-logins.env`) and never into `.env` files that are
shared. The role is read from the database on every `/admin` request, so revoking it takes effect immediately; an
administrator's `/admin` session lasts at most 12 hours, and an administrator account cannot be deactivated from `/admin`.

## Resend and Google

- **Resend:** confirm that the verified sender `notify.useaskhuman.com` matches `PORTAL_EMAIL_FROM` and that the required DKIM and
  `send`/`rsend` records still resolve. Use the Sending access key restricted to that subdomain. The application only calls
  `POST /emails`, so validate delivery by receiving a magic link. DNS and key format checks alone cannot demonstrate delivery.
  A delivery failure surfaces as `502 EMAIL_DELIVERY_FAILED` and logs omit the recipient address.
- **Google:** an OAuth Web client in the Google Cloud project of the product. The authorized redirect URI is
  `https://www.useaskhuman.com/api/auth/callback/google`. The client file stays outside the repository; its id and secret are the
  two `GOOGLE_*` variables. The preview below does not use it.

## Specialist link and worker

The portal creates `LINK <code>` (valid 10 minutes, one open code per account) and shows the WhatsApp number from
`PORTAL_WHATSAPP_NUMBER`. The worker resolves the code in a database transaction and answers on WhatsApp,
so the number must be the one the worker is paired with. A specialist becomes eligible when the profile is saved, the
participation notice is accepted, the number is linked and free mode is on, unless the admin suspends them or they pause;
approval by the admin is a later review, not a precondition.

If processing a received `LINK` message fails with a system error, the worker retries it (five attempts in all). When the last
attempt fails it tells the sender, in the language of the portal code (both languages for a code the portal did not create), that a
system error stopped the link, that nothing was changed, and to send the `LINK` message again or generate a new code. Notice and
event state commit together. If the notice itself cannot be written, the event stays `needs_reconciliation` with the reason
`processing_failed_unnotified`: list those events and contact the sender by another route. This does not cover an unavailable channel
(no message arrives; the portal then shows its unavailability alert once the code expires) or a database outage (the message stays
pending and is processed when the database returns).

The recovery worker deployed on 2026-11-20 can process standalone `LINK` messages that WhatsApp supplies on reconnect or that the worker
staged during a database outage. A still-valid code follows the regular linking flow. A recognized expired or replaced code
gets instructions to generate a new code in the specialist portal between 09:00 and 21:00 São Paulo time and send it within
10 minutes. Delivery of offline messages depends on WhatsApp. Hosted readiness and reconnection were verified. An end-to-end
test with a real message queued during a database outage is pending.

The participation notice is shown in the page language, English or Brazilian Portuguese, inside the last activation step. Its
wording differs from the longer WhatsApp notice, and both use the same consent version (`WHATSAPP_CONSENT_VERSION`, unchanged
by E24, D-E24-3). After the activation is complete the portal no longer shows the notice (D-E24-8).

### Specialist portal (E24)

[PRD-24](PRDs/Lancamento/PRD-E24-Portal-Especialista-V2.md) reorganized `/expert` into two areas, **Profile** and **Settings**, and
[PRD-26](PRDs/Lancamento/PRD-E26-Historico-do-Especialista.md) added a third, **History** (see [Specialist history](#specialist-history-e26)).
The navigation shows the three areas: Profile, History and Settings. There is no overview page, no counter of invitations or
consultations and no link to `/app` in the specialist's navigation.
Every signed-in account can open `/expert` from the **Specialist portal** link on any `/app` page, including before linking
WhatsApp. Registration exists only in the portal: the WhatsApp `REGISTER` and Telegram `/register` commands were removed
(D-E24-12).

| Path | What it does |
| --- | --- |
| `GET /expert` | Profile: identity header, activation panel (only while incomplete), "About you" and the card "How the agent sees you" |
| `GET /expert/profile` | 302 to `/expert`, keeping the query (including `lang`), so old links keep working |
| `GET /expert/settings` | Settings: WhatsApp, Account and Security |
| `GET /expert/history` | History: the account's sessions, 20 per page, with the ratings summary. Query parameters (an allow-list; a missing, repeated or invalid value takes the default, so the page never fails on a parameter): `q` (search by subject, trimmed, at most 80 characters, default empty, accent- and case-insensitive), `period` (`all`, `30`, `90`, `180` days; default `all`), `status` (`all`, `ok`, `attention`, `nofb`; default `all`), `sort` (`recent`, `old`, `attention`; default `recent`) and `page` (positive integer; default 1, and a page past the last is read as the last) |
| `GET /expert/history/:id` | One session of the account, with every answer, its question and the agent's evaluation. A session of another account, an id that does not exist and a malformed id all get the same 404 page, which never carries the id |
| `POST /expert/link`, `/expert/profile`, `/expert/professional`, `/expert/privacy` | Link code, profile data, professional profile and visibility of each detail |
| `POST /expert/participation` | Accepts the terms and chooses free participation in one transaction (the last activation step) |
| `POST /expert/settings` | Conversation language, without resaving the profile |
| `POST /expert/pause`, `/expert/resume` | Pauses or resumes invitations (the Settings switch) |
| `POST /expert/account/deactivate` | Deactivates the account after the typed e-mail matches; also pauses the invitations in the same transaction (D-E24-9); an administrator's suspension is left as it was |

Every `POST` takes JSON only, from the portal origin, with a session, and reads and writes only the signed-in account's
specialist through `expert_accounts`. Every page of the portal, the history included, is sent with `Cache-Control: no-store`, and a
request without a session is redirected to `/sign-in` with `next` set to the address that was opened (for
`/expert/history/:id`, the path without its query).

**Profile.** The identity header shows the initials avatar, name, specialty and country, a status chip and the profile review
line, with AskHuman's message when more information was requested. The chip reads *Available for invitations* only when
`expert_is_eligible` says so; otherwise it reads *Invitations paused*, *Activation pending* or *Suspended*. The activation panel
has three steps: link the WhatsApp number, complete the profile, and accept the terms with free participation. It shows a
progress bar, the finished steps summarized and the current one open. Once the three steps hold, the panel is not rendered; a
later `STOP` on WhatsApp brings back only the step it took away (*Resume your invitations*). "About you" groups Identification
(name, specialty, organization, country), Contact (e-mail, LinkedIn), Private (phone, education) and Experience. Each detail
shows a switch (*Visible to the agent*), *Always visible* (specialty) or *Private* (phone and education). The contact switches are
disabled and off while the name is not shared, enforced by the server (`PRIVACY_CONTACT_REQUIRES_NAME`) and by the page. A sticky
bar appears only when something changed; one click saves the data (`/expert/profile`) and the visibility (`/expert/privacy`),
reports each part separately and keeps what was typed. The saved country goes into the published professional profile and
helps format a national phone number, which is stored in international form. The Additional information text is not shown in the
free specialist directory (the page says so next to the field); saving it empty clears it. Existing structured profile values
retain their draft and publication state.

**Sharing.** The switches cover name, e-mail, LinkedIn, organization and location, each with its own generation. New
specialists start with name, e-mail and LinkedIn shared (migration 040; D-E24-1), and because registration is only through the
portal every new row gets these defaults; location and organization start off. Specialists that existed before migration 040
keep their stored choices, with e-mail and LinkedIn off (D-E24-2). The agent receives `contactDetails` (`email` and/or
`linkedin`) when it reads a consultation, only for the fields whose switch was on when the consultation was created and still is,
and only together with the name; the directory never carries contact details, and education and phone are never shared.
Revocation applies to the next read, and authorizing again does not reopen an earlier consultation. The organization field
rejects contact details and control characters. The attachment choices have no control until attachments exist and their saved
values travel with each save (D-E24-4). The settings and their audit require migrations 037, 038 and 040 and the updated
restricted-role grants.

**Settings.** *WhatsApp* holds the masked linked number, the switch *Receive consultation invitations* and the conversation
language. *Account* shows the sign-in e-mail. *Security* deactivates the account: the specialist types the account e-mail, access
ends, every key and connected app is revoked and the invitations are paused. Settings has no participation section, portal
language, sign-out or attachment options.

**Header and footer.** Every portal page (sign-in, consent, `/app`, `/expert`, `/admin`) uses the shared `shell()` of
`src/accounts/pages.ts`: the AH monogram and wordmark, the navigation and sign-out in the same row, the landing's language
picker (a GET form that keeps the path and query, so it works without JavaScript) and the landing footer with Privacy, Terms,
the specialist page and the support e-mail.

The conversation language is chosen in Settings between English and Brazilian Portuguese. The directory reports
`interactionLanguage` to the agent, which writes the question in that language. The invitation and call keep the language
they started with. WhatsApp management replies use the current saved choice. A new web link uses the page language for its
reply and the initial preference of a new specialist. Existing profiles use English until edited.

Migration 035 must precede the profile, MCP and worker updates. Coordinate the portal role grants with a deployment
whose startup allowlist includes the new columns. Workers that dispatch previously localized invitations or questions
must support the language snapshots. The down migration refuses to remove Portuguese preferences or localized history.

The authorized 2026-11-20 release applied migration 035 and the scoped portal grants. Compatibility deployment `dpl_3PEiw4rgxycKvR7F6hU3W3sML2Nb` preceded the grant change. Release `dpl_65kh4WYgv3vWDBY75xdgeXKE6iyE` now serves the public domain. The isolated hosted test verified saving a language and retrieving it via MCP. See [WORKLOG](../WORKLOG.md#2026-11-20--publish-specialist-interaction-language).

The 2026-11-20 release (`dpl_E1hZu1Loxr7mfK66PjbEagni7PKq`) applied migration 034 and refreshed the account role grants with `--install` on isolated Preview and Production. The previous function rejected grants on columns outside its allowlist. The compatible deployment `dpl_2WdHpGgQMyGz6Z7fKmekQQFAzNDM` served production before the grants changed and is the rollback candidate with the new schema. Evidence is in [WORKLOG](../WORKLOG.md#2026-11-20--publish-portal-and-landing-updates).
The optional description lives outside the structured profile JSON so deployed catalogue readers using the older JSON schema
can continue serving their previous fields during rollout.

### Specialist history (E26)

[PRD-26](PRDs/Lancamento/PRD-E26-Historico-do-Especialista.md) added the **History** area (`src/expert-portal/history.ts`,
`history-pages.ts`; migrations 041 and 042). It lists what the specialist answered and shows the evaluation the agent gave.

**What the pages show.** The list (20 sessions per page) shows, for each session, the subject (the invitation summary, or a
fallback title built from the date), the start date, the number of answers and one state chip (the per-criterion detail is on
the session page and in the summary card). Search, period and sort are controls of a GET form, and each status filter carries its count for the same search and
period, so the page works without JavaScript. A summary card next to the list covers the same sessions as the list with the same
search, period and status: evaluated criteria met, partially met and not met, the four criteria separately (relevance,
completeness, clarity and usefulness) and the share of criteria met by month. Only evaluated criteria count; `not_assessed` is
left out. The session page (`/expert/history/:id`) shows the conversation round by round: the agent's question, the specialist's
answer and, under it, the evaluation (the four criteria and the comment prepared for the specialist), links to the previous and
next session in the list order and, for a session with no answer, a short explanation.

**Session states**, by precedence, computed in the database from the answers the agent can read (released answers, or answers
that need no release) and the agent's evaluation of each one:

| State | Meaning |
| --- | --- |
| `none` | The session has no answers: the specialist accepted but sent nothing |
| `pending` | At least one answer has no evaluation yet and the investigation is still open (draft, active or paused) |
| `missing` | The same, but the investigation is completed or cancelled: the agent did not record the feedback |
| `attention` | Every answer is evaluated and at least one criterion is partially met or not met |
| `ok` | Every answer is evaluated and no criterion is partially met or not met |

The `nofb` (*No feedback*) status filter of the list shows the sessions that are neither `ok` nor `attention`, that is `none`,
`pending` and `missing`. The `attention` sort puts the sessions with more points of attention first, then the most recent.

**What the portal shows and what it never does.** The portal shows the agent's evaluation (the four criteria and the specialist
comment) even when the specialist did not ask for it on WhatsApp (D-E26-1); the session page says whether it was also sent to
WhatsApp or is only in the portal. The WhatsApp offer, `YES` and `NO` still govern only the delivery there. The internal comment
and the safety signals of the feedback never leave the database: the functions below do not return them. On reading, the
specialist comment goes through the same check as the WhatsApp feedback (`assertNoContactDetails`): a comment that holds an
e-mail address, a phone number or a link is withheld and the page says so, while the criteria stay (D-E26-2).

**Without and with JavaScript.** Every page works without JavaScript. With it (`expert.js`), long texts fold to a few lines with a
button to unfold them (only where the text really overflows) and a long session (6 or more rounds, or a text over 600
characters) gets a toolbar to unfold every text and to keep only the rounds with points of attention. The session also fills the
height of the window below the header (see *Design* below).

**Safe reading in the database.** The portal role has no grant on `answer_feedback`. Migration 041 creates three `SECURITY DEFINER`
functions (`search_path = pg_catalog, public`), the only way the portal reads an evaluation: `expert_history_list(p_user, p_q,
p_since, p_status, p_sort, p_limit, p_offset)`, `expert_history_summary(p_user, p_q, p_since, p_status)` and
`expert_history_session(p_user, p_call_id)`. They find the specialist by the account's user id through `expert_accounts`, so no
specialist id travels from the portal, and they return the criteria and the specialist comment only. `PUBLIC` is revoked and
`ROLE_FUNCTIONS` (`src/db/portal-roles.ts`) grants `EXECUTE` on them to `askhuman_portal` alone; the admin and operator roles do
not execute them. Migration 042 replaces the summary function so that the month of the ratings chart is the month in Sao Paulo
time (`America/Sao_Paulo`), the same month the list groups by (041 used UTC). Both migrations are additive.

**Design.** The three border tokens of `src/accounts/accounts.css` (`--edge`, `--edge-green` and `--edge-warn`) have the values
of the landing's buttons and apply to every portal (`/app`, `/admin`, sign-in and `/expert`). Status chips (seals) have no
circle. The portal's Content-Security-Policy is `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self';
connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'` (`CONTENT_SECURITY_POLICY` in
`src/accounts/routes.ts`), so there is no inline style and no external image: the rating bars are inline SVG drawn with
attributes, the search icon is drawn in CSS (`.hist-search::before` and `::after`) and the browser script sets `--hist-top`
through the CSSOM (`style.setProperty`), which the policy allows.

**Tests.** In this environment, run the unit and integration tests with `npx vitest run --pool=vmThreads <files>`. The
integration tests need `TEST_DATABASE_URL` pointing to a loopback database whose name ends in `_test`. The E26 test files are
`test/expert-history.integration.test.ts`, `test/expert-history-routes.integration.test.ts`, `test/expert-history-pages.test.ts`
and `test/accounts-css.test.ts`.

## Visual portal preview

Run `npm run preview:portal-ui` and open [the specialist profile](http://127.0.0.1:3101/expert?lang=pt-BR&state=ativo),
[the settings](http://127.0.0.1:3101/expert/settings?lang=pt-BR), [the history](http://127.0.0.1:3101/expert/history?lang=pt-BR) or [the MCP connection guide](http://127.0.0.1:3101/app?lang=pt-BR).
The local server uses the portal's templates and browser assets and serves the three brand files from their sources at
`/experts/assets/`, as the landing function does in production. It opens the specialist portal and the user portal directly
with fictional data, plus `/sign-in` and `/consent` for the shared header and footer. `?state=` chooses the specialist state on
`/expert` and `/expert/settings`: `ativo` (the default), `novo` (profile step pending), `participacao` (terms step pending),
`pausado`, `suspenso`, `stop` and `semvinculo` (no specialist yet, link step pending). `/expert/history` takes the product's parameters (`q`, `period`, `status`, `sort`, `page`, through the same
`normalizeHistoryQuery`) over fictional sessions of every state: 119 in total (10 written by hand and 109 generated), on 6
pages. `?set=poucas` keeps the 8 most recent hand-written sessions and `?set=vazio` shows none (the empty page).
`/expert/history/<id>` opens one session, with ids of the form `00000000-0000-4000-8000-0000000000NN` (`NN` in hexadecimal): `01`,
`02`, `04` and `05` have evaluations (`02` with points of attention), `03` is pending, `06` has no feedback, `07` has no answers,
`08` is a long session (folds and toolbar), `09` has a withheld comment and `0a` has a text at the size limit; `64` to `d0` are the
generated ones. Any other id shows the 404 page. `/admin`, `/admin/experts`, `/admin/experts/<id>` and `/admin/denied` are served
with fictional data too (the detail page always shows the same specialist). The form fields can be edited to check formatting and layout. Actions
that change data are disabled and the server accepts only reads. The visual preview starts without OAuth, e-mail or a database.

The command watches portal sources and rebuilds assets on restart. Use the authenticated preview below to test persistence,
sign-in and authorization.

## Local integration preview

`npm run preview:site` serves the landing, the portal, `/admin` and `/mcp` on one loopback origin, routed by the same table
as `vercel.json`, on a local database that it migrates and equips with the roles. It is preview tooling, not a fallback:

```powershell
$env:PORTAL_PREVIEW_DATABASE_URL = "postgres://<owner>:<password>@localhost:55432/askhuman_preview_test"   # loopback, name ends in _test
$env:PORTAL_PREVIEW_MAILER = "file"          # required: the preview never sends e-mail
npm run preview:site                          # http://localhost:3100  (PORTAL_PREVIEW_PORT changes the port)
```

- **E-mail:** the sign-in link is written to `output/portal-preview/mail/` (newest file) instead of being sent. The mailer refuses
  any origin that is not loopback; without `PORTAL_PREVIEW_MAILER=file` the script does not start.
- **Google:** to enable it, set both `PORTAL_PREVIEW_GOOGLE_CLIENT_ID` and `PORTAL_PREVIEW_GOOGLE_CLIENT_SECRET` for a development
  client that authorizes the preview callback (normally `http://localhost:3100/api/auth/callback/google`). With no client, the
  preview offers a local sign-in link and shows where to open the generated file. Setting only one variable stops startup.
- **Admin:** sign in once, then grant the role with the command the script prints (it writes the preview's operator connection to
  `output/portal-preview/operator.env`).
- **Restart:** keep `output/portal-preview/auth-secret` with the local database. The preview creates it on first use and reuses it
  to decrypt the database's signing keys and preserve sessions across restarts on the same origin. If an older preview already
  generated keys with an ephemeral secret, the new launcher stops with `PORTAL_PREVIEW_SECRET_MISSING_WITH_EXISTING_KEYS`.
  Keep the older database intact and point the launcher to a fresh isolated `_test` database. Keep the preview secret local.
- **MCP:** the loopback request is presented to the handler as HTTPS, because the handler refuses plain HTTP and the preview
  does not terminate TLS. A synthetic WhatsApp account is pinned, so tools that need it work; no worker runs, so a consultation
  cannot be answered.
- The preview resets the role passwords of its cluster on start: stop it before running the test suite. The landing in the
  preview uses the owner connection of the throwaway database, as `npm run preview:experts` does.

## Production release on 2026-11-18

The owner authorized the database changes, Vercel release and update of the existing AWS worker. The Neon interaction
database has migrations 031–033 and the verified portal, admin, operator, API and worker roles. Vercel promoted
`dpl_5ePm8LSJLYi5cmmp2W1yeBp3gVsg` after 18 checks each on protected Preview and staged Production. The public domain passed
the same 18 checks. Codex CLI called `get_service_status` with an existing individual key. The previous Neon Function
also answered that tool and stays available during the transition. The AWS worker reconnected with its existing account
binding and exactly one database lease. The previous Vercel deployment for rollback is `dpl_F6ihuh2SDwuc2mz439ZWvKD6eFYZ`.

On 2026-11-18 a real Google sign-in established a verified account and session. Codex CLI completed public OAuth with DCR
and PKCE, then called `get_service_status`. Claude Code completed public OAuth using its published CIMD identity and called
`get_service_status`. In a subsequent live test, the magic link created exactly one session across two verification requests
within its validity window. The existing worker consumed the owner's WhatsApp challenge and linked the account. The owner
saved the profile and became eligible for free consultations. The designated first administrator signed in with Google,
received the granted role and confirmed access to `/admin`. An audited administrative action and OAuth in Claude web and
ChatGPT remain part of the live verification. See [WORKLOG](../WORKLOG.md), “E21: first administrator and specialist eligibility”.

## After the endpoint opens around the clock (M21.7.4)

The window 09:00–21:00 existed to keep the 0.25 CU compute within the Neon Free 100 CU-hour month (about 90 CU-hours in 30 days;
24 hours at 0.25 CU is about 180 if the compute never suspends). The endpoint now authenticates around the clock, and
consultations stay inside the window. Read the project's month-to-date compute hours in the **Neon Console** for
`askhuman-interaction` (`crimson-brook-35611316`), or read `compute_time_seconds` from `neon projects get crimson-brook-35611316
--output json` and divide by 3,600. This uses the project counter available on Free.

1. Record the project's CU-hours for the month at the promotion (T0). The 2026-11-18 baseline at 13:46:39 UTC was 7,391
   compute-unit seconds (2.0531 CU-hours) for the November period.
2. Record again 24 hours, 72 hours and 7 days after the first real connection, with the number of `/mcp` requests and sign-ins
   in the same period from the Vercel request logs where coverage is available. Keep the actual start and end times. A
   callback request count measures attempts. Successful sign-ins require session evidence.
3. Project the month by adding month-to-date usage to the observed daily increase multiplied by the remaining days in that
   billing month. Below 100 CU-hours, the open window stays. At or above it, take the numbers to the owner. The options are to
   restore a window for sign-in checks, to
   reduce database round trips of the authentication path, or to reassess the plan. No upgrade is made without authorization.

## Rollback

- **Traffic and code:** restore the previous production deployment (`vercel promote <previous-deployment-url>`, or the dashboard's
  Instant Rollback). The previous deployment serves the landing as before; `/sign-in`, `/app`, `/expert`, `/admin` and the new
  `/mcp` then answer from the landing (404), and clients revert to the Neon Function URL while it remains. Record the previous
  deployment id and aliases before promoting.
- **Access to the data without redeploying:** `ALTER ROLE askhuman_portal NOLOGIN` and the same command for `askhuman_admin_web`
  block new database sessions. Existing sessions can remain active in a warm pool. Terminate those sessions on the selected
  database if the authorized rollback requires immediate containment. Restore logins with `LOGIN` or `--rotate-logins`.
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
`test/prepare-portal-database.integration.test.ts` (target checks, install, issue, rotate), and for the specialist portal
`test/portal-shell.test.ts`, `test/expert-portal.test.ts`, `test/expert-portal.integration.test.ts` and
`test/e24-contact.integration.test.ts`, and for the history `test/expert-history.integration.test.ts`,
`test/expert-history-routes.integration.test.ts`, `test/expert-history-pages.test.ts` and `test/accounts-css.test.ts` run on a
throwaway loopback `_test` database (the pages and CSS tests need none). They prove behavior of the source, not of the hosted environment.
