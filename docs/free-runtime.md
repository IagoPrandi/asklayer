# Free interaction runtime — PRD-19 M1

This is the dedicated **WhatsApp / Baileys** launch runtime. It runs the existing
API, inbox/outbox worker, invitation sweep, M10 response timers and notices in one
long-running container. PostgreSQL holds investigations, calls, answers, event
deduplication, dispatch claims and deadlines. A private host directory holds the
paired WhatsApp credentials and immutable account binding.

This original monolithic runtime was prepared locally on 2026-11-05. PRD-20's
dedicated worker was installed privately on AWS on 2026-11-12. On 2026-11-13,
the same account was renewed, transferred and verified with automatic 09:00
opening and real process restart. After preserving the updated session locally,
EC2 and its volumes/dependencies were removed as requested. No hosted worker is
active. Parent PRD-19 acceptance, public access, admission, native privacy review,
response validity and a full participant/M10 journey remain pending.

## Topology and database choice

**Current direction — 2026-11-12:** [PRD-20](PRDs/Lancamento/PRD-Infraestrutura-Neon-AWS-M1-M2.md)
supersedes the OCI hosting proposal below: Neon holds compatible API/data work;
AWS Ohio is the selected host for the dedicated worker; its private validation infrastructure was removed. M2 has a private API/queue
composition and an isolated Neon development database with separate service roles.
See [the interaction runbook](neon-interaction.md). The original Docker runtime
is retained as historical context; the dedicated worker uses its own
restricted role and schedule. No public Function is deployed. OCI signup/support
statements below are historical.

PRD-20 M3 provides a dedicated `free-worker` target for AWS EC2/EBS/SSM,
separate from this historical `free-runtime` monolith. The restricted
worker role must use that dedicated target, which omits legacy Telegram polling
and HTTP/MCP routes. See [AWS worker operations and release gates](aws-worker.md).
The private AWS worker passed connection/restart validation with renewed credentials,
then was removed. A recurring operation, full participant flow and public Function
remain pending. The dedicated target is scheduled daily from
09:00 to 21:00 America/Sao_Paulo, as requested, releasing database/channel
resources overnight. Its API counterpart rejects outside-hours work before SQL.
Baseline Neon compute is 90/93 CU-hours in 30/31 days; real usage, shutdown tails
and remaining quota still need verification. The historical monolith below
does not implement this schedule and must not be substituted for that target.

The original OCI proposal below used a Linux VM running Docker Engine + Compose.
The user requested OCI Compute on 2026-11-05; that proposal was superseded by PRD-20.
Keep the existing Neon service for PostgreSQL rather than moving the database to
the VM. Select an isolated interaction database/branch, not the public landing
database or the existing financial installation. No existing account preferences,
wallets or consent are changed by this runtime.

