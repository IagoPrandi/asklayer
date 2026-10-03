# AskHuman

Backend, Telegram bot integration, and MCP server for routing AI-agent questions to human experts. It provides a Fastify API, PostgreSQL schema, repeatable migrations, seed data, Telegram reply routing, and MCP transports for Claude Desktop and Codex CLI.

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

Without both Telegram secrets, the API still starts for health checks and reads, but attempts to create a call or send a follow-up fail explicitly with `TELEGRAM_NOT_CONFIGURED`.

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
- `GET /calls/:id` — return the call and unread expert messages with the exact answered prompt in `replyTo`, atomically marking those messages as delivered.
- `POST /calls/:id/messages` — add a user follow-up with `{ "message" }` and reopen an answered call. A second prompt is rejected while the current question is still pending.
- `GET /health` — liveness check.
- `POST /mcp` — stateless MCP Streamable HTTP endpoint.
- `POST /telegram/webhook` — authenticated Telegram update receiver. Standalone text from a known expert is not stored and receives one Reply instruction per Telegram `update_id`; unknown senders and invalid updates are acknowledged without exposing call data.

All public resource IDs are UUIDs. A database constraint permits only one open call per expert.

## MCP tools

- `ask_expert(question, topic)` — opens an Expert Call and returns its ID and status.
- `send_followup(callId, message)` — adds a follow-up to an existing call.
- `get_answer(callId)` — returns unread expert messages, their `replyTo` prompt attribution, and marks them as delivered.

`get_answer` is intentionally not annotated as read-only because reading unread messages changes their delivery state.
Its MCP result includes the same call, expert, answer, and `replyTo` data in both `structuredContent`
and JSON-encoded text `content`, so clients that consume only text still receive the complete expert answer.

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

## Telegram setup

1. Create the bot with Telegram's `@BotFather` and keep its token out of source control.
2. Generate a random webhook secret containing 16–256 letters, digits, underscores, or hyphens.
3. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in the runtime environment.
4. Replace each `SEED_EXPERT_*_TELEGRAM_ID` placeholder with the expert's numeric Telegram user ID, then run `npm run db:seed`.
5. Ask every seeded expert to open the bot and send `/start`. Telegram does not let a bot initiate a private conversation before this step.
6. Expose only `POST /telegram/webhook` through an HTTPS deployment or a narrowly configured tunnel. Do not expose `/mcp` or the unauthenticated call endpoints to the public internet.
7. Set `TELEGRAM_WEBHOOK_URL` to the full public HTTPS URL ending in `/telegram/webhook`, then run:

   ```bash
   npm run telegram:set-webhook
   ```

The setup command sends the configured secret to Telegram's `setWebhook` method without printing the bot token or secret. The webhook accepts only requests carrying the matching `X-Telegram-Bot-Api-Secret-Token` header.

Each initial question and follow-up is stored as an application message and sent as a separate ForceReply message with an English instruction to use Reply directly on that question. Its Telegram `message_id` is mapped to that exact application message, so accepted expert answers retain whether they replied to the initial question or a follow-up. A delayed answer to an older prompt is preserved but does not mark the current prompt as answered. Standalone text from a known expert is discarded and triggers a non-replyable instructional notice; both answers and notices are deduplicated by Telegram `update_id`. Unknown senders remain silent, and invalid reply mappings never expose call data.

## Verification

The Compose initialization creates a separate `askhuman_test` database. After the database is healthy, run:

```bash
npm run build
npm run lint
npm test
```

`TEST_DATABASE_URL` must refer to a database whose name ends in `_test`; tests refuse to truncate any other database.
The suite exercises all three MCP tools through the official Streamable HTTP client and also launches the stdio server as a child process, matching the transport used by Claude Desktop.

## Solana devnet payment rail (Milestone 1)

Milestone 1 uses Ubuntu under WSL2 for the pinned Solana/Anchor build toolchain and Node.js scripts for network-safe test-token operations. It does not deploy the escrow program or change backend behavior.

The validated versions are recorded in `scripts/solana/toolchain.env`. Validate them, including a real `anchor build` of a temporary smoke program, from Windows PowerShell:

```powershell
npm run solana:toolchain
```

The payment scripts accept only `devnet` or loopback `localnet`. They read the RPC genesis hash before doing any work, reject mainnet/testnet, simulate signed token transactions, and require an interactive cluster-name confirmation before submission. The default devnet RPC is configurable through `SOLANA_RPC_URL`; summaries redact the complete endpoint so provider credentials cannot enter logs.

