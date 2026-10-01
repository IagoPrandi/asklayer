# Worklog

## 2026-09-28 — Milestone 1 backend

Status: implemented and verified; awaiting user confirmation before checking the Milestone 1 boxes in the PRD.

Required documents reviewed before implementation:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `PROJETO.md`
- `AGENTS.md`
- `.claude/CLAUDE.md`
- Relevant local `best-practices` skill instructions and references

Delivered:

- Fastify/TypeScript API with `POST /calls`, `GET /calls/:id`, and `POST /calls/:id/messages`.
- PostgreSQL schema for `experts`, `calls`, `messages`, and `telegram_messages`, including UUID identifiers, foreign keys, indexes, and the one-open-call-per-expert database constraint.
- Transactional expert selection, follow-up handling, and unread expert-message delivery.
- Versioned up/down SQL migration and repeatable seed for three experts.
- Docker Compose services for PostgreSQL and the API, with readiness checks and a separate integration-test database.
- Request validation, stable error codes, sanitized production errors, and redacted authorization/cookie logs.
- Integration coverage for creation, topic selection, sequential and concurrent open-call conflicts, one-time answer delivery, follow-ups, validation, and missing calls.
- Local setup, API behavior, verification, and rollback notes in `README.md`.

Verification completed:

- `npm run build` — passed.
- `npm run lint` — passed.
- `npm test` against containerized PostgreSQL — 7 tests passed.
- `npm audit --audit-level=high` — 0 vulnerabilities.
- Docker image build — passed.
- Container smoke test — health, call creation, follow-up creation, and call retrieval passed.

User confirmation was received on 2026-09-28. The Milestone 1 checklist in the PRD is now complete.

## 2026-09-28 — Milestone 2 MCP server

Status: implementation, protocol verification, and Codex CLI validation complete. Codex CLI is the second target client. Direct Claude Desktop validation and user confirmation remain pending, so the Milestone 2 checklist is still unticked.

Required documents reviewed before implementation:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `PROJETO.md`
- `AGENTS.md`
- `.claude/CLAUDE.md`
- Relevant local `best-practices` skill instructions and references
- Official Model Context Protocol server documentation
- Official OpenAI Codex CLI MCP documentation

Delivered:

- Official `@modelcontextprotocol/sdk` integration with Zod input and output schemas.
- Shared definitions for `ask_expert`, `send_followup`, and `get_answer`, including titles, descriptions, structured results, and safety annotations.
- Claude-compatible stdio entry point backed by the existing HTTP API.
- Stateless Streamable HTTP endpoint at `POST /mcp` for Codex CLI, MCP Inspector, and other MCP clients.
- Runtime validation and typed error propagation in the MCP-to-backend HTTP client.
- Project-scoped Codex CLI configuration in `.codex/config.toml` and README setup for Claude Desktop, Codex CLI, and MCP Inspector.

Verification completed:

- `npm run build` — passed.
- `npm run lint` — passed.
- `npm test` against containerized PostgreSQL — 10 tests passed.
- Official MCP Streamable HTTP client discovered and executed all three tools end to end against the database.
- Official MCP stdio client launched the server as a child process, discovered all three tools, and executed `ask_expert` against a test backend.
- Docker image build passed; the recreated API container became healthy and exposed all three tools from `/mcp`.
- Codex CLI `0.155.0-alpha.16.3` loaded the project-scoped configuration and reported the `askhuman` server as enabled.
- A fresh non-mutating `codex exec` session discovered `ask_expert`, `get_answer`, and `send_followup` from the live server.

External checks still required:

- Add the built stdio server to an installed Claude Desktop client and run a conversational call.

## 2026-09-28 — Milestone 3 Telegram bot

Status: code implementation and automated verification complete; live BotFather creation, public webhook registration, expert `/start` onboarding, and user confirmation remain pending. The Milestone 3 checklist in the PRD remains unticked.

Required documents reviewed before implementation:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `PROJETO.md`
- `AGENTS.md`
- `.claude/CLAUDE.md`
- Local `best-practices` skill instructions and relevant references
- Local `security-threat-checklist` skill instructions
- Official Telegram Bot API documentation for `sendMessage`, `ForceReply`, `setWebhook`, and the webhook secret header

Delivered:

- Telegram Bot API adapter using the built-in HTTP client, a bounded request timeout, safe errors, and no token or payload logging.
- Initial Expert Call and follow-up delivery as distinct ForceReply messages.
- Transactional persistence of each outgoing Telegram `message_id` with its call and expert; database changes roll back when delivery fails.
- Authenticated `POST /telegram/webhook` endpoint using constant-time validation of `X-Telegram-Bot-Api-Secret-Token`.
- Reply routing by the sender's `telegram_user_id` plus `reply_to_message_id`, preventing replies from one expert from being attributed to another.
- Expert answer persistence, call transition to `answered`, and idempotent webhook retry handling through the new `telegram_updates` table.
- Safe `200` acknowledgement and sanitized structured logs for unsupported updates, loose messages, unknown replies, duplicates, and replies to closed calls.
- Repeatable up/down migration, typed environment configuration, Docker environment forwarding, webhook setup command, and operational README instructions.

Security gate:

- Protected assets: bot token, webhook secret, expert identity mapping, call/message integrity, and service availability.
- Entrypoints and boundaries: Telegram → webhook → API → PostgreSQL; API → Telegram Bot API; operator environment → webhook setup command.
- Threats and mitigations: forged webhook requests → secret header with constant-time comparison; cross-call or cross-expert attribution → composite expert/reply lookup; Telegram retries → persistent `update_id` deduplication; oversized/malformed input → Fastify schema plus 16 KiB body limit; credential leakage → environment-only secrets and log redaction; upstream hangs → 10-second request timeout.
- Residual risks: the MVP call and MCP endpoints remain unauthenticated and must not be exposed publicly; an external message can be delivered immediately before a rare database commit failure, leaving an untracked Telegram message. Owners: deployment operator and backend maintainer; review before any non-demo deployment.
- No secrets were added to code, tests, documentation, or tracked environment examples.

Verification completed:

- `npm run build` — passed.
- `npm run lint` — passed.
- `npm test` against an isolated containerized PostgreSQL instance — 14 tests passed.
- `npm audit --audit-level=high` — 0 vulnerabilities.
- Docker image build — passed.
- `gitleaks`, `osv-scanner`, and `semgrep` were not installed in the execution environment, so those external scans could not be run.
- Tests cover initial delivery/mapping, delivery rollback, follow-up delivery/mapping, webhook authentication, valid reply routing, retry idempotency, loose-message discard, unknown/cross-expert reply discard, existing call behavior, and both MCP transports.

External checks still required:

- Create the bot through `@BotFather`, provide runtime secrets, and configure a real public HTTPS webhook with `npm run telegram:set-webhook`.
- Replace seed placeholders with real Telegram user IDs and have every demo expert send `/start` to the bot.
- Exercise one real Telegram initial reply and follow-up before the demo.

## 2026-09-29 — External Telegram setup guidance

