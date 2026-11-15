# Private interaction API and Neon database — PRD-20 M2

M2 prepares the interaction database and the Fetch MCP transport. It does not
publish the public AskHuman service. [PRD-20](PRDs/Lancamento/PRD-Infraestrutura-Neon-AWS-M1-M2.md)
M3 owns hosted Baileys; M4 owns public identity and ingress. The first launch now
connects users and registered/consenting free specialists without contextual review,
automated answer evaluation or additional formal credentials review. Access, channel
proof, consent, session confirmation and deadlines remain mandatory.

M4 now has an implemented [individual access contract](public-access.md), migration
030, restricted identity operator, HTTPS Fetch entrypoint and separate Neon policy.
Local SQL/TLS/SDK/Codex verification passed. The authorized continuation deployed
and externally verified M4 on `interaction-dev` on 2026-11-15: migration 030,
restricted operator and deployment 1, with 103 hosted checks. The policy overrides
Neon-injected database variables with the API role; the runtime rejects a mismatch.
Acceptance remains pending. The free-connection API is now deployment 2, completed
on Node 24, with 33 hosted SDK/HTTP checks passing. It removes the later review/
answer-evaluation dependencies. The compatible worker was recreated, connected and
verified, then removed after the user chose teardown following validation. The API
remains available, but no active worker or registered specialist exists.

## Environments and budget

| Item | Verified configuration (updated 2026-11-15) |
| --- | --- |
| Organization plan | Neon Free; no upgrade or billing change |
| Interaction project | `askhuman-interaction` / `crimson-brook-35611316` |
| Region | `aws-us-east-2` (Ohio) |
| Reserved publication branch | `main`; `askhuman_interaction` remains empty/unmigrated |
| Development branch | `interaction-dev` / `br-spring-shape-bdymwa4p` |
| Development database | `askhuman_interaction_dev`; migrations 001–030; scoped verification fixtures removed, no experts/calls/investigations/outbox/escrows; one user owner/credential issued privately |
| Development MCP | `https://br-spring-shape-bdymwa4p-askhuman.compute.c-8.us-east-2.aws.neon.tech/mcp`; deployment 1, Node 24, individual access |
| Compute | 0.25 CU fixed; provider default suspension, no continuous worker |
| Landing | Existing project/configuration, database and `neon.ts` preserved |