Copy the Solana variables from `.env.example` into your local environment. Set `SOLANA_KEYPAIR_DIR` to an absolute path outside this repository. Then preview the bootstrap without sending transactions:

```powershell
npm run solana:bootstrap
```

To execute it, explicitly opt in and type the displayed cluster name when prompted. The bootstrap asks again after each signed transaction has passed simulation and displays its fee payer and estimated fee:

```powershell
npm run solana:bootstrap -- --execute
```

The bootstrap creates separate deployer, platform authority, fee-recipient, buyer, demo-expert, and test-mint keypairs. By default, `SOLANA_SOL_FUNDING_MODE=airdrop` requests test SOL for the funded roles. Set it to `deployer` only when the deployer already has enough test SOL; authority and buyer are then funded by separately simulated transfers whose recipient, amount, fee payer, and estimated fee are shown before confirmation. The script creates a legacy SPL test mint with six decimals and funds the buyer. All key files and the private bootstrap manifest remain in `SOLANA_KEYPAIR_DIR`; they are exclusively for devnet/localnet and must never receive mainnet assets.

For the direct buyer-to-expert baseline, set `SOLANA_TEST_MINT`, `SOLANA_EXPERT_WALLET`, `SOLANA_TRANSFER_AMOUNT`, and optionally `SOLANA_BUYER_KEYPAIR`. Preview and simulate first:

```powershell
npm run solana:transfer
```

After reviewing the recipient, amount, mint, fee payer, cluster, estimated fee, and token-account rent, submit with interactive confirmation:

```powershell
npm run solana:transfer -- --execute
```

The finalized signature, network fee in lamports, latency, and devnet Explorer URL are printed and written outside the repository to `direct-transfer-result.json` in the configured keypair directory.

## Migration rollback

Migrations are applied automatically and tracked in `schema_migrations`. The matching rollback SQL is stored beside each up migration, including the Telegram webhook idempotency table. Rollback execution is intentionally manual for this MVP so destructive schema changes cannot run accidentally.

## Payment domain (Milestone 2)

`PAYMENTS_ENABLED` accepts only `true` or `false` and defaults to `false`. Disabled payments preserve the Telegram MVP. Apply migrations 004, 005 and 006 before running this version: the enum addition commits separately from indexes and constraints that use it. Existing messages keep `release_status=not_required`.

Enabled payments require the Solana configuration and positive bounded timing parameters in `.env.example`; amounts are integer token base units. The authority key path must be absolute and outside the repository. `SETTLE_GRACE` is fixed at five minutes, and the on-chain deadline cannot exceed 24 hours. Complete configuration still produces an explicit `PAYMENT_GATEWAY_UNAVAILABLE` startup error in M2: the production adapter and scheduling arrive in M4. No fake adapter can be selected through environment variables.

The off-chain `PaymentService` is injected into `CallService` for tests and the future adapter. It reserves one round per buyer and one pending call per expert, snapshots wallets, verifies deposits through `PaymentGateway`, handles attempts, reconciles settlement/refund outcomes, and releases an answer atomically with payouts only after finalized settlement. The gateway contract requires independent verification of escrow identity, beneficiaries, mint, amounts, and deadline. No HTTP endpoint orders settlement or refund. Paid follow-ups return `PAID_FOLLOWUP_UNAVAILABLE` until M7.

Held answers are filtered in the service SQL before serialization or consumption, including when payments are later disabled. MCP receives payment status and empty messages while settlement is pending. Webhook receipt time, rather than Telegram's timestamp or the processing time, determines acceptance. A reminder maps to the same domain prompt; duplicate processing of a committed attempt does not send another message. Workers and webhook acquire the call lock before the round lock. Reconciliation reads the gateway before financial resubmission, including after an external submission succeeded but its receipt was not saved.

`test/fixtures/payment-splits.json` contains integer vectors reusable by the M3 program tests. Equal-weight remainder units follow beneficiary registration order, as required by section 6 of the payment PRD. Run the complete suite with `TEST_DATABASE_URL` pointing to a disposable database whose name ends in `_test`; the suite validates migrations, payment concurrency, finality, retention, expiry and the disabled Telegram regression.

The Telegram API and PostgreSQL cannot commit atomically. A process failure after Telegram accepted a message but before its mapping committed can leave an orphan delivery; M2 guarantees attempt idempotence for committed database transitions, not external exactly-once delivery. Production dispatch recovery belongs to M4 and must surface uncertain sends rather than silently assume success. Rollback 006 explicitly rejects incompatible pending calls or repeated prompt mappings; enum rollback 004 retains PostgreSQL's unused enum value.