Status: operational guidance delivered; no application code changed and Milestone 3 remains awaiting live validation and user confirmation.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md`
- `.claude/CLAUDE.md`
- Local `best-practices` and `security-threat-checklist` skill instructions
- Current project environment, Docker, seed, and webhook setup files
- Official Telegram Bot API and ngrok Traffic Policy documentation

Guidance covered BotFather creation, secure local secret handling, pre-webhook expert ID discovery with `getUpdates`, Docker startup, path-restricted HTTPS tunneling, webhook registration and inspection, end-to-end initial call/follow-up validation, and shutdown/rotation procedures.

Clarification delivered: `TELEGRAM_WEBHOOK_SECRET` is operator-generated rather than issued by Telegram; a cryptographically secure PowerShell generation command and safe handling guidance were provided.

Clarification delivered: detailed the expert onboarding flow, why every expert must send `/start`, how `getUpdates` exposes the corresponding numeric Telegram user IDs before webhook activation, and how those IDs map to the three seed variables.

Clarification delivered: confirmed that the schema and integration tests support a single expert and allow more experts later, while documenting that the current seed always inserts three records and that placeholder experts can cause undeliverable calls for their specialties.

## 2026-09-29 — Local Compose port conflict diagnosis

Status: diagnosed; no application or infrastructure configuration was changed.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- Local `best-practices` agent principles

Finding: the unrelated healthy `tyche-postgres` container already publishes host port `5432`, preventing the AskHuman PostgreSQL container from starting. Host port `3000` is free. Recommended remediation: preserve the existing container, set AskHuman's host PostgreSQL port and host-facing database URLs to `55432`, then recreate the AskHuman Compose services.

Follow-up diagnosis: PostgreSQL became healthy on host port `55432`, but the API entered a restart loop with PostgreSQL error `28P01`. The persisted AskHuman volume was initialized with an older password, while the recreated API used the current `.env` password; PostgreSQL initialization variables do not update credentials in an existing data directory. Local administrative access through the container socket was verified, enabling a password reset that preserves the existing database.

Clarification delivered: explained the interactive `psql` password-reset procedure in the PostgreSQL container and confirmed that DBeaver is not required for recovery; DBeaver can connect on `localhost:55432` after the password is synchronized.

Resolution: the health-check command had been copied with Markdown link syntax, and the running containers still held the previous environment because `docker compose restart` does not reload `.env`. Verified the mismatch without exposing credentials, recreated the Compose services without deleting the database volume, and confirmed PostgreSQL and API are healthy. `GET http://127.0.0.1:3000/health` returned `200` with `{"status":"ok"}`.

## 2026-09-29 — Cloudflare Tunnel assessment

Status: guidance delivered; no tunnel or Cloudflare resource was created.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md` and `.claude/CLAUDE.md`
- Local `cloudflare-deploy`, `best-practices`, and `security-threat-checklist` instructions
- Official Cloudflare Tunnel documentation for Quick Tunnels, named tunnels, route configuration, downloads, and limitations

Assessment: Cloudflare Tunnel is suitable and a named, remotely-managed tunnel with only `/telegram/webhook` published is preferred. A Quick Tunnel is acceptable only for a brief test because its random hostname changes, it has no SLA, and it exposes the whole local service unless another routing layer restricts paths. The installed `cloudflared` version is `2025.8.1` and should be updated before the demo under Cloudflare's one-year support policy.

Quick Tunnel preflight: confirmed the local API returns `{"status":"ok"}`, no user-level `.cloudflared` directory or conflicting `config.yml` exists, and `cloudflared` is installed. Provided a session-only webhook registration flow so the temporary TryCloudflare hostname does not need to be persisted in `.env`.

Expert Call delivery diagnosis: the Telegram bot token is valid for `@askhuman_demo_bot`. The B2B SaaS selection returned the old `100000001` placeholder, causing `TELEGRAM_DELIVERY_FAILED`; the database contains both the placeholder Alex Morgan row and a second Alex Morgan row with the real ID from `.env`. Both have zero open calls. No row was deleted without user authorization; removing the verified unused placeholder or fixing seed reconciliation is required before retrying.

Architecture clarification: specialties are currently assigned by the seed (`B2B SaaS`, `Retail Operations`, and `Logistics`) and are used only for initial, exact case-insensitive expert selection from the MCP `topic`. Once a call exists, initial delivery and follow-ups use its stored `expert_id`; inbound Telegram answers are correlated by the sender's `telegram_user_id` plus `reply_to_message_id`, not by specialty.

## 2026-09-29 - Live Telegram reply diagnosis

Status: diagnosed; no application code, database data, or infrastructure configuration was changed. Milestone 3 remains awaiting a correctly threaded live reply and user confirmation.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md`
- Local `best-practices` and `security-threat-checklist` skill instructions

Finding: the Quick Tunnel and Telegram webhook are operational. Telegram update `44324828` reached `POST /telegram/webhook`, but the API logged `ignored_unsupported_update`. The expert sent a standalone text message instead of using Telegram's Reply action on the bot question, so the update lacked the required `reply_to_message_id`. The call `d9625475-22a6-430b-b04d-108e1d7edf61` remains `open`; its outbound mapping exists and it has zero expert messages. The expert can still use Reply on the original bot question; no replacement call is required.

## 2026-09-29 - Telegram Reply guidance requirement

Status: PRD and Milestone 3 updated; implementation remains pending and no milestone checkbox was marked without user confirmation.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md`
- Local `best-practices` skill instructions, including agent principles, architecture guidance, and completion checklists

Decision: initial questions and first follow-ups must tell the expert in English to use Telegram's Reply action. Standalone text from a known expert must remain unattributed and must not change call state; the bot must send an idempotent instructional notice directing the expert back to the original question. Unknown senders remain silently ignored, and the notice must not disclose call data or become a routable question itself.

## 2026-09-29 - Follow-up reply attribution diagnosis

Status: confirmed as a domain-model and response-contract gap; no application code or database schema was changed.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md`
- Local `best-practices` skill instructions and agent principles

Evidence: call `d9625475-22a6-430b-b04d-108e1d7edf61` contains the initial expert answer, user follow-up `24a7d88d-65d5-40e6-a808-613313ec0cde`, and second expert answer in chronological order. Two outgoing Telegram mappings also exist. However, `telegram_messages` maps an outgoing Telegram message only to the call and expert, while an inbound expert message stores only its `call_id`; the replied-to application message is discarded. `GET /calls/:id` always returns `originalQuestion`, filters out user-authored messages, and returns expert answers without a `replyTo` field. Consequently, the API cannot represent or retrospectively prove that the second expert answer belongs to the follow-up rather than the original question.

Recommended causal correction: represent every user prompt, including the original question, as a message; map each outgoing Telegram message to that application message; store the expert message's `reply_to_message_id`; expose the relationship in the API/MCP response; and derive call status from the currently pending prompt so a delayed reply to an older prompt cannot mark a newer follow-up as answered.

## 2026-09-29 - Follow-up reply attribution correction