The [current Free limits](https://neon.com/blog/neon-free-plan-1-gb-per-project)
include 100 projects, 100 CU-hours per project/month, 1 GB/project,
10 branches and six hours of restore history. The observed project
storage limit is 1 GiB; these are quotas, not measured service capacity.
At 0.25 CU, 24/7 database polling would use about 180 CU-hours in 30 days.
The user selected 09:00–21:00 America/Sao_Paulo on 2026-11-12; the M3 worker
now releases its socket, lease and pool overnight, and the Function/domain gate
refuses outside-hours SQL. Baseline use becomes 90/93 CU-hours in 30/31 days,
plus shutdown/suspension tails and other project activity. Verify remaining
quota and real use before release. AWS credits do not cover Neon consumption.
The M4 release reconfirmed the Free plan; the consumption-history API refused
the request because it requires Scale. Exact remaining quota is still unmeasured,
with no upgrade or worker reactivation. M4's bounded development smoke does not
settle M5's recurring usage/capacity obligation.

Use explicit `--project-id` and `--branch` arguments for this project. The checkout's
existing `.neon` context and `neon.ts` belong to the landing. Do not run an implicit
env pull or apply its storage configuration to the interaction project.

## Producer and worker

```mermaid
flowchart LR
  client[Private verification client] --> fetch[Fetch MCP adapter]
  fetch --> api[Restricted API and domain services]
  api --> queue[(PostgreSQL transactional outbox)]
  queue --> worker[Persistent worker and real transport]
  worker --> whatsapp[WhatsApp]
```

`ChannelOutboxQueue` owns transactional authorization, privacy binding, destination
lookup and idempotent enqueue. It has no transport, send method, claim generator
or background loop. `ChannelOutbox` extends that producer with the existing
worker dispatch/recovery logic. API and worker use the same domain authorization;
the worker repeats it before claiming/sending. Claims and original deadlines are
committed before network I/O; an uncertain send is never revived automatically.

`createFreeApiDomain` checks migration 029 and the server-supplied account pin in
the database. It never creates/replaces that pin, reads session credentials,
starts Baileys, migrates/seeds, starts a model or runs a scheduler. New work
requires the explicit WhatsApp specialist and accepted invitation. Telegram and
paid work are unavailable in this composition. The API queues session notices;
only the persistent worker flushes them.

## Connection and privilege contract

| Role / variable | Purpose |
| --- | --- |
| `askhuman_migrator` / `FREE_MIGRATION_DATABASE_URL` | Explicit owner operation, direct TLS connection; never installed in a Function |
| `askhuman_interaction_api` / `FREE_API_DATABASE_URL` | Pooled TLS connection allowed; authorized domain writes and queue insertion/cancellation; no DDL, financial writes, account rebinding or dispatch claims |
| `askhuman_interaction_worker` / `FREE_WORKER_DATABASE_URL` | Direct TLS connection for the existing session advisory lease and processing; no DDL or financial writes |
| `askhuman_identity_operator` / `FREE_IDENTITY_DATABASE_URL` | M4 identity issuance/rotation/revocation only; direct operator connection, never in the Function or worker |

The dedicated M3 worker reads `FREE_WORKER_DATABASE_URL` itself; its internal
configuration maps that URL explicitly and refuses a conflicting `DATABASE_URL`. Do not
use the API's pooled URL for the lease. Prefer `sslmode=verify-full`.

M3 now composes the Baileys lifecycle directly for that restricted worker role in
`src/runtime/free-worker.ts` / the Docker `free-worker` target, with a four-client
pool, role/account preflight and loopback-only status. See [AWS worker preparation
and release gates](aws-worker.md). The private AWS worker passed same-account renewal, scheduled opening and restart
validation on 2026-11-13, then its infrastructure was removed as requested. No
worker remains hosted; the updated session is preserved privately on the local machine.
The same account pin was configured without replacement; real startup used the
restricted direct role. After shutdown, inspection found zero worker
connections/leases and no calls/experts/escrows. Real participant/M10 flows,
load and quota remain pending. M4 subsequently deployed the development Function;
its current-source scope and limits are documented below.
The historical `free-server.ts`/Docker `free-runtime` entrypoint still builds the
full legacy app, including Telegram maintenance and HTTP routes; it is not a
verified launcher for the new restricted role. Do not broaden grants to make
that monolith run. M2 verifies the separated producer/dispatcher and real role
connections; hosted activation, restart/restore and the live channel remain M3.

Migration 028 adds the API outbox transition guard. Migration 029 applies the
same pending-to-cancelled restriction to draft control notices. Column grants
prevent API writes to dispatch IDs/claims; cancellation cannot revive or send
work. Free dispatch/closing does not require financial mutation privileges.
Public ownership and credential lifecycle are delivered in M4; these database
roles are backend service identities, not end-user credentials.

For a **new isolated** database ending in `_dev` or `_test`, supply a private owner
connection in `FREE_MIGRATION_DATABASE_URL`, then run:

```powershell
npm run db:prepare:free
```

The script rejects pooled migration URLs and publication/landing database names,
applies the normal migrator without seed, installs role grants, and generates
independent login secrets in `output/interaction-m2.env` (exclusive creation;
optional `FREE_DATABASE_ENV_FILE` must remain under ignored `output/`). It refuses
existing roles/files rather than rotating credentials silently. Keep the file
private and out of images. Later migrations and grant reconciliation use the
owner and `installFreeDatabaseRoles` explicitly in one transaction; do not rerun
initial credential issuance to update grants. Schema/role setup runs while the
environment is offline, never per isolate/request.

## Functions preparation and exposure

`createFreeFunction` returns `{ fetch, close }`, using a reusable restricted pool
and `createMcpFetchHandler`. The handler implements the Neon Fetch contract with
the SDK's stateless Web Standard transport, preserving tools/schemas, explicit
authentication callback, exact origins, POST-only `/mcp`, a 16 KiB body limit and
fixed error messages. During operating hours, other paths return 404. No Function or route is declared
in the landing's `neon.ts`; no endpoint has been deployed.

Operating hours are fixed in code at 09:00–21:00 America/Sao_Paulo. Outside hours,
Fetch returns a schedule-specific 503 before authentication/domain initialization
or SQL, including on a warm isolate; the domain also checks every API entry.
Domain initialization is lazy, so module startup and unauthorized requests do not
wake Neon. Late invitations (after 20:30) and questions/follow-ups (after 20:40)
are refused to preserve the response period. These are operational changes to
the accepted M2 preparation, not acceptance of hosted M3/M4.

M4's `public-function-entry.ts` supplies persistent individual identity, stable
owner mapping and SQL abuse limits. Its current source and the dedicated free
worker use `free-connection-unreviewed-1`, with explicit warning and content-binding
receipts rather than reviewer verdicts. No native inspector or answer evaluator is
required; structural validation, consent, free billing, ownership, invitation/ACCEPT,
draft/YES, attribution and deadlines remain enforced. Financial session tools are
absent from public discovery. API/worker policy mismatch refuses dispatch.

The private M2 Function and legacy reviewed monolith retain their existing contracts;
they are not public deployment entrypoints. No shared product credential is added.
The new source passed 85 tests/11 suites locally with synthetic transport, including
the full free connection flow. The hosted deployment 2 now runs this API; the earlier 35/103 baseline is
historical. The compatible worker passed real channel readiness, matching policy and singleton
lease checks, then was removed at the user's request after backup. Actual
participant journey/recurring operation verification remains pending. See the [release/connection procedure](public-access.md).

## Verification and remaining work

The tests in `test/free-api.integration.test.ts` use a disposable `_test` database.
They migrate/truncate it and must never target development/publication data.
Remote execution additionally requires the exact `M2_NEON_TEST_HOST`, matching
role connection hosts/databases and explicit role URLs. Fixtures cover Fetch
initialize/discovery/tool execution, actual restricted login/pooling, ownership,
concurrent enqueue/replay, worker-only send, uncertain delivery, original
deadlines, cancellation and refusal of DDL/claims/rebinding/financial mutation.
Socket transport, consent acceptance and privacy verdicts are synthetic.

WORKLOG, “Implement PRD-20 M2 private Neon API/worker separation”, records final
checks, failures corrected and cleanup. These checks prove the private API/queue
contract and real Neon PostgreSQL behavior, not a deployed Function, hosted AWS
worker, real WhatsApp exchange or public M4 identity. The user accepted this
private M2 scope on 2026-11-12 with “feche m2 e faça o commit”; see WORKLOG,
“Accept and commit PRD-20 M2”. M3 was subsequently accepted in its recorded private
scope and removed. M4 is now published/externally verified on the development
branch; the revised free API is deployment 2 with 33 additional hosted checks.
The compatible worker was verified and removed after validation by user choice.
M4 acceptance, M5/live journey and main publication remain open.
