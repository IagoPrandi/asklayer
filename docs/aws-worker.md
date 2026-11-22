# Persistent AWS worker — PRD-20 M3

The dedicated `free-worker` Docker target runs Baileys, inbox/outbox, invitation
sweeps and WhatsApp M10 timers. It does not build the legacy Fastify application,
run Telegram maintenance, migrate, seed or expose MCP. PostgreSQL uses the direct
`askhuman_interaction_worker` login. The server refuses another role, unfinished
payments, missing migrations or a different account pin before connecting.

## First free connection scope

The prepared API and dedicated worker now share `free-connection-unreviewed-1`.
The first launch reproduces the local free connection flow without contextual
review, automated answer evaluation, formal additional credentials review or
payments. Content-binding receipts are not review verdicts. Channel proof,
participation consent, charging off, invitation/ACCEPT, draft/YES, ownership,
attribution and deadlines remain required. A policy mismatch rejects dispatch.
The legacy reviewed runtime remains separate.

This source passed local regression (85 tests/11 suites plus an additional catalog
case), and the user authorized external availability. API deployment 2 completed
with 33 hosted SDK/HTTP checks and the original personal credential verified.

After the user specifically approved AWS login renewal, Free/ACTIVE and USD 119.93
credits were verified. The same six-resource stack was recreated in Ohio, with a
new empty encrypted session volume, no ingress and native validation. The immutable
worker connected using the existing same-account session without QR. Readiness 200,
matching unreviewed policy and one advisory lease passed; idle memory was 87.82 MiB
of 640 MiB. No participant, consultation, channel send or finance was created.

The user then selected **Remove after validation**. The service was stopped and
disabled; zero worker connections/leases and no lock were verified. The updated
session was encrypted, transferred and restored under user-only Windows ACL at
`~/.askhuman/whatsapp-baileys-external-validated-20261115`, with unchanged pin and
valid saved pairing, without starting another owner. The volume was unmounted
before stack/disk teardown. Final removal inventory is in the release receipt.
Temporary transfer objects, bucket and credential were removed/revoked.

**Reactivation (2026-11-17):** at the user's explicit request the same six-resource
stack `askhuman-m3-worker` was recreated in Ohio with the verified 2026-11-15 image
(config `sha256:8fd51b0e…`) and the saved session from
`~/.askhuman/whatsapp-baileys-external-validated-20261115` (822 JSON, unchanged pin).
The new encrypted volume was serial-checked empty before formatting; the transfer
used a temporary private Neon bucket and storage-only credential, both removed or
revoked afterwards. Readiness 200, unreviewed policy, 89.47 MiB/640 MiB, two worker
connections and one advisory lease were observed. Receipt:
`output/worker-reactivation-20261117/release-receipt.json`.

**Current state:** API available and the AWS worker **active** inside the daily
09:00–21:00 window. A later E21 milestone (PRD-21 M21.5) changes the worker and
requires a new reviewed image release. Real M10, capacity/quota and coordinated recovery debts remain open;
readiness and this backup do not settle them. WORKLOG, “Publish the first free
connection API and prepare external worker activation”.

## Verified preparation and release gates

Private infrastructure was deployed on 2026-11-12 in Ohio. The initial restored
session was revoked. On 2026-11-13 the user approved renewing the same account and
removing EC2 and its session volume after validation. Local QR pairing preserved
the immutable account pin; the local owner stopped before encrypted transfer.

The real dedicated worker stayed closed before 09:00 (503, no external TCP,
session lock, database worker connections or leases). At **09:00:04 Sao Paulo**,
automatic opening reached readiness 200 with one direct advisory lease. A real
process restart recovered readiness 200 without QR or account change. Its first
probe raced container creation; a later observation verified that same restart,
without repeating it. Paired idle samples were 61.25 and 80.32 MiB / 640 MiB;
these are not traffic/load capacity evidence. No consultation, outbox send or
financial movement was used. Final stop released all worker connections/leases
and the file lock.

