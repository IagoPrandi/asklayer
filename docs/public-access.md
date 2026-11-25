# Individual public MCP access — PRD-20 M4 and PRD-21

The first free connection API is deployed and externally verified on
`interaction-dev`, deployment 2 (`nodejs24`, completed), on 2026-11-15. This updates
the existing Free Ohio Function and preserves the reserved `main` database and
landing. The user explicitly requested external availability. The compatible
worker was recreated after explicit AWS login renewal approval. It connected to the
same WhatsApp account and passed readiness 200, policy and singleton lease checks.
The user then chose to remove the instance and disk after validation. The updated
session was backed up/restored privately, and the worker was stopped before teardown.
The API remains available; WhatsApp registration/consultations require reactivation.

33 hosted checks passed with two real SDK clients: current policy, financial-tool
absence, context, investigation creation/idempotency/activation/read, ownership,
credential rotation/revocation and HTTP controls. Exact synthetic fixtures were
removed; the original personal owner/key remains. There are no registered experts,
calls, messages or escrows. Deployment 1 and its 35/103 checks below are historical.

The authenticated MCP endpoint is:
`https://br-spring-shape-bdymwa4p-askhuman.compute.c-8.us-east-2.aws.neon.tech/mcp`.
GET in a browser returns 405; connect with a supported MCP client.

## Connecting through OAuth and the portal — PRD-21

The public AskHuman address is `https://www.useaskhuman.com/mcp`. The Vercel function `api/mcp.ts` accepts OAuth and
individual keys. The owner authorized the release promoted on 2026-11-18. The previous Neon Function still accepts existing
keys during the transition. The sections below retain its historical release and endpoint contract. Production verification
and the remaining client checks are recorded in [portals.md](portals.md).

