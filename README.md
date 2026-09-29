# AskHuman

Backend and MCP server for routing AI-agent questions to human experts. It provides a Fastify API, PostgreSQL schema, repeatable migrations, seed data, and MCP transports for Claude Desktop and Codex CLI.

## Requirements

- Node.js 22 or newer
- Docker with Docker Compose

## Run with Docker

1. Copy `.env.example` to `.env` and replace the local-only database password in both the password and connection URL values.
   If port 5432 is already in use, change `POSTGRES_PORT` and both connection URLs to the same free host port.
2. Start the database and API:

   ```bash
   docker compose up --build
   ```

The API listens on `http://127.0.0.1:3000`. The container applies migrations and the expert seed before starting.
The Streamable HTTP MCP endpoint is available at `http://127.0.0.1:3000/mcp`.

## Run the API locally

With PostgreSQL running from `docker compose up -d postgres`:

```bash
npm install
npm run db:migrate
npm run db:seed
npm run dev
```

Use real Telegram user IDs for the seed by setting `SEED_EXPERT_1_TELEGRAM_ID`, `SEED_EXPERT_2_TELEGRAM_ID`, and `SEED_EXPERT_3_TELEGRAM_ID`. Defaults are non-production placeholders.

## API

- `POST /calls` — create a call with `{ "question", "topic", "expertId"? }`. Without `expertId`, `topic` must exactly match an available expert specialty, case-insensitively.
- `GET /calls/:id` — return the call and unread expert messages, atomically marking those messages as delivered.
- `POST /calls/:id/messages` — add a user follow-up with `{ "message" }` and reopen an answered call.
- `GET /health` — liveness check.
- `POST /mcp` — stateless MCP Streamable HTTP endpoint.

All public resource IDs are UUIDs. A database constraint permits only one open call per expert.

## MCP tools

- `ask_expert(question, topic)` — opens an Expert Call and returns its ID and status.
- `send_followup(callId, message)` — adds a follow-up to an existing call.
- `get_answer(callId)` — returns unread expert messages and marks them as delivered.

`get_answer` is intentionally not annotated as read-only because reading unread messages changes their delivery state.

### Claude Desktop (stdio)

Build the project, keep the backend running, and add this server to `claude_desktop_config.json`. Replace both paths with absolute paths for the local machine:

```json
{
  "mcpServers": {
    "askhuman": {
      "command": "C:\\Program Files\\nodejs\\node.exe",
      "args": [
        "C:\\absolute\\path\\to\\askhuman\\dist\\mcp\\stdio.js"
      ],
      "env": {
        "ASKHUMAN_API_URL": "http://127.0.0.1:3000"
      }
    }
  }
}
```

On Windows, the configuration file is normally `%APPDATA%\\Claude\\claude_desktop_config.json`. Fully quit and restart Claude Desktop after changing it. The stdio process writes protocol messages only to stdout; diagnostics go to stderr.

For a local protocol check without Claude Desktop, run `npx @modelcontextprotocol/inspector@latest` and connect to `http://127.0.0.1:3000/mcp` using Streamable HTTP.

### Codex CLI (Streamable HTTP)

The repository includes a project-scoped `.codex/config.toml` that connects Codex CLI to `http://127.0.0.1:3000/mcp`. Project-scoped MCP configuration is loaded only for trusted projects.

With the backend running, verify the connection and start Codex from the repository root:

```bash
codex mcp list
codex
```

Inside the Codex terminal UI, run `/mcp` to inspect the active server. The project configuration uses `default_tools_approval_mode = "writes"`, so tools that change delivery state require approval.

Codex CLI also supports the stdio entry point documented for Claude Desktop. Streamable HTTP is used in the project configuration so the same running backend process exposes both the API and MCP server.

Authentication is outside this hackathon MVP. Keep the endpoint bound to the local interface; do not expose the unauthenticated MCP endpoint publicly.

## Verification

The Compose initialization creates a separate `askhuman_test` database. After the database is healthy, run:

```bash
npm run build
npm run lint
npm test
```

`TEST_DATABASE_URL` must refer to a database whose name ends in `_test`; tests refuse to truncate any other database.
The suite exercises all three MCP tools through the official Streamable HTTP client and also launches the stdio server as a child process, matching the transport used by Claude Desktop.

## Migration rollback

Migrations are applied automatically and tracked in `schema_migrations`. The matching rollback SQL is stored beside each up migration. Rollback execution is intentionally manual for this MVP so destructive schema changes cannot run accidentally.