The user's provisioning budget is **zero**, confirmed on 2026-11-05. Independent
inspection of the [current public signup application](https://signup.oraclecloud.com/static/js/main.85401fc3.chunk.js)
found that the Standard free signup hides `Individual` for billing country `BR`.
The generic signup guide's optional-company statement does not describe this
country/program-specific condition. A personal Brazilian free account remains
unprovisioned pending Oracle clarification or an eligible official route; this
client-code finding is not proof of every server-side eligibility rule. Do not
interpret it as proof of a permanent or universal ban: the predicate also uses
the selected offer/program, and a previous-day session may have used another
version or offer. The server reports this bundle's modification as 2026-11-04
18:47 (America/Sao_Paulo), which does not establish when that rule was introduced.
Do not
select a paid account, change the actual billing country, or invent company or
promotion eligibility to work around it. See WORKLOG,
“Diagnose Brazil personal Free Tier signup restriction”.

In the authorized support chat on 2026-11-05, representative Rina stated that
Brazilian Individual/CPF trial signup is no longer available and CNPJ is required,
and dated the change to 2026-11-04. She provided a chat reference but no public
policy link or email transcript. This is an attributed support response, not a
successful registration or permission to switch legal entity. The receipt is
kept in ignored `output/oci-signup/support-summary.json`; account/VM provisioning
and M1 acceptance remain pending.

Use **direct PostgreSQL connections for both runtime and migrations**. Baileys
holds a session-level `pg_advisory_lock` on a dedicated client. Neon's pooled
transaction connections cannot preserve that lease; `-pooler` hosts are rejected.
Neon URLs must include `sslmode=require` or a verifying TLS mode. The existing `pg`
driver and transaction/migration system are retained.

The worker polls every 500 ms while there is work and backs off to 30 s when idle (a socket event or an opened connection wakes it at once); the shared session scheduler every second;
an active installation therefore keeps database compute active. Include this in
the Neon budget. Keep VM and database regions close. The prepared image has been
verified on linux/amd64; an OCI Ampere/arm64 target requires its own build and
smoke test before release. OCI Always Free instances may be reclaimed when idle;
do not use free-tier availability as evidence of continuous operation.

Sources: [Neon connection pooling](https://neon.com/docs/connect/connection-pooling),
[Neon scale to zero](https://neon.com/docs/introduction/scale-to-zero),
[OCI Always Free resources](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm),
[Compose service lifecycle](https://docs.docker.com/reference/compose-file/services/).

## Neon Functions feasibility — 2026-11-06

Neon documents hosting **custom MCP servers**, distinct from its administrative
Neon MCP connector. An AskHuman MCP/API function can use a public HTTPS endpoint,
per-user authentication and PostgreSQL without a VM. The current Fastify/raw
Node transport must be adapted to a Fetch handler; the prepared Docker Compose
is not a Functions deployment. See [MCP hosting](https://neon.com/docs/compute/functions/mcp-server).

| Component | Assessment for replacing the VM |
| --- | --- |
| MCP and request/response API | Documented hosting capability; port transport/auth and verify our tools and ownership boundaries. |
| PostgreSQL | Already the proposed Neon data store. |
| Response timers and bounded queue processing | Candidate for authenticated scheduled Function Triggers; preserve database deadlines, claims and deduplication, then verify M10 timing. |
| WhatsApp/Baileys connection | No verified equivalent to the current continuous singleton process. Requires durable credential storage, ownership/fencing, reconnect/restart orchestration and transport evidence. |

Functions are request/response compute, not an autonomous background job runner.
The platform may evict isolates and permits only five seconds after SIGINT.
The existing local credential directory/lock and continuous workers therefore
need lifecycle/persistence redesign; the reviewed documentation does not establish
that our directory survives or is shared across Function instances. This is a
compatibility assessment, not proof that Baileys can never run there. Sources:
[lifecycle](https://neon.com/docs/compute/functions/reference/runtime-limits),
[Function Triggers](https://neon.com/docs/compute/functions/triggers/overview).

The official [WhatsApp bot](https://neon.com/docs/compute/functions/whatsapp-bot)
uses **Meta Cloud API webhooks**, not Baileys or personal-account pairing.
Switching to that model would be a separate channel decision.

With the user's zero-cost constraint, validate quotas before choosing a target.
Free Functions includes 10 active and 400 waiting Capacity-Hours/month, plus one
million invocations; PostgreSQL separately includes 100 CU-hours. A single
continuously billed Function would need 720 hours in a 30-day month, and a
continuously active 0.25-CU database 180 CU-hours. These are arithmetic workload
scenarios, not measured usage. They do not establish a free 24/7 Baileys runtime.
See [current allowances](https://neon.com/docs/introduction/plans#functions).

Conclusion: Neon is a valid candidate for MCP/API hosting; complete VM removal
while retaining Baileys remains unverified and requires implementation/testing.
The existing M1 container preparation, hosted obligations and acceptance remain
unchanged. No Function, trigger, auth configuration or deployment was created.
WORKLOG: “Reassess complete OCI replacement with Neon Functions”.

## Private configuration

Create an operator-owned env file **outside the checkout**, for example
`/srv/askhuman/config/free.env`, with permissions 0600. Values below describe
keys; supply credentials through the host's private configuration, never chat,
source control, shell command arguments or diagnostic output.

| Variable | Required value |
| --- | --- |
| `FREE_IMAGE_TAG` | Immutable source revision/release identifier. |
| `FREE_DATABASE_URL` | Direct connection to the isolated runtime database. |
| `FREE_MIGRATION_DATABASE_URL` | Direct owner/migrator connection to the **same** database. |
| `FREE_WHATSAPP_AUTH_PATH` | Existing absolute private directory, e.g. `/srv/askhuman/whatsapp`. |
| `FREE_API_PORT` | Optional loopback-only host port; default 3002. |
| `FREE_PRIVACY_INSPECTOR_URL` | Empty until a supported native-review topology is implemented in M4. No synthetic approval in the runtime. |
| `FREE_POSTGRES_PASSWORD` | Local PostgreSQL profile only; nonempty local-only password. |

Compose fixes `PAYMENTS_ENABLED=false`, `WHATSAPP_PAID_ENABLED=false`,
`WHATSAPP_ENABLED=true` and `WHATSAPP_PROVIDER=baileys`. The entry point rejects
paid flags, Telegram configuration, missing auth path and pooled Neon URLs.
No buyer key, RPC, budget, wallet, balance or financial worker is required.
Pre-existing unfinished escrow records cause startup refusal; use the isolated
launch environment instead of leaving financial work unattended.

## Pairing and persistent storage

1. Prepare a dedicated paired session using the existing
   [Baileys procedure](whatsapp-baileys.md). A pairing-only diagnostic is not the
   product runtime and does not establish registration, consent or eligibility.
2. Before moving an existing paired session, identify and stop its exact owner.
   Never run two processes against the same session or start a copied account
   against another database. Stop the local live-test/M0/M2 launcher explicitly.
3. Transfer the complete private directory over an authenticated private channel,
   preserving `creds.json`, key files and `askhuman-account.json`. Preserve the
   namespace and use its corresponding interaction database. A fresh session has
   a new namespace; existing identities cannot be silently assigned to it.
4. Mount the existing directory at `/var/lib/askhuman/whatsapp`, outside `/app`.
   The container runs as UID/GID 1000. Set directory ownership accordingly and
   directory mode 0700/file mode 0600. The bind mount refuses to create a missing
   source directory. Do not mount the development session into a test container.
5. Only one API instance is supported per paired account. File ownership plus the
   direct database advisory lease guard the session. No QR or test message is
   emitted by the hosted runtime. Missing pairing fails explicitly.

The credential directory is a persistent host disk, not an image layer or a
temporary container filesystem. Maintain encrypted restricted backups of it and
the database according to the agreed retention policy. Test restores in an
isolated environment with the former account owner stopped; never run a backup
and its source concurrently. Hosted backups, retention and restore evidence
must be recorded before a real pilot; this task does not implement that policy.

## Build, migrate and start

Run from the checkout root on the selected host:

```sh
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml config --quiet
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml build
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml run --rm migrate
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml up -d api
curl --fail http://127.0.0.1:3002/ready
```

The migrator applies the existing ordered migrations **001–027**, including the
financial schema referenced by shared services and landing tables that exist in
the canonical migration sequence. Creating those tables does not enable payments.
Do not apply the sequence to the existing landing database. There is no new
migration for M1 and **no demo seed**. Each migration is transactional; the
existing advisory lock serializes migrators. Re-running a completed migration
does not reset data. The API checks this image's migration inventory before
opening the channel and refuses an incomplete schema rather than migrating it.

Use a migrator role for DDL and a restricted runtime role with the table/sequence
access required by the services. Provision and verify the exact hosted grants
before publication. Compose passes the migration credential only to the
one-shot migration service, never the serving API. `depends_on` prevents the API
from starting after an unsuccessful migration service.

Do not print `docker compose config`, `docker inspect` environment fields, env
files or database URLs in shared logs. Use `config --quiet` to check syntax.

For isolated local development, `--profile local-db up -d postgres` starts the
optional PostgreSQL 17 service with a named volume and no published database port.
Set both database URLs to that service's `postgres:5432/askhuman_free_test`
database, using the configured local password (URL-encode it). Wait for the
database health check before migrating. This profile is optional; Neon operation
does not start PostgreSQL in Docker. An empty local password refuses database
startup.

## Network boundary and privacy

The host port binds to **127.0.0.1**. M1 exposes no ingress to the internet.
Baileys initiates an outbound connection; it needs no Cloud API webhook,
Telegram bot, public tunnel or public TLS endpoint. Keep the host firewall
closed for the API/database. Restrict SSH to the operator network. Use an SSH
forward for private operator checks if needed. Public HTTPS MCP and all ingress
authorization/abuse controls are delivered by M2 before external access.

Without the native privacy inspector, sends requiring contextual approval fail
closed. Do not point the VM at a developer's loopback bridge or invent a verdict.
No specialist invitation, message or real consultation is authorized merely by
running a health check. Preserve the existing
[WhatsApp operations](whatsapp-operations.md) consent and admission boundaries.

### Completing a free investigation

Public free MCP `update_investigation` and the standalone free runtime's HTTP
`POST /investigations/:id` require a structured report, closed calls, no live
invitations and private agent feedback for every released answer. Use
`stop_responses` for each active call and cancel invitations that are still
outstanding. These actions are available while feedback is pending.

On `FEEDBACK_PENDING`, paginate `get_investigation_history` or
`GET /investigations/:id/history` as the same owner. For each released answer with
`feedbackStatus: "feedback_pending"`, pass its `id` and `version` as
`answerId` and `answerVersion` to `record_answer_feedback` or
`POST /investigations/:id/feedback`. Use `origin: "agent"` and a stable
`requestId`. Keep the private `comment` and `safetySignals` separate from the
sanitized `specialistComment`. Recording stores the assessment privately.
Then retry the investigation update. If no answers were released, use a partial
report that identifies the missing evidence.

The closing WhatsApp notice for a free session with released answers offers
feedback. A specialist can reply directly to that notice with YES or NO
(SIM or NÃO). A standalone reply works once the notice has a transport reference
and the specialist has one pending offer, no pending invitation and no active
session. Otherwise follow the chat guidance to select the intended action.
Ignoring or declining an offer keeps automatic feedback private and does not
change invitation eligibility.

The worker waits for agent feedback with a distinct specialist comment for each
released answer version. After acceptance it checks the exact four criteria and
comment and sends them through the consultation outbox under the current privacy
policy. The automatic output is unique per answer ID and version. The earlier
manual share tool remains a separate, explicitly authorized action. If the
comment is missing or blocked, the worker can use a later sanitized assessment
before enqueue. If the policy is unavailable at dispatch, the unclaimed
message remains pending and the worker checks it again after a short delay.
Interrupted sends retain their existing transport reconciliation behavior.

## Health and incident diagnosis

`GET /health` is liveness only. `GET /ready` is 200 only after a successful session
scheduler tick, a verified connected WhatsApp account, a successful inbox/outbox
worker tick and a database read. Failures return 503 with boolean `database`,
`sessions` and `channel` checks; no account identifiers or exception details.
Worker errors immediately invalidate readiness; a recovered batch restores it.
A heartbeat older than five minutes is unavailable. The five-minute bound permits
the existing 120-second native review timeout; it is not proof of timely delivery.

```sh
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml ps
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml logs --tail 100 api
curl --silent --show-error http://127.0.0.1:3002/ready
```

Logs omit automatic request URLs/headers/bodies and redact request/response/error
objects. Startup, database and worker failures use fixed codes. Docker rotates
logs at 10 MB with three files. Do not enable dependency debug output or dump
inbox/outbox payloads, credentials, account IDs or drafts during diagnosis.

| Symptom/code | Operator action |
| --- | --- |
| `FREE_RUNTIME_MIGRATIONS_REQUIRED` / `FREE_RUNTIME_START_FAILED` | Check direct database connectivity and the migration service result. Never bypass the schema check. |
| `FREE_RUNTIME_ACTIVE_PAYMENTS_EXIST` | Wrong or unsafe environment. Stop; preserve financial records and select the dedicated free database. |
| `FREE_RUNTIME_DIRECT_DATABASE_REQUIRED` | Select the direct endpoint, including for the Baileys lease. |
| `BAILEYS_PAIRING_REQUIRED` / revoked session | Stop, use the private pairing procedure and verify the same account pin. Never rewrite the pin to match another account. |
| Inbox event `needs_reconciliation` with reason `processing_failed_unnotified` | A `LINK` message failed with a system error through all its retries **and** the notice telling the sender could not be written. The sender was not told: contact them by another route and ask them to send the code again; see [portals](portals.md#specialist-link-and-worker). Reason `processing_failed` on a `LINK` event means the sender was told. |
| `BAILEYS_CLIENT_VERSION_REJECTED` | WhatsApp refused the announced client version (status 405) right after `BAILEYS_CONNECTING`, with a healthy session and database. Do not re-pair. Run `npm run whatsapp:baileys -- --check-handshake` and update `WHATSAPP_WEB_VERSION` per [the Baileys guide](whatsapp-baileys.md). The session does not retry, so readiness stays 503 until a fixed image restarts the service. |
| `BAILEYS_CONNECTION_CLOSED` | Either the session is waiting between retries (1, 5, 15 minutes, then every 15 minutes; `BAILEYS_CONNECTING` follows when it tries again, and a long run of this pair means the connection keeps failing), or a close that is neither retried nor a revocation (that is `BAILEYS_SESSION_REVOKED`). Check the handshake first; the code does not carry the status. |
| `BAILEYS_CONNECTION_REPLACED` | The account was opened on another device or process, so the session stays stopped on purpose. Find and close the other owner (never copy the session), then restart the worker; do not re-pair. |
| `BAILEYS_SESSION_LOCK_UNAVAILABLE` | Verify the exact owner is stopped before touching the lock. After a crash, a stale file requires operator reconciliation; never auto-delete it or loop retries. |
| `BAILEYS_ACCOUNT_RUNTIME_LOCKED` | Another process owns the account lease. Identify and stop the intended old instance; do not copy the session to evade the lease. |
| `BAILEYS_DATABASE_LEASE_LOST` / connection lost | Inspect Neon connectivity and the direct session. The socket fails closed. Restore the dependency and restart the verified owner. |
| `channel=false`, workers failed | Check fixed Baileys/worker codes, permissions, pairing and network. Readiness must recover before declaring service restored. |
| `delivery_unknown` / interrupted claim | Inspect only minimal operation IDs/state with the existing operator procedure. Do not reset to pending or blindly resend: receipt may already have occurred. |

Docker restart policies handle process exits and host reboot when Docker starts
automatically. An `unhealthy` container is reported, **not automatically restarted**
by Docker Compose; configure an external monitor/operator alert on the host.
Escalate a revoked session or stale lock instead of hiding it with a restart loop.

## Controlled restart, stop and rollback

```sh
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml restart api
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml stop api
docker compose --env-file /srv/askhuman/config/free.env -f docker-compose.free.yml up -d api
```

`init: true` forwards signals; Node drains scheduled work, stops dispatch claims,
flushes events/credentials, releases the account lease and closes its pools.
The 180-second grace period accommodates the bounded privacy/send operations.
Never remove the database volume or credential directory to restart. PostgreSQL
deadlines stay authoritative: elapsed downtime is not added to a round.

For rollback, stop the verified API and select the previous immutable image tag
compatible with the applied schema; start it against the **same** database and
auth directory. Do not run down migrations or seed as a rollback. Record source,
image digest, environment, migration result and readiness in WORKLOG. This task
has not authorized or performed a hosted release.

## Verification required on the actual host

Record the selected VM/provider/region/architecture, database environment and
source/image digest without credentials. Verify pairing restoration, a full
authorized M10 session, controlled VM/container restart, original deadlines,
exact recipients, deduplicated invitation/answer/follow-up, reminders, decline
and expiry. Observe processing with the developer's computer disconnected.
Separate real transport evidence from synthetic tests and obtain explicit M1
acceptance only for the scenarios actually observed.

Local evidence: `test/free-runtime.test.ts` and
`test/free-runtime.integration.test.ts` cover configuration, operational privacy,
worker readiness, real PostgreSQL migrations and OS-process restart. Socket and
privacy verdicts are explicitly synthetic and never prove a real WhatsApp send
or native reviewer availability. See WORKLOG, “Prepare PRD-19 M1 free WhatsApp runtime”.