Status: implementation, migration, automated verification, and local container rollout complete. Milestone checkboxes remain unchanged pending user confirmation and a new live Telegram exchange.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md`
- Local `best-practices` instructions for agent principles, Web2 backends, testing, and code quality
- Local `security-threat-checklist` instructions

Implemented:

- Added reversible migration `003_message_reply_attribution`.
- The initial question is now also persisted as a `user` message.
- Calls now identify their original message and current pending message.
- Every outbound Telegram mapping points to the exact application prompt that produced it.
- Every new expert answer stores the exact prompt it replied to.
- `GET /calls/:id` and MCP `get_answer` now expose `replyTo.messageId`, `replyTo.content`, and `replyTo.kind` (`initial_question` or `follow_up`).
- A delayed answer to an older prompt is retained but does not change an open call with a newer pending prompt to `answered`.
- Sending another follow-up while a question is already pending now fails with `CALL_AWAITING_ANSWER` instead of overwriting conversational state.
- Historical expert answers whose reply relationship was not previously stored remain explicit as `replyTo: null`; no temporal guess is presented as fact.
- Updated the PRD, Milestone 3 acceptance items, README, API client schema, MCP output schema, and integration tests.

Migration and rollout verification:

- Tested migration up with old-format fixture data: Telegram message `2` mapped to the initial question and message `5` mapped to the historical follow-up.
- Tested migration down with old-format fixture data: added columns, constraints, index, and synthetic initial message were removed cleanly.
- Rebuilt and recreated the local API container; PostgreSQL remained healthy and the existing volume was preserved.
- Confirmed `003_message_reply_attribution.up.sql` is recorded in `schema_migrations`.
- Confirmed existing call `d9625475-22a6-430b-b04d-108e1d7edf61` remains `answered`, with Telegram message `2` attributed to the original question and message `5` attributed to follow-up `24a7d88d-65d5-40e6-a808-613313ec0cde`.
- API and PostgreSQL containers are healthy; API logs show no startup or migration errors.

Verification completed:

- `npm run build` - passed.
- `npm run lint` - passed.
- `npm test` - 16 tests passed, including exact follow-up attribution, stale-reply status protection, pending-follow-up rejection, webhook authentication, and idempotency.
- `npm audit --audit-level=high` - 0 vulnerabilities.
- `git diff --check` - passed (only the existing Git LF-to-CRLF notices were emitted).
- `gitleaks`, `osv-scanner`, and `semgrep` are not installed in the environment, so those external scans could not be run.

Security gate:

- Protected assets: call/message integrity, expert identity mapping, reply attribution, and service availability.
- Entrypoints and boundaries: Telegram webhook to API to PostgreSQL, plus API/MCP reads of attributed answers.
- Threats and mitigations: cross-expert attribution remains blocked by the composite expert/Telegram message lookup; stale replies cannot close the current prompt; duplicate updates remain deduplicated by `update_id`; migration refuses incomplete prompt-to-Telegram attribution instead of silently guessing; all SQL remains parameterized.
- Residual risk: reply attribution for expert answers received before this migration is unknowable and is returned as `null`. Owner: backend maintainer; no synthetic attribution should be added without external evidence.
- No secrets or credentials were added to code, tests, documentation, or logs.

Clarification delivered: a new Expert Call creates a new `callId` and its first prompt is identified as `initial_question`; a follow-up reuses the existing `callId`, creates a new prompt message, and is identified as `follow_up`. Expert answers expose this distinction through `messages[].replyTo.kind`. Historical answers whose relationship predates migration 003 remain `replyTo: null`.

Live verification: follow-up message `03e70047-566e-4356-9915-53e208ab0930` received expert answer `141dbf19-7404-41ff-bca0-de370d7bcf5c` (`of course`). The database confirms `reply_to_message_id` points to that follow-up, its prompt content is `Could you clarify your previous answer?`, and its derived kind is `follow_up`. The first `GET /calls/:id` consumed the unread answer as designed; PowerShell's default table rendering collapsed the nested `replyTo` object, and the second GET correctly returned an empty `messages` array.

## 2026-09-29 - Remaining Milestone 3 Telegram guidance and invalid-update handling

Status: implementation, automated verification, documentation, and local container rollout complete. A live Telegram exchange and user confirmation remain pending, so the Milestone 3 checkboxes in the PRD remain unchanged.

Required documents reviewed before implementation:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `PROJETO.md`
- `AGENTS.md`
- `.claude/CLAUDE.md`
- Local `best-practices` instructions for agent principles, Web2 backends, testing, code quality, and completion checks
- Local `security-threat-checklist` instructions

Implemented:

- Initial questions and follow-ups now include a short English instruction telling the expert to use Reply directly on that Telegram message.
- The persisted application prompt remains unchanged; the instructional text is transport-only and is not returned as part of the domain question.
- Standalone text from a known expert is discarded and triggers a non-replyable instructional notice instead of creating an expert answer.
- Guidance delivery is deduplicated through the existing persistent `telegram_updates.telegram_update_id` key, so normal Telegram retries do not send duplicate notices.
- Guidance notices are not inserted into `telegram_messages`, cannot be resolved as answer targets, and do not alter call state.
- Standalone messages from unknown senders, invalid cross-expert replies, and unsupported updates continue to receive a generic successful acknowledgement without exposing call or expert data.
- Operational logs record only the update ID and outcome reason; message content and call data are omitted.
- Updated the Telegram behavior documentation in `README.md`.

Verification completed:

- `npm run build` - passed.
- `npm run lint` - passed.
- `npm test` with the isolated test database - 18 tests passed across 3 test files.
- Tests cover instructions on initial questions and follow-ups, one notice for a retried standalone message, no answer or routable mapping for notices, silent unknown-sender handling, cross-expert reply rejection, and the real Telegram adapter's ForceReply/non-ForceReply payload distinction.
- `npm audit --audit-level=high` - 0 vulnerabilities.
- `git diff --check` - passed; only existing LF-to-CRLF working-tree notices were emitted.
- Docker image build and API service recreation passed; PostgreSQL remained healthy, its volume was preserved, and `GET /health` returned `{"status":"ok"}`.
- `gitleaks`, `osv-scanner`, and `semgrep` are not installed in the environment, so those external scans could not be run.

Security gate:

- Protected assets: call/message integrity, expert identity mapping, Telegram bot availability, and confidentiality of call metadata.
- Entrypoints and trust boundaries: Telegram webhook to API to PostgreSQL, plus API to Telegram Bot API for instructional notices.
- Threats and mitigations: forged requests remain blocked by the webhook secret; duplicate retries are deduplicated by `update_id`; unknown senders receive no response message; notices contain no call data and are not routable; cross-expert mappings remain rejected; all SQL remains parameterized; logs omit message content and credentials.
- Residual risk: Telegram does not provide an idempotency key for `sendMessage`, so a rare process or database commit failure after Telegram accepts a notice could allow a later retry to send it again. Owner: backend maintainer; use a durable outbox and reconciliation before non-demo deployment if stronger delivery guarantees are required.
- No secrets or credentials were added to code, tests, documentation, or logs.

Final consistency review:

- Confirmed that the domain question stored in `messages.content` is not polluted by transport instructions.
- Confirmed that only answerable question deliveries receive ForceReply and a `telegram_messages` mapping.
- Confirmed that guidance notices neither change call status nor become valid reply targets.
- Confirmed that Milestone 3 checklist items were not marked without user confirmation.

## 2026-09-29 - Milestone 3 live-validation instructions

Status: validation runbook prepared; no application code or milestone checkbox changed.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `README.md`
- `WORKLOG.md`
- Local `best-practices` instructions and agent principles

Environment preflight:

- The API and PostgreSQL Compose services are healthy.
- Telegram bot token, webhook secret, webhook URL, seeded expert ID, and isolated test database URL are configured without exposing their values.
- `cloudflared` is running as a Quick Tunnel to `http://127.0.0.1:3000`.
- The public URL currently stored in `TELEGRAM_WEBHOOK_URL` is not reachable, and a Telegram `getWebhookInfo` diagnostic timed out. Before live validation, restart the Quick Tunnel, capture its new HTTPS hostname, update the session webhook URL, and run `npm run telegram:set-webhook` again.

Validation scope documented:

- Initial question delivery with the English Reply instruction.
- Standalone known-expert text rejection plus one non-replyable guidance notice.
- Initial answer attribution as `initial_question`.
- Follow-up delivery and attribution as `follow_up`.
- Delayed reply to the initial question retained without closing the pending follow-up.
- One-time consumption behavior of `GET /calls/:id`.