| Client | How it connects |
| --- | --- |
| Claude (claude.ai and Desktop) | **Add AskHuman to Claude** in `/app` opens the custom connector dialog with its name and address filled in. Review it and sign in to AskHuman. Manual setup is available in the guide. [Install links](https://claude.com/docs/connectors/building/directory-vs-custom#share-an-install-link) |
| ChatGPT | Enable developer mode, create a custom app using the address and OAuth in Settings → Apps, and sign in during Scan Tools. Availability depends on the plan and workspace permissions. [Custom app setup](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |
| Claude Code | `claude mcp add --transport http askhuman https://www.useaskhuman.com/mcp`, then authenticate inside Claude Code |
| Codex CLI | `codex mcp add askhuman --url https://www.useaskhuman.com/mcp` adds the server and starts OAuth in the browser. Use `codex mcp login askhuman` to retry an interrupted sign-in. |

The portal shows a guide for the selected client at `/app` in English and Brazilian Portuguese. A person signs in at
`/sign-in` with Google or a single-use e-mail link valid for 10 minutes. **Connected apps** (`/app/apps`) lists OAuth
connections and allows revocation. Activity and deactivation are also available from the portal.
For scripts that authenticate with a bearer token, **Account → Manage API keys for scripts** opens `/app/keys`.
An account can have up to five active keys. Each lasts 30 days and is shown once. The server stores its digest.
Specialists join at `/expert` and the administrator regulates at `/admin` ([portals.md](portals.md)).

**OAuth contract.** Authorization code with PKCE `S256`; clients enter by dynamic registration (`/api/auth/oauth2/register`) or a
client metadata document; no client credentials grant and no client management by a signed-in person. Metadata:
`/.well-known/oauth-authorization-server/api/auth` (issuer `https://www.useaskhuman.com/api/auth`) and
`/.well-known/oauth-protected-resource/mcp`; a request without a credential answers 401 with `resource_metadata`. The access token
is a JWT (`typ: at+jwt`) for the audience `https://www.useaskhuman.com/mcp` carrying `azp`, valid 15 minutes; refresh tokens renew
it. Revoking an app deletes the consent and its tokens, so no new access token is issued; a token already issued works until
its expiry (at most 15 minutes). Deactivating the account stops `/mcp` at once. The OAuth endpoints limit registrations to 30 and
token requests to 120 per minute per address.

**Identity and limits.** The token's subject resolves to the same MCP owner as an `ah_` key, so the ownership isolation of this
document is unchanged. Request limits are those of the table below, with one credential bucket per person and connected
application for OAuth. `ah_` keys keep working on the new address (created in the portal, or by the operator CLI; operator
issuance revokes every active key of that owner, portal keys included).
The Vercel ingress limits the JSON body to 16 KiB. Free MCP tool arguments can contain up to 2,048 object properties and
array elements combined.

**Hours.** On the new address connecting is always possible: `initialize`, `tools/list` and `get_service_status` answer around the
clock, and `get_service_status` reports `withinOperatingHours`. Consultation tools answer `OUTSIDE_OPERATING_HOURS` outside
09:00–21:00 America/Sao_Paulo. The "Hours" row below describes the Neon Function, which stays closed outside the window.

## Identity and delivery

The initial client is Codex over stateless Streamable HTTP. Use one individual
opaque bearer credential, not OAuth and not a shared product key. The format is
`ah_` plus 32 random bytes encoded as base64url. Expiry is 30 days, using the
database clock. Only its SHA-256 digest is stored. A separate random private
domain capability maps every credential for the same owner to the existing
investigation ownership contract; the public bearer is never used as that
capability. Clients cannot choose owners or claim existing/legacy data.

Migration 030 adds owners, credentials and request counters. The Function's API
role can read identity records but cannot issue, rotate, revoke or rebind them.
The worker has no identity-table access. `askhuman_identity_operator` has only
identity administration privileges, without product-table/DDL access. Its direct
connection in `FREE_IDENTITY_DATABASE_URL` stays outside the Function.

Migration 030/grants/operator issuance were applied and verified only on
`askhuman_interaction_dev`. After the scoped hosted fixtures were removed,
one individual credential was issued for the user and delivered locally outside
the checkout, with owner-only Windows ACLs. It was verified against the hosted
status tool. No token is printed in this document, logs or command arguments.

For a **new isolated** development/test database, `db:prepare:free` also creates
the operator login and writes its connection to the exclusively created private
environment file. For an **existing M2** environment, stop serving API traffic,
set the explicit direct owner connection `FREE_MIGRATION_DATABASE_URL`, then run:

```powershell
npm run db:prepare:public -- --issue-operator
```

This command accepts only `askhuman_interaction_dev`/`askhuman_interaction_test`,
requires migration 029, applies migrations without seed and reconciles service
grants. The new operator login is delivered to ignored
`output/interaction-m4-operator.env` (or `FREE_PUBLIC_OPERATOR_ENV_FILE` under
`output/`); exclusive creation and a transaction-level lock refuse silent
rotation/concurrent reissuance. Existing service passwords/account pins and
product data are preserved. After issuance, `--reconcile` explicitly updates
schema/grants without changing the operator password. Publication-database
migration requires its own reviewed release; this tool refuses it.

Load the operator connection privately, set an absolute `FREE_ACCESS_DELIVERY_FILE`
outside the checkout, and operate without putting tokens in arguments/stdout:

```powershell
npm run access:public -- issue
npm run access:public -- rotate <verified-owner-uuid>
npm run access:public -- revoke <credential-uuid>
```

Issuance returns owner/credential IDs, token and expiry only in that exclusive
private file. On Windows, inherited file permissions are removed and access is
granted to the current user's SID before writing secrets; Unix uses mode 0600.
Keep the directory private too. Deliver through an already authenticated private
channel; this tool does not message anyone. Delete the delivery copy after secure
storage. Never commit it, print it, or send an AWS/Neon service credential.

Rotation atomically revokes previous credentials for the verified owner, keeping
ownership and idempotency stable. Failed delivery rolls back issuance/revocation.
Every new HTTP request checks revocation, expiry and owner disablement in SQL,
without an authentication cache; an already admitted request can finish.
Reconnect with the replacement token. No refresh endpoint or self-service
recovery is exposed. For loss, the operator must independently verify the owner
against a retained private issuance record before rotating. Without that proof,
create a new owner; prior investigations cannot be claimed/recovered by ID.

## Ingress and limits

| Surface | Policy |
| --- | --- |
| HTTPS `POST /mcp` | Individual bearer, exact allowed Origin when present, JSON, bounded stream |
| HTTP, query strings, other paths | Refused; no query-token authentication |
| GET/DELETE/OPTIONS `/mcp` | 405; stateless native client only, no browser CORS flow |
| REST equivalents/internal routes | Not mounted; `/calls`, `/investigations`, operations, session and health HTTP routes are absent |
| Body | 16 KiB, including absent/forged Content-Length; five-second read deadline; encoded bodies refused |
| Free tool arguments | Up to 2,048 array elements and object members combined within the body limit |
| Hours | 09:00–21:00 America/Sao_Paulo, checked before authentication/domain SQL on every request |
| Errors | Fixed ingress messages; domain AppErrors only; database/unknown exceptions become a fixed public error |

`FREE_PUBLIC_ALLOWED_ORIGINS` is a JSON array of at most ten exact HTTPS origins;
`[]` admits native clients without Origin only. It never enables unauthenticated
access. There is no wildcard, cookie authentication, client-supplied owner, or
trust in `X-Forwarded-For`. The Fetch contract supplies no independently verified
client IP, so this composition uses global/credential/owner/origin scopes rather
than treating a caller-controlled header as an IP identity.

| Fixed minute window (database clock) | Maximum HTTP requests |
| --- | --- |
| Global, before credential lookup | 600 |
| Individual credential | 30 |
| Stable owner, across credential rotations | 60 |
| Allowed Origin, when present | 120 |

Missing/malformed authentication and invalid route/method/origin/body are refused
without SQL. Valid-shaped invalid credentials consume the bounded global scope;
only verified identities generate credential/owner scopes. Atomic SQL upserts
share counters across pools/instances/processes; eviction cannot reset them.
Old buckets are deleted on traffic, without a polling daemon. Over-limit calls
return 429 and Retry-After 60; expired/revoked access returns 401; infrastructure
failure returns 503. Fixed windows allow bursts around a minute boundary. Limits
are abuse controls, not a guarantee against provider usage/quota exhaustion.

## First free connection policy — published API and prepared worker

On 2026-11-15 the user defined the first launch as the existing local user/expert
connection flow without payments, contextual review, automated answer evaluation
or an additional formal credentials review. The explicit content policy is
`free-connection-unreviewed-1`. Its content receipt records policy/digest and is
not a privacy or quality verdict. The context warning explains that content is
forwarded without review; the system makes no anonymity or truth guarantee.
Structural input validation still rejects invalid control characters.

The table below records historical deployment 2. The local MCP 0.5.0 contract replaces `send_followup` with `ask_expert` using `callId`, adds bounded `wait_for_answer`, and requires an invitation summary. This local change has not been published by this task.

In the local free catalog, `get_consultation_context` lists the available specialties and searches specialists; see "Specialty directory and search" below. Paging, the ordering and the cursor rules are described there.

| Tools | Authorization and behavior in deployment 2 |
| --- | --- |
| `get_service_status` | Individual access, hours, explicit content policy and disabled payments; channel readiness is not checked |
| `get_consultation_context` | Registered free WhatsApp specialists with active channel/participation consent on the pinned account |
| `create_investigation`, `update_investigation` | Create/activate the caller's investigation and maintain attributed state/report |
| `invite_expert`, `get_expert_invitation`, `cancel_expert_invitation` | Owned investigation; consent, availability, exact invitation and ACCEPT remain required; `get_expert_invitation` accepts `timeoutSeconds` to wait for the acceptance (see "Waiting for the invitation" below) |
| `ask_expert`, `wait_for_answer` | Owned active investigation/call, free participation and session/queue/deadline checks; no model review; see "Asking and waiting" below |
| `get_answer`, `get_investigation`, `get_investigation_history` | Owner-only reads; drafts stay private until the specialist confirms YES; no automatic evaluation |
| `get_answer_feedback`, `record_answer_feedback`, `share_answer_feedback` | Existing owner/reference checks and explicit opt-in sharing remain; optional feedback is not answer validation |
| `stop_responses` | Owner-only end of collection and release of the specialist; refused with `FEEDBACK_PENDING` while a released answer of the call has no agent feedback (see "Feedback before stopping" below) |
| Financial session tools | Not registered in this public MCP; direct financial API methods also refuse work |

Calls without a verifiable investigation are excluded even when their UUID exists.
Nested invitation/feedback IDs are checked again by the domain. Cross-owner reads
cannot consume answers or modify history/feedback. Errors remain sanitized.
The reviewed legacy profile retains its original contract separately.

### Asking and waiting — `ask_expert` and `wait_for_answer`

**`ask_expert` in the free catalog has no `topic`.** The specialty comes from the specialist. The first question after the acceptance of the invitation needs `expertId` (the specialist who accepted), `question`, `investigationId` and a stable `requestId`. A client with an older schema in cache that still sends `topic` is tolerated: the field is ignored and never causes an error. A new consultation without `expertId` fails with `EXPERT_REQUIRED`, which tells the agent to use `get_consultation_context` and `get_expert_invitation`. The stored specialty is the specialist's own at the time of creation.

The `requestId` serves repetitions. Repeating the call with the same `requestId`, `question` and `expertId` returns the same consultation, with or without a `topic` in the request and even if the specialist's specialty changed in between. The same `requestId` with a different `question` or `expertId` is `IDEMPOTENCY_CONFLICT`. To continue with the same specialist, send `callId` and the new `question` (no `expertId`). The paid stdio path and the internal HTTP route keep their `topic`.

**Errors.** Every failure has a stable `code`. An unexpected failure answers `MCP_OPERATION_FAILED` with an `errorId` (a random identifier) that is also written to the server log with the error type only, never personal data or content.

**`wait_for_answer` is a blocking wait, repeated like the wait for a subagent.** The agent repeats it until there is an answer, the consultation ends or the response deadline passes; a specialist who is still writing (`expertSession.activity` `drafting`, with `draftParts`, never the text) does not end it. If the client has subagents or background tasks, the wait can be delegated to one.

| Mode | When | Limit per call |
| --- | --- | --- |
| Loop | Always when the call has no `progressToken` (or when the server is forced to `waitMode: 'loop'`): call again while `keepWaiting` is true | `timeoutSeconds` up to 45 (default 40) |
| Long (default) | The call carries a `progressToken` (`DEFAULT_WAIT_MODE = 'long'` in `src/mcp/wait.ts`, chosen by the responsible on 24/11/2026; the production rehearsal measures it per client). A client that sends `progressToken` but does not renew its time limit at each progress notification gives up the long call (measured with the MCP SDK: it reaches the end only with `resetTimeoutOnProgress`); it then calls again in the loop mode | Up to 180 s (default 180; a larger `timeoutSeconds` is limited to 180 s without error, because the claude.ai connector cuts a call between 225 s and 240 s: 270 s failed three of three, 90 s and 180 s passed); an MCP progress notification every 15 s with `activity` and `draftParts` only; an answer ends the call within about 2 s; cancelling by the client stops the wait |

Without an answer the result has `timedOut: true` and, when the consultation state is known, `keepWaiting` (true while the session is active and the deadline has not passed), `responseDeadlineAt`, `secondsRemaining` and `activity`. With `keepWaiting: true` the agent calls `wait_for_answer` again and does not hand the turn back to the user; after the deadline or when the consultation ended, `keepWaiting` is false and the text says what to do. The total wait, adding up the calls, ends only with an answer, the end of the consultation or the deadline. If a wait call ends with a connection or timeout error (for example "no response or progress", "timeout" or a closed connection), the agent calls `wait_for_answer` again at once, without handing the turn back to the user; if after such an error the consultation is `answered` but the call did not bring the message (reading the wait consumes it), the agent reads `get_investigation_history` to recover it before waiting again. With an answer, the exits are a follow-up to the same specialist (`ask_expert` with `callId`) or `stop_responses`. A long answer (up to 200,000 characters) arrives in parts of about 20,000 characters: while `hasMore` is true, call `get_answer` again. All these fields are optional additions to the previous contract.

The function `api/mcp.ts` has `maxDuration` 300 s in `vercel.json` for the long mode; the limit of the Vercel plan is confirmed when the change is published.

### Waiting for the invitation — `get_expert_invitation` with `timeoutSeconds`

After `invite_expert` the agent waits for the acceptance with `get_expert_invitation` and `timeoutSeconds`, and then asks with `ask_expert` (`expertId` and `investigationId`), without asking the user to check whether the specialist accepted. `timeoutSeconds` is optional: without it the call is the immediate read of before. With it, the call stays open until the specialist accepts, declines (reported as `cancelled`, like a cancellation), the invitation expires or is cancelled, with the same two modes and the same default constant (`DEFAULT_WAIT_MODE`) as `wait_for_answer`: long mode (the call carries a `progressToken`; up to 180 s, an MCP progress notification every 15 s, streamed by SSE) and loop mode (no `progressToken`; up to 45 s, default 40). The server reads the invitation about every 2 s, ends the call at once when the state changes and a client cancellation stops the wait without leaving a read pending.

While the invitation awaits the acceptance the result has the usual fields plus `keepWaiting: true`, `expiresAt`, `secondsRemaining` and `timedOut: true`, and the text says that the specialist can still accept and to call `get_expert_invitation` again without handing the turn back to the user. With the acceptance, the text reminds `ask_expert` with `expertId` and `investigationId`; with a decline, expiry or invalidation, `keepWaiting` is false and the text says what to do. All these fields are optional additions to the previous contract.

### Feedback before stopping — `stop_responses`

On the free connection, `stop_responses` requested by the agent requires the agent feedback (`origin` `agent`, of the released version) of every released answer of the call: the same rule that completing an investigation uses, limited to the call. Without it the call is refused with `FEEDBACK_PENDING`, listing each pending `answerId` and `answerVersion`, and nothing is stopped; the agent records each one with `record_answer_feedback` (always with `specialistComment`) and calls `stop_responses` again. Only the recording matters: it does not depend on the specialist answering the feedback offer, on sharing or on delivery. A call without a released answer is stopped freely, and so are stops made by the system (deadline, window, expired invitation, completion of the investigation) and the paid path.

The feedback message sent to the specialist (automatically after their YES, or by `share_answer_feedback`) identifies the answer: its number and the total in the consultation ("answer 1 of 2", by creation order), its date and time in America/Sao_Paulo and its first 80 characters. Feedbacks of one consultation are queued in the order of their answers.


### Specialty directory and search — `get_consultation_context`

In the local free catalog, `get_consultation_context` has two modes. The `limit` is optional, from 1 to 25 (default 5).

**Directory (no `subject` and no `specialization`).** Nothing is searched. `experts` is empty, `pagination.nextCursor` is null and `search` carries the specialties available now. Call it first to learn which specialties exist, then search with a term from that list.

**Search (`subject` and/or `specialization`).** A specialist enters the list when a word of the `subject`, or of the requested `specialization`, is also a word of the specialist's published specialty, specializations or practice contexts. Words are compared exactly after ignoring case and accents; common words and one-letter words are dropped. `specialization` therefore qualifies a specialist on its own, even when the `subject` matches nothing. `practiceContext` and `language` only rank the results of a search: alone, they fail with `SEARCH_TERM_REQUIRED`. The server has no synonym list and no translation, so "IA", "AI" and "inteligência artificial" are three different terms.

The `search` object tells how the call went:

| Field | Meaning |
| --- | --- |
| `status` | `directory` (no search was made), `matched` (the page has at least one specialist) or `no_match` (no specialist matched on the first page) |
| `notice` | Present for `directory` and `no_match`. For `no_match` it says that no specialty matches the term and that this does not mean there are no specialists |
| `availability` | Present for `directory` and `no_match`; absent for `matched` |

`availability` describes the specialists who are eligible and available now, whatever the term of the search: `availableSpecialists` (how many), `specialties` (the distinct specialties with a `count`, most frequent first and then alphabetical, at most 25) and `moreSpecialties` (true when the list was cut at 25). Specialties that differ only by case, accents or spacing are grouped, and the accented spelling is shown. It carries no alias, identifier, name, organization, language, country, region or other personal data, and it never lets an agent consult a specialist: to list specialists, search again with a listed specialty as the `subject`, and the usual authorized disclosure applies to that list.

Guidance for agents (also in the server instructions):

- Call `get_consultation_context` without a `subject` before searching, and search with a term from the list instead of guessing. For a question such as "is there a specialist?", show the user the specialties or ask for the real topic of the question; do not use meta-subjects such as "specialists" or "availability".
- To connect the user's term to a listed specialty, try the short and the long form (for example an abbreviation and its full name) and the `specialization` parameter. The agent, not the server, does this matching.
- With `no_match`, choose real terms from `availability`. An empty result does not prove that there are no specialists. If the user's topic matches no listed specialty, say that no compatible specialty is available now, and never consult a specialist whose specialty is incompatible.

Errors: `SEARCH_TERM_REQUIRED` for `practiceContext` or `language` without a `subject` or `specialization`; `INVALID_DIRECTORY_CURSOR` for a `cursor` without a search term, or one that is invalid or issued for other filters. An empty `subject` string is refused by input validation.

Pagination: if `pagination.nextCursor` is present, pass it as `cursor` with the same subject and filters. A null cursor ends the list. Each page rechecks eligibility, availability and disclosure choices. The ordering is stable while the matching profiles and availability stay the same. If the filters change or the cursor refers to a specialist who is no longer available or relevant, start a new search without the previous cursor. A continuation page that no longer has any specialist comes back without `search`.

API and worker must use the same explicit policy; a mismatch refuses dispatch.
The dedicated free worker needs no native reviewer or `PRIVACY_INSPECTOR_URL`.
Registration/channel proof, participation consent, charging off, availability,
invitation acceptance, confirmed answers, attribution, deadlines and ownership
remain mandatory. Publishing this source alone cannot provide channel service:
the removed worker needs its own authorized release, budget and real participants.

## Neon release and Codex connection

The landing's `.neon`, root `neon.ts`, environment and deployment are independent.
The prepared policy is `infra/neon-interaction/neon.ts`; its absolute source path
targets `src/runtime/public-function-entry.ts`. It uploads only the restricted API
URL, fixed free settings, server account pin and origin array. Neon automatically
injects Postgres variables; this policy explicitly overrides both `DATABASE_URL`
and `DATABASE_URL_UNPOOLED` with the restricted API login/database. The runtime
refuses mismatched injected logins/databases before creating its service. No worker/session,
operator/migrator credential, AWS identity, synthetic gate or model is installed.
The override behavior is documented in [Neon Function environment variables](https://neon.com/docs/compute/functions/environment-variables).

The development release used the commands below with its private API environment,
after reviewing a dry run containing a branch noop and one Function creation, no
conflicts. Future releases require their own authorized scope. Check the Free
plan, quota, migration/grants and required checks before publishing:

```powershell
neon config plan --project-id crimson-brook-35611316 --branch interaction-dev --config infra/neon-interaction/neon.ts --env <private-api-env-file>
neon deploy --project-id crimson-brook-35611316 --branch interaction-dev --config infra/neon-interaction/neon.ts --env <private-api-env-file> --no-env-pull
```

Never target the reserved empty `main` or enable a paid plan implicitly. Confirm
the actual Function URL and set Codex as documented in the
[official MCP guide](https://developers.openai.com/codex/mcp):

```toml
[mcp_servers.askhuman_public]
url = "https://br-spring-shape-bdymwa4p-askhuman.compute.c-8.us-east-2.aws.neon.tech/mcp"
bearer_token_env_var = "ASKHUMAN_PUBLIC_ACCESS_TOKEN"
```

Supply that variable to the Codex process from private storage. The locally
delivered credential is in `~/.askhuman/public-access/neon-interaction-dev-20261115.json`.
For example, without displaying the token:

```powershell
$askhumanAccess = Get-Content -Raw "$env:USERPROFILE/.askhuman/public-access/neon-interaction-dev-20261115.json" | ConvertFrom-Json
$env:ASKHUMAN_PUBLIC_ACCESS_TOKEN = $askhumanAccess.token
```

Launch Codex from that environment and add the server configuration above without
replacing existing MCP entries. Do not run an OAuth login for this bearer contract.
For subsequent releases verify initialization, discovery and
`get_service_status`, then revocation/rotation/reconnection and cross-owner
attempts with two isolated identities on the actual hosted URL. Verify the explicit
first-launch policy and absence of financial tools. Verify the complete journey
with authorized participants after the worker release; status alone proves no channel flow.

Rollback: stop/remove the Function ingress before schema/credential operations;
preserve identity records/counters and existing service role restrictions. Migration
030 down refuses nonempty identity tables. Do not use rollback to resurrect
revoked keys, remap legacy owners or restart the removed AWS worker.

## Evidence and limits

`test/public-access.integration.test.ts` migrates/truncates a disposable loopback
`_test` database. It verifies real restricted logins, lifecycle/private CLI,
ownership/consumption, concurrency/restarts, role boundaries, actual TLS MCP SDK
clients and Codex CLI (initialize, discovery and status tool; no model turn).
`test/public-function.test.ts` verifies pre-SQL admission, schedule, timeout,
origin configuration and failure sanitization. Current public tests use the actual
unreviewed policy; legacy reviewed tests use explicit synthetic inspectors.
TLS CA/keys, client home and credential files are disposable.

The earlier baseline local run passed 35 tests in six suites after adding the injected-login
guard. Hosted verification passed 103 checks: two SDK identities plus the real
Codex client, missing/invalid/expired/disabled/revoked access, rotation/reconnection,
all cross-owner surfaces, no answer consumption, origin/method/body/internal-route
refusal, default unavailable launch gates, and exactly 30 successes/five 429s in
35 status requests with bounded parallelism. Hosted tests used only scoped
synthetic database fixtures; they did not inject passing launch/privacy gates.
Fixtures were removed and empty product tables verified before the user's
credential was issued. No participant, channel send, model turn or financial
record was created. These checks do not prove real consultation/journey behavior.

The log backend rejected `minimum_severity`; an unfiltered query returned 196
INFO records, no truncation and no error-severity record. The consumption-history
API requires Scale, so exact remaining quota could not be measured; the verified
plan remains Free, with no upgrade or continuously polling worker. This does not
settle the M5 usage/capacity debt or guarantee availability under abuse.

Current-source local verification passed 85 tests in 11 suites, including the full
free invitation/ACCEPT/question/draft/YES/answer/follow-up/stop flow with synthetic
transport and no financial rows. This is not hosted/channel verification.
New authorized worker activation after the requested teardown, real journey, M5 debt and explicit
acceptance remain open. See PRD-20 M4 and WORKLOG, “Align the first free connection
launch with the user's intended scope”.

## Specialist onboarding after worker activation

Register in the specialist portal (`/expert`) and link the number there. The chat does not register specialists (D-E24-12). Select `CHARGE OFF` and confirm the exact free
participation choice; use `START` and confirm the current participation notice.
`STOP` pauses invitations. During a session, `ACCEPT` accepts an invitation; write
the answer normally and use `YES` to confirm sending or `NO` to edit. This is
profile/consent confirmation by the specialist, not contextual content review.
Use WhatsApp Reply on the exact current profile/free-choice/participation review
to send `CONFIRM`; an unreferenced confirmation does not save it. The worker was
removed after validation by user choice, so the chat will not process commands
until a new authorized activation. The account contact and personal connection
steps are in the private launch guide under `~/.askhuman/public-access/`.
