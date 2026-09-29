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