The updated stopped session was encrypted and restored into the fresh private
local directory `~/.askhuman/whatsapp-baileys-m3-validated-20261113`: 822 JSON files,
unchanged account pin and valid saved pairing. No local owner was started.
After that verification and a serial-checked unmount, the stack reached
DELETE_COMPLETE. EC2 is terminated; root/session volumes, SG, role/profile,
session snapshots and temporary SSM keys were verified absent. Temporary Neon
objects/buckets/credentials were deleted or revoked. **No AWS worker remains
active.** This was a bounded private validation, not a recurring product release.
Future activation needs its own scope/budget authorization. M10/participant
flows, load, coordinated database recovery, real Neon quota and acceptance remain
pending; no public MCP/Function was deployed. On 2026-11-15 the user accepted
M3 implementation/private validation and moved its remaining obligations into
PRD-20 M5.6–M5.8. M3 acceptance does not attest that debt or authorize reactivation.

Historical read-only AWS MCP results on 2026-11-12/13:



- Plan: **FREE / ACTIVE**, USD 100 remaining; expiration
  **2027-05-06 21:39 America/Sao_Paulo** (2027-05-07 00:39 UTC).
- Selected Region: `us-east-2`, previously supplied by the user. The initial
  inventory was empty; the private M3 stack subsequently reached CREATE_COMPLETE and was deleted after validation.
- Default VPC has three default subnets and an active default route through an
  attached Internet Gateway. The first unfiltered route-table read returned no
  rows; the VPC-filtered read returned the main route and resolved the ambiguity.
- Deployed AMI: `ami-0df8a753693e6366d`, Amazon Linux 2023 x86_64, available,
  HVM/EBS, Free Tier eligible; selected from the official SSM public parameter
  and independently described. The prior candidate AMI was superseded before deployment.
- `t3.micro` is offered in all three Ohio AZs. Availability is not reserved capacity.

Confirm spend/credit status in **AWS Settings > Billing** before release.
The recorded Region can be checked in **AWS Settings > View all projects >
Overview > Additional Info > Region**. Do not upgrade the plan.

### Cost and the approved daily window

Ohio On-Demand rates were obtained from the AWS Price List API, effective
2026-11-01; no Reserved Instance or Savings Plan purchase is assumed.

| Resource | Rate | At 730 hours/month |
| --- | --- | --- |
| Linux/shared t3.micro | USD 0.0104/hour | USD 7.592 |
| One public IPv4 for outbound traffic | USD 0.005/hour | USD 3.650 |
| 12 GiB root + 4 GiB retained session gp3 | USD 0.08/GB-month | USD 1.280 |
| Base AWS estimate | | **USD 12.522/month** |

This is an estimate against credits, not indefinite free hosting. Traffic,
snapshots, other project usage and taxes are outside that base. No NAT Gateway,
load balancer, paid AMI, detailed monitoring or surplus CPU credits are included.
Standard CPU credits trade burst capacity for protection against surplus billing.
An encrypted EBS volume retained after deletion continues consuming credits.

