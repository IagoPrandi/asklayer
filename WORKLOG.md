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
