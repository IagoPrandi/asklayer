# AskHuman backend

Milestone 1 backend for routing AI-agent questions to human experts. It provides a Fastify API, PostgreSQL schema, repeatable migrations, seed data, and integration tests.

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

All public resource IDs are UUIDs. A database constraint permits only one open call per expert.

## Verification

The Compose initialization creates a separate `askhuman_test` database. After the database is healthy, run:

```bash
npm run build
npm run lint
npm test
```

`TEST_DATABASE_URL` must refer to a database whose name ends in `_test`; tests refuse to truncate any other database.

## Migration rollback

Migrations are applied automatically and tracked in `schema_migrations`. The matching rollback SQL is stored beside each up migration. Rollback execution is intentionally manual for this MVP so destructive schema changes cannot run accidentally.