The current Neon Free project has 100 CU-hours/month. Continuous polling at
0.25 CU needs 180 CU-hours in 30 days (186 in 31 days). The direct advisory lease
also cannot survive a suspended compute. Merely changing the health probe or
polling interval does **not** establish an always-on free solution. See
[Neon compute lifecycle](https://neon.com/docs/introduction/compute-lifecycle)
and the [interaction quota record](neon-interaction.md#environments-and-budget).

On 2026-11-12 the user chose **09:00–21:00 every day, America/Sao_Paulo**.
This supersedes the 24/7 operating assumption: 12 hours/day at 0.25 CU is
90 CU-hours in 30 days or 93 in 31 days, before shutdown/suspension tails and
other project activity. Remaining quota and measured consumption still need
verification; this is not a guaranteed billing cap or authorization to upgrade.
The EC2 host stays running, so the AWS estimate above is unchanged.

The worker supervisor checks the named timezone without querying PostgreSQL.
At 21:00 it stops the channel/claims, drains committed work, releases the direct
lease/file lock and ends the pool. It remains idle overnight with no pool/socket
and creates a new pool/owner at 09:00. Boot outside the window also stays idle;
no missed opening is replayed at night. The one-second clock check and bounded
shutdown allow a short completion tail after 21:00; they do not pause deadlines.
The same mechanism handles restart without relying on host-local timezone,
an EventBridge schedule, extra AWS permissions or a cron task.

The Function refuses requests outside that window with 503, explicit English
hours and Retry-After, before authentication/domain initialization/SQL. Domain
initialization is lazy; warm domain callers are also gated. No status polling
should call PostgreSQL outside the window, including future M4 authentication
or maintenance jobs. The historical free-runtime monolith does not provide this
schedule and is not the valid launcher for this budget/role contract.

New invitations close at **20:30** (10 minutes to accept, the existing 15-minute
response period and five minutes of margin); questions/follow-ups close at
**20:40** (15 minutes plus five minutes of margin). Enqueue and dispatch recheck
these limits after the configured content-policy check. Unsent questions/invitations that exceed
the cutoff or belong to a previous local operating date are cancelled with a
fixed reason, without creating a new response window or sending blindly on
reopening. Existing sending/uncertain records keep their original reconciliation
behavior. Notices and existing-session confirmation remain possible until 21:00.

Window selection authorizes this implementation, not M3 milestone acceptance,
production publication or a real session transfer. Hosted activation, actual
quota use and overnight/channel recovery remain release verification work.

## Infrastructure candidate

[`infra/aws/free-worker.json`](../infra/aws/free-worker.json) defines one candidate
host, an EC2 service role with `AmazonSSMManagedInstanceCore`, instance profile,
egress-only security group, retained encrypted 4 GiB gp3 session volume and its
attachment. Only Ohio is allowed. The host uses IMDSv2, Standard CPU credits,
encrypted disposable 12 GiB root, no SSH key or ingress and no product URL.
IPv4 is for outbound Internet/SSM connectivity, with no inbound listener exposed.
Build the image off-host. Boot installs Docker; activation is deliberately separate.

Select the VPC, subnet and its matching AZ from a fresh inventory. Supply the
reviewed AMI, base Git revision and source-manifest SHA-256 as template parameters,
never credentials. `SourceRevision` identifies the base commit; `SourceDigest`
and the manifest identify the exact candidate, including local changes.
`ValidateTemplate` passed in Ohio and reported only `CAPABILITY_IAM`. This checks
template syntax; it does not prove resource availability, deployment, least
privilege or application readiness. On the next hosted preflight, cfn-lint 1.60.1
passed both the original and source-manifest templates via an isolated uv tool
cache. Eight scoped security assertions also passed (closed ingress, no SSH key,
IMDSv2, Standard CPU credits, basic monitoring and encrypted/retained storage).
cfn-guard was not executed; those assertions are not a full compliance-engine result.
Fresh AWS reads still showed Free/ACTIVE, USD 100 and no EC2/stacks; the current
official AMI was independently verified as `ami-0df8a753693e6366d` in Ohio.
After explicit login renewal, describe confirmed that the earlier attempt had
created no stack/change set. The new change set passed native validation and was
executed once; the stack reached CREATE_COMPLETE. Live inspection confirmed empty
ingress, Standard CPU credits, encrypted storage and online SSM. CloudTrail has no
configured trail; command/API evidence does not establish a full logging baseline.

Neon project metadata remains readable, but the consumption-history billing API
returned 403 because it requires Launch or above. Project CPU/active counters
explicitly are not billing metrics. Do not subtract them from the 100-CU-hour
allowance or upgrade the plan to obtain metrics. Verify the Free usage in the
console before continuous activation. The user selected the existing development
session. Its old local PID lock has no matching process and remains untouched;
only JSON credential/account files were included in the encrypted transfer.
The hosted revoked-session shutdown released its lock, direct lease and pool;
Neon inspection found zero worker connections/leases, 29 migrations, one expected
account pin and zero experts/calls/escrows. No consultation or financial movement
was used to test this deployment.

The temporary private Neon transfer bucket and scoped credential, its two objects,
and the separate SSM SecureString transfer key were removed/revoked after verified
restore. A stopped-volume encrypted snapshot was restored to a separate encrypted
volume, mounted read-only with `nouuid`, and compared internally: 826 files had
identical content and UID/GID/mode. The verification mount was removed, the volume
detached normally, and the temporary volume/snapshot deleted. This proves storage
recovery for the saved configuration/revoked credentials; it does not prove a
usable WhatsApp login, database recovery or live M10 deadlines. Never activate a
second worker against a verification volume.

The exported Windows Docker artifact used OCI manifest digest
`sha256:509fd57a60768807cf4b77914754cdf4f0773a817d9d9e1fad8360202daa0fa4`.
Linux Docker loaded the same verified archive with image config digest
`sha256:721121b82f3b2d79321090fe6f54a6ba8425ef3faa82b207792f514d9e0a12c8`;
the host pins that immutable config digest. Archive SHA-256 matched before load;
this digest distinction is not a rebuilt or substituted image.

For any future revoked-session repair, keep the hosted service disabled. Use the existing
local operator-only [pairing panel](whatsapp-baileys.md) in a fresh private directory,
preserving the original account pin, after user-approved same-account QR
renewal (performed and transferred for the private 2026-11-13 validation). The human scans via Linked devices; no self-test/consultation message is
required. Stop and drain that exact operator process before encrypted transfer
to AWS; verify the pinned account and one owner before enabling the worker again.

## Private activation after release approval

The 2026-11-20 language release replaced the image of the existing worker with source `195314f` after migration 035. The worker reconnected with the existing session and maintained one database lease. The previous image was retained for coordinated rollback. See [WORKLOG](../WORKLOG.md#2026-11-20--publish-specialist-interaction-language).

1. Build `docker build --target free-worker -t askhuman-worker:<source> .` from
   the reviewed source. Record the source hash, Docker image ID and transfer
   archive SHA-256. Save/load the image through an approved private path; verify
   the archive hash and loaded image ID on the host. Never include env/session
   directories in an image. Use the local immutable `sha256:...` image ID.
2. On the target host, identify the attached session volume by its AWS volume ID
   and NVMe serial. Inspect `lsblk -f` and `blkid` before formatting. Format only
   a confirmed **new empty** volume; never format an existing session filesystem.
   Mount by UUID at `/srv/askhuman` and record it in `/etc/fstab` without `nofail`.
   Failure to mount must prevent activation.
3. Create `/srv/askhuman/config` (root-only) and `/srv/askhuman/whatsapp` (0700,
   container UID/GID 1000). Stop the exact previous session owner before any
   credential transfer. Restore only the specifically authorized paired session
   and immutable `askhuman-account.json` through private encrypted transfer.
   Preserve existing settings/consents. Do not print credentials or pair via QR
   on the product worker. The same account must already be pinned in Neon.
4. Create root-owned 0600 `config/worker.env` with only the required settings:
   `FREE_WORKER_DATABASE_URL` (direct restricted TLS URL),
   `WHATSAPP_ACCOUNT_NAMESPACE`, `WHATSAPP_ACCOUNT_JID`,
   `WHATSAPP_BAILEYS_AUTH_DIR=/var/lib/askhuman/whatsapp`,
   `WHATSAPP_ENABLED=true`, `WHATSAPP_PROVIDER=baileys`,
   `PAYMENTS_ENABLED=false`, `WHATSAPP_PAID_ENABLED=false`.
   No API/migrator/Telegram/wallet credential. The dedicated free worker uses the
   explicit unreviewed first-launch policy; do not supply a synthetic reviewer or
   `PRIVACY_INSPECTOR_URL`. Deploy the compatible API policy at the same release.
5. Create root-owned 0600 `config/image.env` containing
   `FREE_WORKER_IMAGE_ID=sha256:<verified local image ID>`.
   Install [`askhuman-worker.service`](../infra/aws/askhuman-worker.service) in
   `/etc/systemd/system/`, reload systemd, then enable/start only after approval.
   The service requires the mounted filesystem, paired account and absence of a
   residual lock; container limits are 640 MiB RAM/no swap, one CPU and 128 PIDs,
   no capabilities, no published ports and a read-only image. These limits are a
   sizing candidate, not a measured guarantee for a real paired account.
6. Through SSM, probe only inside the container:
   `docker exec askhuman-worker node -e "fetch('http://127.0.0.1:3000/ready').then(r=>process.exit(r.ok?0:1))"`.
   `/ready` returns only status and checks cached channel/worker health without
   database queries. Every other path/method returns 404. Request URLs, headers,
   account identifiers, payloads and credentials are not logged. Logs are bounded.
   A connected socket alone does not make readiness pass.

After healthy activation, enable the service to start the supervisor on boot and
keep it enabled overnight; the supervisor performs the daily start/close itself.
The 2026-11-13 validation installation was removed after the user-authorized teardown. Outside 09:00–21:00,
readiness is deliberately 503 and must not trigger an automatic restart loop or
a database health probe. A clock-independent operator stop still drains and
closes the active runtime. Keep the host clock synchronized.

For a bounded validation, record a hard host/worker stop time and its operator
before activation. Stop at the end, confirm no EC2 remains running, review credit
and Neon consumption and ask whether to retain or remove the test resources.
The proposed template does not implement an unattended billing cutoff.

## Restart, failure and restore

- Normal restart: `systemctl stop askhuman-worker`, confirm Docker exited, record
  pending IDs/deadlines and ensure the local lock is removed, then start again.
  Shutdown drains committed work before releasing the direct advisory lease.
- Lease lost: new processing stops, the socket fails closed, readiness fails and
  a fixed diagnostic is emitted. Graceful shutdown still closes/releases the
  damaged client and removes its owned local lock. The recovery worker
  releases the failed owner and attempts to restart with the same pin within the
  operating window. The normal pairing and ownership checks still apply.
- LINK recovery (deployed 2026-11-20): the worker reads standalone `LINK` messages from authenticated offline batches the
  provider delivers on reconnect. It stages only the code hash, exact message identity, sender and timestamp on the private
  encrypted session volume. The queue is capped at 1,024 entries and discards entries older than 24 hours when it drains. Database admission still
  requires a recognized capability. A recent expired/replaced web code leads to a guidance notice under the existing attempt
  limits. Session history imports and offline consultation replies stay excluded. A fixed staging error indicates the private
  volume needs operator inspection. The hosted release confirmed the new image, readiness HTTP 200, a connected WhatsApp
  session, private queue directory and one database lease. A real queued message during a database outage remains unverified.
- Crash/residual lock: automatic restart intentionally stops at the existing
  lock. Verify the exact host/container and all previous owners are stopped,
  inspect the recorded PostgreSQL advisory lease, then remove only that verified
  stale lock. Never delete a lock just because its PID is absent in a different
  PID namespace. Do not kill unrelated Node processes.
- Restore: stop the owner; take a consistent encrypted session-volume snapshot
  and approved database backup. Record costs/retention, restore to one replacement
  host in the same AZ/Region, verify filesystem permissions, account pin, schema,
  original invitation/operation IDs and deadlines, then activate one owner.
  A filesystem snapshot is not a database backup. Live restore remains unverified.
- Delivery uncertain: preserve the original dispatch/message ID and `sending` or
  uncertain evidence; do not revive or resend it blindly. Existing recovery
  classifies interrupted sends for reconciliation. No deadline is restarted.
- Rollback: stop/drain the worker, verify single ownership, select the previous
  verified image ID and restart only after schema compatibility review. Never
  downgrade migrations automatically. Retain the session volume; explicit cleanup
  must account for retained volumes and snapshots and their ongoing credit use.
  Before detaching a volume or deleting the stack, stop/drain the exact worker,
  verify its exit and unmount the session filesystem. Never force-detach a mounted
  session volume.

## Verification boundary

`test/free-worker.integration.test.ts` exercises the real dedicated composition,
filesystem lock, direct advisory lease and restricted PostgreSQL login with a
synthetic key store/socket. It tests missing pin, changed session, residual lock,
competing owner, actual backend termination and recovery. The process-restart M10
suite now authenticates its child as the worker role, rather than as the database
owner. Its synthetic transport/verdicts do not prove a real channel or admission.
The free flow no longer locks financial rows without a payment service; paid
configuration retains those locks. No financial grants were added.

Session transfer and real hosted process restart passed on 2026-11-13. Real
paired load/capacity, off-computer participant events, coordinated database/M10
recovery and required first-launch controls/journey remain pending; later review
and automatic evaluation are outside the initial release. See WORKLOG,
“Prepare PRD-20 M3 dedicated AWS worker and release candidate”.

Local Linux/amd64 container measurement used the real domain/worker and direct
restricted PostgreSQL login, a synthetic idle socket and no approved privacy
verdict. Under the candidate 640 MiB/one-CPU/no-swap limits, it stayed healthy
for 20 seconds and exited cleanly without OOM; Node RSS at the final sample was
119,046,144 bytes (~113.5 MiB). The image is 175,657,651 bytes (~167.5 MiB).
This is a short idle fixture, not a WhatsApp history/sync, traffic, load or
t3.micro performance benchmark; real paired sizing remains M3.1 pending.