The Milestone 3 checklist remains unchanged pending completion of the live exchange and explicit user confirmation.

## 2026-09-29 - Milestone 3 user acceptance

Status: complete. The user confirmed that the live Telegram validation results were correct, and all Milestone 3 checklist items are now marked complete in the PRD.

Required documents reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `AGENTS.md`
- `.claude/CLAUDE.md`
- `WORKLOG.md`
- Local `best-practices` instructions and agent principles

User-confirmed live behavior:

- Initial questions and follow-ups include the English Reply instruction.
- Standalone text from a known expert is not stored and receives the instructional notice.
- Initial and follow-up answers retain their exact prompt attribution.
- A delayed reply to an older prompt does not close the currently pending prompt.
- Invalid messages and unknown senders are ignored without exposing call data.

Checklist update:

- Confirmed the four previously marked refined acceptance items remained checked.
- Marked the remaining invalid-message and unknown-sender handling item complete.
- Confirmed that every Milestone 3 item is checked and no Milestone 4 item was changed.

## 2026-09-30 - Codex CLI B2B SaaS expert interaction simulation

Status: complete. A user-to-expert interaction was run through Codex CLI and the AskHuman MCP server, and the simulated user was explicitly declared satisfied after the expert's follow-up answer.

Required documents reviewed before and during the task:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- `AGENTS.md` and `.claude/CLAUDE.md` when present
- The `.claude/skills` directory was inspected; no local skill specifically applied to a Codex CLI conversation simulation.

Interaction completed:

- Confirmed the API and PostgreSQL services were healthy and Codex CLI listed the `askhuman` MCP server as enabled.
- Opened Expert Call `43353388-bd86-410f-9315-7d9f0ba63d1e` for the exact `B2B SaaS` specialty.
- Asked how an early-stage workflow automation SaaS should choose between founder-led outbound and product-led growth.
- Retrieved the expert's initial Telegram reply through `get_answer`.
- Sent a follow-up asking for an eight-week, 20-prospect repeatability experiment and numerical thresholds.
- Retrieved the expert's final Telegram reply through `get_answer`; no additional follow-up was sent because the simulated user was satisfied.

Final consistency review:

- The call ended in `answered` status with two expert answers and zero unread expert messages.
- The first answer is attributed to `initial_question`; the second is attributed to `follow_up`.
- Both expert answers were delivered to the agent exactly once.
- No PRD milestone checkbox was changed because the user confirmed conversational satisfaction, not milestone acceptance.
- No application code or configuration was changed.

## 2026-09-30 - B2B SaaS chat attribution review

Status: complete. The persisted four-message conversation for Expert Call `43353388-bd86-410f-9315-7d9f0ba63d1e` was reconstructed and its author and prompt attribution were verified.

Required project context reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- The `.claude/skills` directory; no local skill was needed for this read-only attribution review.

Verification result:

- Both Telegram replies were identified as expert messages from the call's selected expert, Alex Morgan.
- The first answer's `reply_to_message_id` references the initial question.
- The second answer's `reply_to_message_id` references the follow-up question.
- Author attribution comes from the Telegram sender-to-expert mapping; `reply_to_message_id` independently identifies the exact prompt answered.
- No application code, configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Codex-compatible expert answer text output

Status: implementation, automated verification, container rollout, and live Codex CLI compatibility validation complete. No PRD milestone checkbox was changed because milestone acceptance was not requested or confirmed.

Required documents and instructions reviewed before implementation:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- `PROJETO.md`
- `AGENTS.md` and `.claude/CLAUDE.md` when present
- `README.md` and `WORKLOG.md`
- Local `best-practices` instructions for agent principles, code quality, Web2 backends, testing, and completion checks
- The `openai-docs` skill and current official OpenAI MCP tool-result guidance

Implemented:

- `get_answer` continues to return its existing typed `structuredContent` unchanged.
- Its model-visible text `content` now contains the human-readable status summary followed by a JSON serialization of the same structured result.
- The mirrored text includes the call status, expert identity, exact expert messages, and exact `replyTo` attribution, including `initial_question` versus `follow_up`.
- The JSON text is derived from the same result object rather than constructed separately, preventing divergent sources of truth.
- README now documents the compatibility behavior for MCP clients that consume text only.

Regression coverage:

- The Streamable HTTP MCP integration test verifies that text contains the exact expert answer and answered prompt.
- The test parses the JSON from text and requires deep equality with `structuredContent`.
- The same equivalence is verified after message consumption, when the returned messages array is empty.
- The first focused test invocation did not start because `TEST_DATABASE_URL` was not exported; it passed after loading the repository `.env` into the command process without printing values.
- Initial test helper code passed runtime tests but failed strict lint narrowing; it was replaced with explicit `unknown` and record type guards without disabling rules or using `any`.

Verification completed:

- Focused MCP integration suite: 16 tests passed.
- Full test suite: 18 tests passed across 3 test files.
- `npm run build`: passed.
- `npm run lint`: passed.
- `npm audit --audit-level=high`: 0 vulnerabilities.
- `git diff --check`: passed; only existing LF-to-CRLF working-tree notices were emitted.
- Docker API image rebuilt and service recreated while preserving the PostgreSQL volume; both services are healthy and `GET /health` returns `{"status":"ok"}`.
- Live Codex CLI validation against the rebuilt Streamable HTTP endpoint successfully read `callId`, `status`, expert name `Alex Morgan`, and an empty messages-array length from the tool text. The old summary-only text did not contain the expert name or messages array.

Final consistency review:

- No database schema, HTTP API response, MCP output schema, or delivery semantics changed.
- `get_answer` remains state-changing and correctly retains `readOnlyHint: false`.
- No fake expert response was added to the real conversation history for validation.
- No secrets, credentials, Telegram identifiers, or private environment values were added to code, tests, documentation, or logs.
- The compatibility change follows official guidance to return enough model-readable text for the workflow while preserving structured data.

## 2026-09-30 - User-visible expert attribution guarantee assessment

Status: complete. The MCP output contract, server instructions, and current official OpenAI guidance were reviewed to determine whether generated chat answers are guaranteed to attribute expert content.

Required context reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- The `.claude/skills` directory
- The `openai-docs` skill and current official OpenAI documentation for MCP server instructions, tool results, skills, and plugin testing
- `src/mcp/server.ts`

Conclusion:

- Data provenance is deterministic: `get_answer` returns the selected expert's name and specialty, marks each returned message as authored by `expert`, and provides the exact answered prompt through `replyTo`.
- User-visible attribution is not currently deterministic: neither the server instructions nor the `get_answer` description requires the model to name the expert or distinguish quotation from synthesis in its final response.
- Model instructions, tool descriptions, and skills can strongly guide attribution but remain model behavior that requires evaluation; they do not constitute an enforcement boundary.
- A strict guarantee requires deterministic rendering or post-processing outside the model, using the structured expert metadata and message provenance. A plugin skill plus attribution evaluations can improve reliability when free-form synthesis remains desired.
- No application code, configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Root cause of missing expert content in Codex CLI output

Status: complete. The raw Codex CLI session event was compared with the local MCP result and current official OpenAI MCP guidance.

Required context reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- The `.claude/skills` directory
- The `openai-docs` skill and official OpenAI MCP tool-result documentation

Root cause:

