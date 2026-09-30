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