- The AskHuman MCP server returned the full expert response in `structuredContent` and only a count/status summary in the text `content` blocks.
- The Codex CLI session's generated MCP bridge iterated only over `result.content` and did not forward `result.structuredContent` into the model-visible tool output.
- Consequently, the expert response was lost at the Codex-side adapter boundary in this run, before the model produced its final message.
- The primary observed failure is therefore in the Codex CLI/tool-bridge handling, while the MCP response design made the integration fragile by not duplicating essential answer data into textual `content`.
- Official OpenAI guidance states that structured content is model-visible and recommends returning enough information for the model to complete the workflow; compatibility guidance also demonstrates duplicating structured values into the `content` array.
- Recommended project-side mitigation: include the exact expert, message, and `replyTo` data in both `structuredContent` and text `content`, then add an end-to-end Codex CLI regression test.
- No application code, configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Codex CLI session transcript reconstruction

Status: complete. The persisted Codex CLI session records for Expert Call `43353388-bd86-410f-9315-7d9f0ba63d1e` were inspected and the user-visible exchange was reconstructed.

Required project context reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- The `.claude/skills` directory; no local skill applied to transcript inspection.

Findings:

- The demonstration used separate non-interactive `codex exec` sessions rather than one continuous Codex chat.
- The initial expert call, answer retrieval, follow-up submission, and final answer retrieval each used an explicit technical instruction.
- One initial `get_answer` attempt failed because Codex omitted the required `callId`; the corrected attempt succeeded.
- Codex displayed status summaries but did not display the expert's substantive answers.
- Automatic session context such as plugin recommendations, repository instructions, and environment metadata is excluded from the user-facing transcript because it was not typed as part of the simulated conversation.
- No application code, configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Clarification of Codex answer handling in the B2B SaaS simulation

Status: complete. The actual Codex CLI output was compared with the MCP `get_answer` result construction.

Required project context reviewed:

- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`)
- The `.claude/skills` directory; no local skill was applicable to this read-only behavior review.

Clarification:

- `get_answer` places the expert's exact message, author role, expert metadata, and replied prompt in MCP `structuredContent`.
- The tool's plain-text `content` contains only a count/status summary.
- During this simulation, Codex CLI printed only the summary and did not reproduce or paraphrase the expert's substantive answer in its final output.
- The follow-up was composed by the outer orchestration after recovering the exact persisted answer from PostgreSQL, then Codex CLI was instructed to submit that already-composed follow-up through `send_followup`.
- The previously displayed transcript came directly from persisted message content and was therefore verbatim, apart from the explicitly shortened first answer in the presentation.
- No application code, configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Proposal assessment for answer validation and expert session feedback

Status: documentation updated for evaluation only; no application behavior, payment flow, or milestone completion state changed.

Required documents and instructions reviewed:

- `AGENTS.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions for agent principles and architecture
- Local `checkout-batch-flow` instructions were inspected and determined not to apply to this proposal

Documentation changes:

- Defined an internal Answer Validation Gate between expert submission and delivery to the external agent.
- Defined validity narrowly as whether a response addresses its corresponding question, explicitly excluding factual correctness, truth, completeness, and comparative quality.
- Required fail-closed handling for pending or inconclusive validation results.
- Made `valid` status a prerequisite for both external delivery and payment eligibility.
- Defined a complete session and the expert's final consolidated feedback, including per-response outcomes and clearly separated eligible, processing, paid, failed, and ineligible amounts.
- Added traceability, idempotency, dispute, and open-decision requirements for a future implementation.
- Added unchecked acceptance criteria only; no existing or proposed milestone was marked complete without user confirmation.

Final consistency review:

- The broad product proposal now consistently separates response validity from factual accuracy.
- The current Telegram MVP remains documented as delivering routed answers directly; the new gate is explicitly identified as an unimplemented evolution that would replace that behavior if approved.
- Payment remains outside the current Telegram MVP scope, while the broader product document describes how future eligibility would depend on a finalized validity decision.
- No source code, database schema, API contract, runtime configuration, or existing milestone checkbox was changed.

## 2026-09-30 - Product roadmap and implemented PRD scope review

Status: documentation reviewed and findings reported; no product behavior or milestone completion state changed.

Required documents and instructions reviewed:

- `AGENTS.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions for agent principles

Findings:

- The implemented PRD's main capability is the structured MCP-to-Telegram expert consultation loop, including attributed replies and follow-ups.
- The Answer Validation Gate and consolidated session feedback are documented as the next major proposed evolution and remain unimplemented.
- The broader product roadmap additionally calls for multi-expert routing, reusable licensed Knowledge Objects, deterministic pricing, attribution bonuses, and restricted USDC settlement through Solana.
- No source code, runtime configuration, or milestone checkbox was changed.

Final consistency review:

- The report distinguishes implemented MVP behavior from proposed PRD evolution and the broader `PROJETO.md` vision.
- No feature described only as proposed or future work was represented as implemented.

## 2026-09-30 - Solana feature mapping review

Status: product architecture reviewed and findings reported; no implementation or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions for agent principles, hybrid architecture, and Web3 contracts

Findings:

- Solana is planned for bounded USDC budget authorization, direct settlement, platform fees, usage bonuses, and replay-safe payment records.
- It is also planned for cryptographic commitments and wallet signatures for Knowledge Object versions, license/access receipts, provenance, and references to expert credentials.
- Answer validation, semantic search, expert matching, private content, and LLM synthesis remain off-chain; Solana can verify signed decisions and enforce payment invariants but cannot prove factual correctness.
- The current Telegram PRD explicitly keeps payments and Solana outside its implemented scope.

Final consistency review:

- Planned on-chain responsibilities were kept separate from implemented MVP behavior and off-chain product responsibilities.
- No source code, documentation other than this required worklog entry, configuration, or milestone checkbox was changed.

## 2026-09-30 - Expert compensation mechanism analysis

Status: product mechanism analyzed and an MVP recommendation prepared; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions for agent principles, hybrid architecture, and Web3 contracts

Findings:

- A single shared prize or a purely decreasing reward creates a speed-versus-quality conflict and can leave late but useful responses unpaid.
- An increasing posted price can attract supply but encourages experts to wait unless early participation receives price protection or another guaranteed advantage.
- The recommended mechanism separates a guaranteed base payment for each valid reserved response, a speed bonus, and a later utilization bonus.
- A limited-slot ascending offer with a uniform clearing-price top-up protects early participants from receiving less than later participants while preserving the incentive to reserve a slot promptly.
- Eligibility should initially measure whether the response addresses the question, not universal factual correctness; objective, subjective, and predictive questions require different quality mechanisms.
- Initial prices should use deterministic specialty and effort tiers, urgency and scarcity rules, and a hard per-call budget rather than a price invented by the LLM or one fixed value for every topic.

Final consistency review:

- The recommendation is compatible with the proposed Answer Validation Gate, deterministic Pricing Engine, attribution bonus, and bounded payment authorization in `PROJETO.md`.
- Payments remain outside the implemented Telegram MVP described by the current PRD.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - First-response price-lock compensation clarification

Status: the compensation model analysis was corrected to reflect the user's intended first-response trigger; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions and agent principles

Clarified mechanism:

- The reward grows only while the call has no qualifying response.
- The first qualifying response freezes the reward and starts a bounded admission window for additional experts.
- Experts admitted during that window must answer the complete question history available when they join.
- The expert cohort must be locked when the admission window ends; later follow-ups are routed to that cohort rather than reopening admission indefinitely.
- The work covered by the locked reward must be bounded. Either the session advertises a maximum number of follow-ups and duration, or each follow-up receives a separately authorized reward tranche.
- Freezing on an unvalidated submission would allow a low-effort response to manipulate the price, so the trigger must be a qualifying response or a provisional lock that is deterministically reversed after invalidation.

Final consistency review:

- The clarification replaces the prior assumption that the price continued increasing until all target slots were filled.
- The revised model remains compatible with the proposed Answer Validation Gate and deterministic Pricing Engine.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Expert compensation design synthesis

Status: compensation alternatives were consolidated into a concrete MVP mechanism and product trade-offs; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers mechanism design or expert-market pricing

Outcome:

- Recommended separating a guaranteed base payment per admitted valid response, a first-response speed bonus, and a capped attribution or utilization bonus.
- Recommended a deterministic price that rises only until the first qualifying response, then locks and opens a short, limited-slot response window without dividing one shared prize.
- Defined validity as addressing the question rather than universal factual correctness, with different evaluation options for objective, subjective, and predictive questions.
- Recommended pricing by effort, specialty scarcity, urgency, and bounded session scope, calibrated from observed acceptance and latency rather than using one fixed price for every topic.
- Identified required protections against low-effort trigger submissions, sybil participation, copying, unlimited follow-ups, duplicate payment, and unbounded buyer spend.

Final consistency review:

- The recommendation is consistent with the future Answer Validation Gate, deterministic Pricing Engine, utilization bonus, and bounded payment authorization described in the product documents.
- Payment remains outside the implemented Telegram MVP.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Access-triggered expert payment correction

Status: the proposed utilization bonus was removed from the recommended compensation mechanism; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers this product-mechanism correction

Corrected mechanism:

- Access or delivery to the external model is the billable event; every valid answer released to the model receives its disclosed payment.
- A utilization decision after disclosure is not a reliable payment condition because the model has already received the knowledge and the distinction between reading and using it is subjective.
- Validation occurs before external delivery; payment must be authorized or settled before the answer is returned to the model, and payment failure must prevent delivery rather than silently exposing unpaid content.
- Compensation is limited to a deterministic per-answer price plus any explicitly announced speed component; there is no post-delivery utilization bonus.
- The buyer's maximum authorization must cover every answer that can be admitted, the maximum speed component, and the platform fee.

Final consistency review:

- This correction conflicts with the utilization-bonus language currently present in `PROJETO.md`; that document was not changed because the user requested analysis rather than a documentation rewrite.
- The correction remains outside the implemented Telegram MVP.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Reputation-backed answer quality incentive

Status: verified attribution and expert reputation were incorporated into the compensation analysis as the primary quality incentive; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers reputation-market mechanism design

Findings:

- Persistent attribution gives verified experts reputational exposure and provides a non-financial incentive to answer carefully, disclose uncertainty, and decline questions outside their competence.
- Career and identity verification materially reduce low-cost sybil attacks, although they do not eliminate collusion, compromised accounts, or poor judgments by legitimate experts.
- Monetary incentives can therefore focus on availability and speed, while reputation addresses long-term answer quality and the validation gate enforces minimum delivery eligibility.
- Expert accountability must attach to the exact, versioned original answer, not to an external model's paraphrase or synthesis.
- Reputation should be specialty-specific, evidence-based, appealable, and resistant to popularity voting; disagreement or a minority view must not automatically count as poor quality.
- Speed incentives should remain bounded so they do not exceed the expected reputational cost of publishing a careless answer.

Final consistency review:

- The mechanism remains compatible with per-answer payment before external delivery and with persistent response attribution.
- Verified identity and career review reduce, but do not replace, admission limits, audit trails, dispute handling, and duplicate-account controls.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Cold-start pricing correction

Status: the initial pricing recommendation was simplified to avoid unsupported dynamic pricing before market data exists; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers marketplace cold-start pricing

Corrected recommendation:

- Launch with one fixed, publicly disclosed per-answer price in a narrowly bounded call format, optionally accompanied by a small fixed first-response bonus.
- Treat the initial price as a manually chosen experiment informed by expert interviews and observed participation, not as an estimate produced by an unsupported pricing algorithm.
- Collect offer, notification, acceptance, response, validation, payment, specialty, and latency events before introducing topic-, scarcity-, urgency-, or acceptance-based adjustments.
- Introduce deterministic pricing tiers first and adaptive pricing only after cohorts have enough observations to estimate supply behavior without overfitting sparse data.
- Preserve a fixed maximum number of answers and a preauthorized budget throughout the cold-start phase.

Final consistency review:

- The recommendation removes the premature assumption that dynamic pricing is suitable at launch.
- The current dynamic Pricing Engine language in `PROJETO.md` remains a future-state proposal and was not edited in this analysis-only task.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Expert compensation system synthesis

Status: the agreed compensation mechanism was consolidated into one MVP specification and one data-driven evolution path; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers compensation mechanism synthesis

Consolidated decisions:

- The MVP pays a disclosed fixed amount for every admitted valid answer before that answer is released to the buyer's model.
- The reward is not divided among respondents, and post-delivery utilization does not affect compensation.
- A small fixed first-valid-answer bonus may reward speed; verified persistent attribution provides the primary long-term quality incentive.
- Expert identity, career, and specialty verification raise the cost of disposable or duplicate accounts.
- The expert is accountable only for the immutable, versioned original answer, not for the model's synthesis or paraphrase.
- The call has limited slots, a bounded response window, explicit follow-up scope, and a preauthorized maximum budget.
- Initial pricing is fixed and experimental; deterministic tiers and dynamic increases are deferred until comparable call data supports them.

Final consistency review:

- The synthesis excludes the previously proposed utilization bonus and launch-time dynamic pricing.
- Current product-document language that still describes those future mechanisms was not edited in this chat-only synthesis task.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Shared reward-pool correction

Status: the prior synthesis was corrected because per-answer fixed compensation had been presented as agreed despite remaining a recommendation rather than a user-confirmed decision; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers shared-bounty mechanism design

Corrected direction:

- Each call can authorize one fixed expert reward pool, divided among all valid responses received within a disclosed response window.
- The model avoids rejecting an expert merely because another response filled a slot while work was in progress; there is no response-count cutoff during the advertised window.
- The buyer's expert cost remains bounded regardless of response count, while each expert's final share necessarily varies with the number of valid respondents.
- Fixed buyer cost, unlimited paid respondents, and a guaranteed minimum payment per respondent cannot all be provided simultaneously; the shared-pool design chooses fixed cost and open participation, accepting payout dilution.
- Because final equal shares are unknown until the window closes, strict pay-before-delivery requires holding responses privately, calculating and settling all shares at close, and then releasing the batch to the buyer's model.
- A first-response bonus funded from inside the pool can reward speed without increasing the authorized buyer cost.
- Verified identity, career checks, persistent attribution, and reputation reduce low-cost spam and sybil participation but do not remove the need for validity checks and transparent live participation information.

Final consistency review:

- This entry supersedes the earlier synthesis statement that a shared reward pool had been rejected as an agreed product rule.
- The precise split formula, window trigger, first-response bonus, and delivery timing remain product decisions to confirm.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Weighted shared-pool compensation refinement

Status: the first-response bonus was removed and a bounded weighted distribution model was analyzed; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers weighted compensation or reputation scoring

Refined mechanism:

- There is no discrete first-valid-answer bonus because it can overreward a fast low-quality response.
- The buyer authorizes one fixed reward pool, preserving a bounded total expert cost.
- Every valid response receives an equal base portion of the pool; only the remaining portion is allocated proportionally using bounded reputation, answer-quality, and response-time weights.
- Response time is a gradual, low-weight factor rather than a winner-take-all event, so speed cannot dominate answer quality.
- Reputation is specialty-specific, sample-size adjusted, appealable, and initialized from a neutral prior for new verified experts to avoid a self-reinforcing incumbency advantage.
- Internal quality evaluation occurs while answers remain private and before payment and delivery, under a published rubric that measures relevance, completeness, reasoning, evidence, clarity, and calibrated uncertainty without treating agreement with the model or majority as truth.
- Because the final respondent count and weights are known only at window close, payouts are calculated and settled as a batch before responses are released to the buyer's model.
- During the cold start, equal splitting should remain the actual payment rule while reputation and quality scores run in shadow mode for calibration; weighted payouts should begin only after evaluation reliability and dispute handling are validated.

Final consistency review:

- This entry supersedes all earlier suggestions of a first-response bonus.
- The fixed shared pool, open participation window, attribution, and pay-before-external-delivery principles remain unchanged.
- Exact coefficients are hypotheses for later calibration rather than launch-time facts.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Final compensation-logic synthesis

Status: the currently agreed expert-compensation proposal was consolidated after all conversational corrections; no application behavior or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory; no local skill specifically covers compensation-system synthesis

Final synthesized proposal:

- Each call has one fixed, preauthorized expert reward pool, so the buyer's maximum expert cost does not grow with the number of respondents.
- Verified experts join during a disclosed admission window and every admitted expert may answer until the disclosed submission deadline; the call does not close merely because another answer arrived.
- Answers remain private until the window closes, are screened for minimum validity and integrity, and are paid before being released as a batch to the buyer's model.
- There is no utilization bonus and no discrete first-response bonus.
- During cold start, the pool is divided equally among all valid answers.
- After sufficient calibration data exists, part of the pool may remain equally divided while the remainder is distributed using bounded, transparent weights for blind answer-quality evaluation, specialty-specific reputation, and response time, with quality dominant and time minor.
- Expert accountability attaches to the immutable original answer and not to the external model's later synthesis.
- New experts start from a neutral reputation prior, scoring is sample-size adjusted and appealable, and disagreement with the model or majority is not itself a negative signal.
- Pricing tiers or dynamic call-level pricing are deferred until observed marketplace data can support them.

Final consistency review:

- The synthesis excludes superseded recommendations for per-answer fixed buyer cost, utilization bonuses, launch-time dynamic pricing, and first-response bonuses.
- Exact pool values, windows, quality rubric, weighting coefficients, and calibration thresholds remain product parameters to validate.
- No source code, runtime configuration, or PRD milestone checkbox was changed.

## 2026-09-30 - Shared-fund compensation documentation update

Status: `PROJETO.md` was updated to consistently describe the revised compensation system; `PRD-MVP-Hackathon-Telegram.md` received only the requested precedence note. No application behavior or milestone state changed.

Required documents and instructions reviewed before editing:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions for agent principles, hybrid architecture, Web3 contracts, and completion checks

Documentation changes:

- Replaced per-answer base payments, utilization bonuses, first-response bonuses, limited slots, and launch-time dynamic pricing with one fixed, preauthorized reward pool per call.
- Defined separate participation and submission windows so every verified expert admitted on time may answer without being rejected because another response arrived first.
- Defined equal division among valid answers during cold start and a later bounded formula combining an equal portion with quality-, specialty-reputation-, and time-weighted allocation only after shadow-mode calibration.
- Separated binary validity from blind graded quality evaluation and made expert accountability attach only to the immutable original answer.
- Required private retention, a single versioned allocation manifest, financial verification, settlement finality, and only then batch release to the Knowledge Agent and external buyer model.
- Made the Solana payment program the final authority for recalculating the registered distribution formula from finalized signed inputs; off-chain calculation is a preview rather than a second financial source of truth.
- Defined future Knowledge Object reuse as a new paid access before release, not a post-delivery utilization bonus.
- Added explicit handling for follow-up rounds, zero-valid-answer calls, deterministic rounding, platform fees, pre-settlement score contests, partial-payment risk, dilution, cold start, scoring bias, collusion, and future pricing.
- Updated the architecture, Solana responsibilities, business model, future product demonstration, and open risks to match the same invariants.
- Added one non-operative precedence note to the current Telegram PRD. Its scope, milestones, acceptance criteria, and runtime behavior were not edited.

Verification and consistency review:

- Searched `PROJETO.md` for legacy bonus, slot, utilization, dynamic-pricing, and per-answer payment language after editing.
- Confirmed that any remaining mentions either explicitly reject the superseded mechanism or describe paid access to a future Knowledge Object.
- Confirmed that the current Telegram MVP remains explicitly separate from the proposed future compensation system.
- No source code, runtime configuration, dependency, or PRD milestone checkbox was changed.

## 2026-09-30 - Payment-architecture critique assessment

Status: the supplied Solana, x402, and agent-budget critique was assessed against the current product design; no product document, application behavior, or milestone state changed.

Required documents and instructions reviewed:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain the required `PRD.md` filename)
- `PROJETO.md`
- `README.md`
- `WORKLOG.md`
- The `.claude/skills` directory
- Local `best-practices` instructions for agent principles, hybrid architecture, Web2/Web3 boundaries, governance, and completion checks
- Local `security-threat-checklist` instructions because the proposal affects authorizations, custody, settlement, and value transfer
- The supplied external critique in `Pasted text.txt`

Assessment:

- Solana as the settlement layer, USDC, off-chain private content, limited delegation, deterministic distribution, finality before release, and the separation between semantic validation and financial enforcement are already represented in `PROJETO.md`; those parts of the critique validate the design rather than require a redesign.
- x402 `exact` is a relevant optional HTTP payment adapter for fixed-price Knowledge Object access. It should not become the financial source of truth or be presented as part of MCP itself.
- x402 `upto` on Solana currently authorizes one request through an escrowed payment channel and fixes distribution to one `payTo`. It therefore does not replace the multi-recipient Expert Call payment program and is a poor fit for the first long-running asynchronous call flow.
- A reusable on-chain Agent Budget is a meaningful later autonomy feature, but basic SPL-token delegation alone does not provide expiry, merchant allowlists, per-call reservations, or multiple independent delegates. Those policies require a program-controlled vault or smart-wallet policy layer.
- The most important uncovered risk is that token delegation caps authority but does not reserve funds. A buyer can move the USDC or revoke the delegate after experts start work, causing settlement failure. The next payment design should prefer a call-scoped on-chain escrow, or an atomic reservation from a reusable budget, at call opening.
- Custodial platform credit remains unnecessary for the proposed architecture and would add security, reconciliation, trust, and jurisdiction-dependent regulatory obligations.

Authoritative specifications checked:

- Solana spend permissions: delegation is capped and revocable, preserves owner custody, permits only one delegate per token account, and a new approval replaces the previous delegate.
- x402 Foundation SVM `exact`: payment resolves to one `payTo`, supports a sponsored fee payer, and grants access after settlement.
- x402 Foundation SVM `upto`: each authorization is single-use, escrows the ceiling, refunds the remainder, and mandates a single 100% `payTo` distribution.

Final consistency review:

- The assessment preserves the current Telegram MVP boundary: payments, Solana, Knowledge Objects, and multi-expert economics remain outside its scope.
- No existing milestone checkbox was changed because this was an analysis task and the user has not confirmed a milestone.
- Existing uncommitted edits in `PRD-MVP-Hackathon-Telegram.md`, `PROJETO.md`, and `WORKLOG.md` were preserved; this task only appended this worklog entry.

## 2026-09-30 - Payment architecture applied to PROJETO.md

Status: the conclusions of the payment-architecture critique assessment were applied to `PROJETO.md` after user confirmation. No source code, runtime configuration, dependency, or PRD milestone checkbox was changed.

Required documents and instructions reviewed: `AGENTS.md`, `.claude/CLAUDE.md`, `PRD-MVP-Hackathon-Telegram.md` (scope and payment sections; the repository has no `PRD.md`), `PROJETO.md`, `WORKLOG.md`, and the `.claude/skills` directory.

Changes in `PROJETO.md`:

- Replaced the "delegation only" payment model with a call-scoped on-chain escrow vault funded at call opening, with the unused balance refunded at closing. Rationale: token delegation caps authority but does not reserve funds, and an SPL token account supports a single delegate.
- Added the section "Pagamento por agentes: x402, cofre e orçamento": responsibility split between Solana/USDC, vault, x402, payment program, and MCP; x402 `exact` for Knowledge Object access; `upto` deferred; reusable agent budget as an evolution; custodial platform balance rejected.
- Added a Knowledge API x402 adapter component and the 402 step in the architecture diagram.
- Added open risks: budget immobilization and x402 / payment-channel maturity.
- Added x402 and payment-channels references.

Verified against the x402 Foundation SVM `exact` specification: a single `payTo`, exactly one matching transfer, a sponsored fee payer. The fee split between expert and platform is therefore assigned to the payment program, and compatibility with a vault-owned `payTo` is flagged for testnet validation.

The Telegram MVP boundary is unchanged: payments, Solana, Knowledge Objects, and multi-expert economics remain outside its scope.

## 2026-09-30 - Solana payment MVP PRD

Status: `PRD-MVP-Pagamentos-Solana.md` was drafted and awaits user review. No source code, runtime configuration, dependency, or milestone checkbox was changed; every milestone in the new PRD is unticked.

Required documents and instructions reviewed before writing:

- `AGENTS.md` and `.claude/CLAUDE.md`
- `PRD-MVP-Hackathon-Telegram.md` (the repository does not contain a file named `PRD.md`), used as the structural base
- `PROJETO.md`
- `README.md`, `WORKLOG.md`, and the current `src/` layout (call service, schema, MCP transports, config)
- The `.claude/skills` directory: `solana-dev` (payments, security checklist, Anchor, testing references), `security-threat-checklist`, `best-practices` (agent principles, Web3 contracts), `automation-upkeep`

Key findings that shaped the PRD:

- The MCP Streamable HTTP endpoint runs inside the backend process and the API has no authentication, so the buyer's signing key cannot live there. The PRD places buyer signing in the stdio MCP process and makes `ask_expert` over HTTP fail explicitly when payments are enabled.
- No code path sets a call to `closed`, so "one active call per buyer" is enforced at the escrow-round level instead of the call status.
- The Solana CLI and Anchor are not installed, and WSL only has the Docker Desktop distribution; the toolchain check is the first item of Milestone 1.

Decisions recorded in the PRD (proof of value, not the ideal design):

- Devnet with a test SPL token; custom Anchor escrow program with a per-round vault; buyer signs the deposit, the platform `authority` signs only `settle` and `refund`.
- One expert and one paid answer per round; follow-ups open new paid rounds (Milestone 7).
- Reply-routed answers within the deadline count as valid; no Answer Validation Gate. The accepted risk is documented.
- Answers are held until `settle` is finalized; failures fail closed and end in a refund.
- Milestones run from simplest to most complex: wallets and payment rail, off-chain domain, program, backend integration, buyer MCP, expert Telegram, paid follow-ups, value measurement and demo, optional shared fund.

Related edit: `PROJETO.md` section 7 now points to the new PRD instead of saying a PRD is still needed.

Consistency review: re-checked the PRD against the Telegram PRD scope, the existing one-open-call-per-expert index, the `delivered_to_agent` semantics, and the precedence note in `PRD-MVP-Hackathon-Telegram.md`; the new PRD leaves the Telegram MVP behavior unchanged when payments are disabled. Pending user decisions are listed in the hand-off message, not in the PRD.

## 2026-09-30 - Payment PRD: response-deadline model

Status: `PRD-MVP-Pagamentos-Solana.md` was revised after the user asked when the response deadline starts; no source code, runtime configuration, or milestone checkbox changed.

Required documents reviewed: `AGENTS.md`, `.claude/CLAUDE.md`, `PRD-MVP-Pagamentos-Solana.md`, `PRD-MVP-Hackathon-Telegram.md`, `PROJETO.md`, and `WORKLOG.md`.

Problem found: the on-chain `deadline` was set at deposit time, so the expert's real window was shorter than advertised, and `settle` required `now <= deadline`. An answer received just before the deadline could lose its payment if the settlement finalized afterwards. The first valid answer never started any deadline.

Changes (new decision D10):

- The response deadline now runs off-chain from `dispatched_at`, and the webhook `received_at` decides acceptance (`response_deadline_at`).
- The on-chain `deadline` became an outer limit: quote time + deposit window + response window. The backend rejects a deposit whose `deadline` is lower.
- A program constant `SETTLE_GRACE` (5 min) keeps `settle` valid after the deadline and delays the buyer's self-refund until `deadline + SETTLE_GRACE`.
- Added `dispatched_at` and `response_deadline_at` to `call_escrows`, a race test for the last second of the response window, and a lock shared by the webhook and the refund worker.
- Replaced every remaining ambiguous "prazo" reference with the specific clock it means.

Consistency review: grepped the PRD for leftover deadline wording and reconciled the parameters table, state machine, data model, program instructions, invariants, milestones 3 to 6, risks, threat table, and success criteria.

## 2026-09-30 - Payment PRD: retry before refund

Status: `PRD-MVP-Pagamentos-Solana.md` was revised to add a new contact attempt when no answer arrives before the end of a response window; no source code, runtime configuration, or milestone checkbox changed.

Required documents reviewed: `AGENTS.md`, `.claude/CLAUDE.md`, `PRD-MVP-Pagamentos-Solana.md`, `PRD-MVP-Hackathon-Telegram.md`, `PROJETO.md`, and `WORKLOG.md`.

Interpretation applied (assumption, to be confirmed by the user): "new attempt" means resending the question to the same expert before refunding. Switching to another expert was recorded as out of scope because the escrow registers its beneficiaries at `open_call` and seed experts have distinct specialties.

Changes (new decision D11):

- Default of 2 contact attempts (1 initial + 1 new), 15 minutes each; the vault stays funded and the expert slot stays reserved between attempts.
- The retry is a new Telegram message mapped to the same domain question; a Reply to either attempt message is accepted until the end of the last window.
- The on-chain `deadline` now has to cover the deposit window, all attempts, and the settlement grace period; the backend rejects a smaller value.
- A failed resend or exhausted attempts leads to refund. `call_escrows` gained `dispatch_attempt` and `max_dispatch_attempts`; the former `attempts` column became `settle_attempts` to avoid confusion.
- Milestones 2, 4, 6, and 7 gained attempt-model, worker, race, and reminder-message items; the risks section notes the longer expert slot reservation.

Consistency review: grepped the PRD for "tentativa" and deadline wording and reconciled the state machine, parameters, data model, MCP payment fields, success criterion, and the settle-retry wording.
