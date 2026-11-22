# AskHuman


The current specialist conversation is **invitation -> ACCEPT -> question -> private draft -> YES confirmation -> answer**. NO permits editing and DECLINE ends the session. No Reply is required. A specialist remains occupied after answering until the requester ends collection, the specialist declines or the response window expires. Two reminders occur at 50% and 80% of that window. Free questions use 15 minutes by default, capped by the investigation deadline; configured payment response duration applies when enabled. Migration 026 is required. See [PRD-07 M10](docs/PRDs/PRD-Melhoria-Interacao-Especialista-Agente.md#m10--ordinary-chat-specialist-sessions) and the [technical contract](docs/expert-agent-interaction.md). The earlier transport evidence below remains historical; the revised flow needs its own real-channel acceptance.

Backend, Telegram bot integration, and MCP server for routing AI-agent questions to human experts. It provides a Fastify API, PostgreSQL schema, repeatable migrations, seed data, Telegram reply routing, and MCP transports for Claude Desktop and Codex CLI.

See the [general implementation PRD](docs/PRDs/PRD-Geral-Implementacao.md) for each PRD's objective, implemented scope, implementation status, user acceptance and pending work. Update that register whenever a PRD is added or its scope or implementation changes.

## Requirements

- Node.js 22 or newer
- Docker with Docker Compose

## WhatsApp development connection with Baileys

Run `npm run whatsapp:baileys -- --check`, then `npm run whatsapp:baileys` and open **http://127.0.0.1:3113**. Pair your WhatsApp account through **Linked devices → Link a device**. The local panel offers one fixed test message to the linked account itself, with no automatic replies, consultation dispatch or payment operations. It needs no Meta credentials or database. Keep session files private and outside this project.

This is M0 connection testing. M2 durable transport is implemented and the main runtime remains disabled by default; enabling it requires an already paired session and migrated database. M3 implements WhatsApp-only registration, exact review confirmation, free participation, versioned consent, STOP/START and owner-scoped generic invitations. Its implementation was accepted on 2026-10-22. The 2026-10-24 interaction M7 run captured real invitations, exact Reply acceptance, cancellation/STOP, renewed consent, expiry and restart without resend; the user explicitly accepted that real criterion on 2026-10-24 within its documented evidence limits. The user-side agent starts and coordinates the independent native privacy reviewer; the application server starts no model. Contextual envelopes keep private route identifiers behind an exact opaque binding, with shared content fully inspected. Missing or invalid review still blocks invitations. M4 connects invitation consumption, exact question Replies, follow-ups and feedback. Its real free cycle was verified in the documented scope, with three attributed answers, recovery, selected feedback delivery without requiring a human acknowledgement, explicit stopping at the requested limit and a final report; the user explicitly accepted this scope and the feedback correction on 2026-10-24 with the documented limits. M6's separately disabled WHATSAPP_PAID_ENABLED flag retains buyer authorization, deposit and settlement gates. M5 has operational controls and a runbook; a pilot and real paid transport remain unvalidated. M0/M2 diagnostic launchers do not enroll participants. See [consultation and pilot operations](docs/whatsapp-operations.md), the [current WhatsApp PRD](docs/PRDs/PRD-MVP-Integracao-WhatsApp.md) and [Baileys procedure](docs/whatsapp-baileys.md). Cloud API evidence is historical and is not a fallback.

## Start a real Codex + Telegram + devnet test

After installing dependencies and configuring `.env` once, run:

```powershell
npm run test:live
```

The launcher validates the existing devnet program, mint, buyer/authority identities, token balance and SOL; starts PostgreSQL; builds the application; applies migrations and the expert seed; starts or verifies the local API; repairs the project MCP working directory; verifies all eight stdio tools; starts a temporary Cloudflare tunnel exposing the authenticated Telegram webhook and the identity payment request endpoints; and registers that webhook. It configures the payment origin through an authenticated, loopback-only internal route. All other API routes remain blocked at the tunnel. Docker, `cloudflared` and Codex must be installed and available on PATH. No Solana/Anchor rebuild or deployment is needed for the already deployed environment.

Keep this terminal open. In a second terminal in this project, run `codex`, inspect `/mcp` and ask for `get_consultation_context`. Authorize a session budget and waiting allowance before a paid question. The launcher never opens a paid call, requests an airdrop, increases spending authorization, replaces wallets or edits `.env`. It displays existing spending/reservations and available experts. The existing backend worker can settle/refund previously funded rounds when the API starts; startup is not a cancellation or accounting reset. New experts open the bot, send `/start`, then complete `/register` in its private chat; real IDs no longer have to be added to the seed. For paid answers, register a wallet with `/wallet <devnet-address>`; choose `/charge off` for free answers. If none are ready, the launcher explains this setup requirement and keeps the webhook available for registration.

One-time `.env` requirements are the Telegram token/secret, a loopback `DATABASE_URL` matching `POSTGRES_DB` and `POSTGRES_PORT`, `PAYMENTS_ENABLED=true`, the existing devnet payment settings and external buyer/authority key paths, and an explicit `ASKHUMAN_TOTAL_BUDGET`. Do not use `ASKHUMAN_MAX_SPEND_PER_CALL`. Existing settings and payment setup are described below. `ASKHUMAN_API_URL`, if set, must match `http://127.0.0.1:<PORT>`; the launcher binds its own API to loopback. A reused API must match the configured general budget, price and response windows; restart it explicitly after changing those settings.

For a preflight without starting persistent services or registering a webhook:

```powershell
npm run test:live -- --check
```

Preflight reads devnet and checks the compiled MCP server; if the API is already running, it also reads consultation context. Install dependencies with `npm install` and build once with `npm run build` before using this mode on a fresh checkout. API context reads can initialize/synchronize the configured budget account; they do not authorize a session or spend tokens.

Ctrl+C stops only the launcher's own API, proxy and tunnel; PostgreSQL and any reused API are preserved. A temporary webhook stops being reachable when its tunnel stops. Stopping services does not cancel calls or refund escrows: finish/end your consultation session first, and keep or restart the API for outstanding financial recovery. The launcher replaces this bot's webhook while running, so use a dedicated test bot. The public tunnel is temporary and the URL is registered automatically on each startup.

## Run with Docker

For the dedicated free WhatsApp launch runtime (PRD-19 M1), use
[the free runtime procedure](docs/free-runtime.md) and `docker-compose.free.yml`.
It supports a direct Neon PostgreSQL connection or an isolated local PostgreSQL
profile, has no demo seed and keeps payments disabled. Hosted verification is
pending; public MCP/access remains a separate milestone.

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

## Institutional and expert landings

The separate public server (default port 3001) serves the institutional landing at `/`, expert pre-registration at `/experts`, and its Privacy Notice at `/experts/privacy`. All three pages support English/Portuguese with browser detection and a shared language preference. The institutional page introduces the platform, presenting the MCP connection as the user's first step; it does not expose an MCP server or collect applications. The expert page captures private applications without creating active expert accounts or announcing a launch date. See [setup, publication evidence, review and retention](docs/expert-landing.md). Use `npm run preview:experts` with an isolated `LANDING_TEST_DATABASE_URL` for local review; use `npm run start:experts` only after supplying the required production policy/contact and restricted database configuration. The live-test tunnel remains unchanged. These source changes do not represent a new production release.

## API

- `POST /calls` — create a call with `{ "question", "topic", "expertId"? }`. Without `expertId`, `topic` must exactly match an available expert specialty, case-insensitively.
- `GET /calls/:id` — return the call and unread expert messages with the exact answered prompt in `replyTo`, atomically marking those messages as delivered.
- `POST /calls/:id/messages` — add a user follow-up with `{ "message" }` and reopen an answered call. A second prompt is rejected while the current question is still pending.
- `POST /calls/:id/stop-responses` — idempotently interrupt response collection before its deadline. Preserve already accepted answers; stop new replies and reminders. Paid deposits remain committed until verified financial recovery.
- `GET /health` — liveness check.
- `POST /mcp` — stateless MCP Streamable HTTP endpoint.
- `POST /telegram/webhook` — authenticated Telegram update receiver for private specialist registration, settings and call replies. Outside an active registration draft, standalone text from a known expert is not stored and receives one Reply instruction per Telegram `update_id`; unknown senders and invalid updates are acknowledged without exposing call data.

All public resource IDs are UUIDs. A database constraint permits only one open call per expert.

### Register a specialist in the Telegram chat

Apply migration 013 with `npm run db:migrate`, rebuild with `npm run build` and restart the backend to load the registration flow. The migration adds nullable private fields to existing experts without changing their preferences, identity windows or wallets.

Open the bot's private chat and send `/start`, then `/register`. The bot collects five required fields: full name, specialty, education and qualifications, contact email, and contact phone. Send each value as a single text message. Name and specialty accept up to 120 characters, education up to 1,000, and email up to 200. Phone requires an international country code starting with `+` and 8 to 15 digits; spaces, parentheses, dots and hyphens are accepted and removed before saving. These details are self-declared; registration does not verify credentials, email or phone ownership. Specialty is visible to agents and is used for topic routing.

A message from an unregistered sender in the matching private chat automatically receives a welcome and invitation to use `/register`, including text, unknown specialist commands, Replies and unsupported media. The invitation does not store the message as profile data or create an account/draft. Repeated delivery of the same Telegram update sends at most one invitation. Groups, missing/mismatched private chats and invalid webhook secrets cannot trigger this invitation. Registered experts keep their existing settings and Reply guidance; active drafts keep their current step.

| Command | Behavior |
|---|---|
| `/register` | Begin a draft or resume the current step |
| `/register restart` | Discard draft values and start from the first step |
| `/back` | Go back one step to revise a value; complete the following steps again |
| `/confirm` | Save the complete profile after reviewing all five fields |
| `/cancel` | Discard the draft; preserve any existing profile |
| `/profile` | View the saved profile in the owner's private chat |

Progress persists across backend restarts. An incomplete draft is never listed as an expert or selected for calls. Confirmation creates exactly one expert for the authenticated Telegram sender, or updates that sender's existing profile while preserving ID, alias, wallet, charging preferences, identity window, separately configured sharing contact and call history. Seed reruns preserve profiles saved through chat. New accounts retain the existing defaults: hidden identity and charging on, requiring `/wallet` for paid questions. Use `/charge off` to accept free questions.

Education, email and phone remain private account data and are omitted from HTTP/MCP agent outputs, including during an active identity window. Name follows the existing identity rules. Registration does not copy email or phone into the sharing field; `/contact` remains a separate explicit choice. Profile/review notices containing personal details are stored in the private Telegram notice queue. Logs and profile audit events do not copy those values. Drafts persist until confirmation or `/cancel`; no automatic retention period or deletion policy is introduced here.

Profile commands must be sent without Reply. Replies to mapped consultation questions keep their existing answer routing during profile editing; replies to registration notices can fill the current field. Invalid values leave the current step intact. Duplicate updates do not advance twice, and older messages are rejected instead of being saved in a later field. Draft/profile writes, update deduplication, audit and notices commit together. Uncertain Telegram notice delivery remains explicit and is never blindly replayed; `/register` resumes the saved step.

### Expert identity in outputs (breaking change)

Every `expert` object (`POST /calls`, `GET /calls/:id`, `POST /calls/:id/stop-responses`, `GET /consultation-context` and the matching MCP tools) is now:

```text
{ id, alias, specialty, identity: "hidden" | "name" | "name_and_contact", name?, contact? }
```

Experts are anonymous by default: without an active, paid identity window the object carries only `id`, `alias` (a stable two-word English alias such as `Silver Heron`), `specialty` and `identity: "hidden"`. `name` exists only when `identity` is not `hidden`, and `contact` only with `name_and_contact`. Absent fields are omitted, never `null`. Clients that read `expert.name` as required must be updated. Identity is evaluated at every read with the database clock: once the window ends, the next read returns `hidden` even if no worker has run, so a name shown earlier may disappear later. The Telegram ID is never exposed, and the window end is not exposed either. The contact is declared by the expert and unverified. Wallets remain public on-chain.

Each `GET /consultation-context` expert also includes `available`, `billing` (`{ "mode": "paid" }` or `{ "mode": "free", "reason": "expert_choice" | "payments_disabled" }`) and `paymentReady` (`null` for a free expert, `false` for a charging expert without a wallet). The catalog is ordered by specialty and alias. Redaction happens once in the service layer (`presentExpert`), before any serialization; MCP output schemas are strict and reject an expert object whose fields do not match its `identity`.

## MCP tools

MCP 0.5.0 uses `ask_expert` for new questions and messages in existing calls. HTTP and MCP reject the previous `maxRounds` input. Invitations require a non-identifying one-sentence `summary` of at most 140 characters. The server checks summaries and questions for email addresses, phone numbers and links. Never forward user identity or credentials even if requested. From 100 questions in the investigation, the server adds a warning and continues to accept questions within the time limit. Calls outside an investigation use their own count. Migration 036 invalidates old pending and accepted invitations because their original message binding changed. Create a new invitation and obtain consent again. Confirmed answers remain in history.


- `ask_expert(question, topic)` opens an Expert Call. `ask_expert(callId, question)` continues the same call.
- `wait_for_answer(callId, timeoutSeconds)` waits up to 25 seconds for a released answer. Repeat within the response deadline. Released messages remain in investigation history.
- `get_answer(callId)` — returns unread expert messages, their `replyTo` prompt attribution, and marks them as delivered.
- `stop_responses(callId)` — interrupt a free or paid call's response period early, without ending its session allowance. Free calls close; paid questions that have no accepted answer retire their quote or enter refund recovery. Already accepted paid answers still settle.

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

### Codex CLI (stdio)

The project-scoped `.codex/config.toml` starts `node --env-file-if-exists=.env dist/mcp/stdio.js` from the repository root. Set its `cwd` to the absolute path of your checkout, including after moving or cloning the project: Codex's app-server daemon can resolve `cwd = "."` from its own directory, leaving both `.env` and the compiled server unavailable. Build first with `npm run build` and keep the API running separately. Project configuration is loaded only for trusted projects. The stdio configuration follows the [official MCP transport documentation](https://learn.chatgpt.com/docs/extend/mcp?surface=cli).

With the backend running, verify the connection and start Codex from the repository root:

```bash
codex mcp list
codex
```

Inside the Codex terminal UI, run `/mcp` to inspect the active server. The project configuration uses `default_tools_approval_mode = "writes"`, so tools that change delivery state require approval.

With payments disabled, stdio preserves the Telegram MVP behavior. Paid `ask_expert` requires the buyer settings described below; HTTP `/mcp` returns the explicit MCP tool error `PAYMENT_SIGNER_UNAVAILABLE`. HTTP `get_answer` remains available and filters held answers. Claude Desktop validation remains deferred.

Authentication is outside this hackathon MVP. Keep the endpoint bound to the local interface; do not expose the unauthenticated MCP endpoint publicly.

## Telegram setup

1. Create the bot with Telegram's `@BotFather` and keep its token out of source control.
2. Generate a random webhook secret containing 16–256 letters, digits, underscores, or hyphens.
3. Set `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` in the runtime environment.
4. Apply migrations with `npm run db:migrate`. Optional demo seeds use `SEED_EXPERT_*_TELEGRAM_ID` and `npm run db:seed`; chat registration does not require a seed entry.
5. Ask each expert to open the bot and send `/start`, then `/register` to register or complete their profile. Telegram does not let a bot initiate a private conversation before this step.
6. Expose only `POST /telegram/webhook` through an HTTPS deployment or a narrowly configured tunnel. Do not expose `/mcp` or the unauthenticated call endpoints to the public internet.
7. Set `TELEGRAM_WEBHOOK_URL` to the full public HTTPS URL ending in `/telegram/webhook`, then run:

   ```bash
   npm run telegram:set-webhook
   ```

The setup command sends the configured secret to Telegram's `setWebhook` method without printing the bot token or secret. The webhook accepts only requests carrying the matching `X-Telegram-Bot-Api-Secret-Token` header.

Each initial question and follow-up is stored as an application message and sent as a separate ForceReply message with an English instruction to use Reply directly on that question. Its Telegram `message_id` is mapped to that exact application message, so accepted expert answers retain whether they replied to the initial question or a follow-up. A delayed answer to an older prompt is preserved but does not mark the current prompt as answered. Outside an active registration draft, standalone text from a known expert is discarded and triggers a non-replyable instructional notice; both answers and notices are deduplicated by Telegram `update_id`. Unknown senders receive a registration invitation in their matching private chat, and invalid reply mappings never expose call data.

## Verification

The Compose initialization creates a separate `askhuman_test` database. After the database is healthy, run:

```bash
npm run build
npm run lint
npm test
```

`TEST_DATABASE_URL` must refer to a database whose name ends in `_test`; tests refuse to truncate any other database.
The suite exercises the MCP tools through the official Streamable HTTP client and also launches the stdio server as a child process, matching the transport used by Claude Desktop.

## Solana devnet payment rail (Milestone 1)

Milestone 1 uses Ubuntu under WSL2 for the pinned Solana/Anchor build toolchain and Node.js scripts for network-safe test-token operations. It does not deploy the escrow program or change backend behavior.

The validated versions are recorded in `scripts/solana/toolchain.env`. Validate them, including a real `anchor build` of a temporary smoke program, from Windows PowerShell:

```powershell
npm run solana:toolchain
```

Milestone 3 adds the Anchor escrow program, shared split fixtures, generated Kit client and standalone devnet scripts. It does not enable the production payment gateway (M4).

```powershell
npm run solana:test
npm run solana:deploy
npm run solana:escrow-demo
```

`solana:test` builds the SBF binary and IDL with pinned versions in a Linux WSL build cache, runs LiteSVM against the actual binary, regenerates the TypeScript client, and verifies it against five real simulated receipts. The Linux cache avoids Windows ELF permission restrictions. `Cargo.lock` pins transitive Rust dependencies; generated TypeScript is checked into `src/solana/generated` and is typechecked, with regeneration rather than manual edits. IDL and regeneration commands are in `idl/askhuman_escrow.json` and `npm run solana:generate`.

Program ID: [`8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K`](https://explorer.solana.com/address/8A9mwY3bUwuyX2fAMFKKq3XCLNb1qEx5QUFeywvGVw8K?cluster=devnet). Deployment and the two-round demo finalized on devnet on 2026-10-03; signatures, balances and deadline evidence are recorded in `WORKLOG.md`. The program uses legacy SPL Token with six decimals and rejects freeze authorities. Read [the security review](programs/askhuman_escrow/SECURITY.md) before deploying.

Both commands default to preview. First deployment requires the external `SOLANA_KEYPAIR_DIR/escrow-program.json` matching the IDL and the existing bootstrap role keys. All role keys are devnet/localnet only. The deploy preview reports program and buffer addresses, binary SHA-256, RPC rent estimates, fee budget, available SOL and an unsigned buffer-initialization simulation. The loader returns temporary buffer rent before allocating ProgramData. Execution is explicit:

```powershell
npm run solana:deploy -- --execute
npm run solana:escrow-demo -- --execute
```

After the displayed plan, each execution asks for the cluster name in a TTY. The deploy script simulates every upload/deploy transaction, records finalized receipts outside the repository and verifies exact deployed bytes. If interrupted during upload, rerun to reconcile the buffer's authority and bytes; an existing program is reported explicitly rather than automatically upgraded.

The demo initializes configuration only as the deployer's upgrade authority; deposits 5.00 + 0.50 test tokens in each of two independent escrows; rejects premature buyer refund in simulation; settles the first after its deadline within the five-minute grace, paying 1.666667, 1.666667 and 1.666666 tokens to three experts plus 0.50 to the fee recipient; then rejects settlement after grace and refunds all 5.50 tokens from the second escrow with only the buyer signature. It verifies finalized balances, terminal receipts and closed vaults. Real clock advancement takes at least five minutes. Plans and transaction evidence are saved outside the repository before/after their respective steps; reconcile those addresses if interrupted, rather than treating a failed run as a successful demo.

For an interruption after the first deposit and before any second-round plan or settlement, set `SOLANA_DEMO_RESUME_PATH` to that run's external evidence JSON and rerun the demo. It checks the manifest identity, derived PDAs, open receipt and remaining settlement window, then reuses that deposit. The preview shows the remaining deposit amount. Other interrupted states require explicit chain reconciliation and are rejected by this limited resume mode.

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

## Payment domain and Solana backend (Milestones 2–4)

`PAYMENTS_ENABLED` accepts only `true` or `false` and defaults to `false`. Disabled payments preserve the Telegram MVP. Apply migrations 004–008 before running this version: the enum addition commits separately from indexes and constraints that use it. Existing messages keep `release_status=not_required`. The Docker entrypoint applies migrations automatically; for direct development execution use `node --env-file=.env --import tsx src/db/migrate.ts`.

Enabled payments require the Solana configuration, Telegram configuration and positive bounded timing parameters in `.env.example`; amounts are integer token base units. The authority key path must be absolute and resolve outside the repository, including symlinks. `SETTLE_GRACE` is fixed at five minutes, and the on-chain deadline cannot exceed 24 hours. Startup checks the RPC genesis, executable program, SPL mint and immutable Config against the authority, mint and fee recipient. Misconfiguration fails startup. No fake adapter can be selected through environment variables. The backend loads only the authority key; MCP stdio loads only the buyer key.

`PaymentService` uses the production `SolanaEscrowGateway`. It reserves one round per buyer and one pending call per expert, snapshots wallets, verifies deposits through `PaymentGateway`, handles attempts, reconciles settlement/refund outcomes, and releases an answer atomically with payouts only after finalized settlement. The gateway independently checks escrow identity, owner, discriminator, exact account size, PDA, mint, beneficiaries, amounts, deadline and vault authority/balance. No HTTP endpoint orders settlement or refund. Paid follow-ups reserve a new round and escrow before any Telegram delivery (see Milestone 7 below).

Held answers are filtered in the service SQL before serialization or consumption, including when payments are later disabled. MCP receives payment status and empty messages while settlement is pending. Webhook receipt time, rather than Telegram's timestamp or the processing time, determines acceptance. A reminder maps to the same domain prompt; duplicate processing of a committed attempt does not send another message. Workers and webhook acquire the call lock before the round lock. Reconciliation reads the gateway before financial resubmission, including after an external submission succeeded but its receipt was not saved.

`programs/askhuman_escrow/tests/vectors/payment-splits.json` contains shared integer vectors used by both backend and M3 program tests. Equal-weight remainder units follow beneficiary registration order, as required by section 6 of the payment PRD. Run the complete suite with `TEST_DATABASE_URL` pointing to a disposable database whose name ends in `_test`; the suite validates migrations, payment concurrency, finality, retention, expiry and the disabled Telegram regression.

`POST /calls` with `buyerWallet`, `sessionId` and stable `requestId` returns `awaiting_deposit` and a payment quote containing round, snapshotted wallets, base-unit amounts, escrow and deadlines. After the buyer deposits, `POST /calls/:id/payment` with `{ "signature": "<base58 signature>" }` verifies the actual successful deposit transaction and chain state before dispatching. Repeating confirmation cannot dispatch twice. A missing confirmation is recovered by the worker's independent chain verification. A divergent deposit belonging to this buyer and round goes to refund without dispatch; an untrusted account identity is never used for automatic transfers.

The worker starts with the enabled backend and runs bounded, sequential batches. Multiple replicas coordinate using call/round locks shared with the webhook and `SKIP LOCKED`. Submission simulates before sending and stores the signed transaction and blockhash lifetime in an independent journal. A retry reuses that signature while pending; replacement requires finalized failure or finalized block-height expiry. Confirmed terminal states are held until finalized. Reconciliation also finds independently submitted buyer refunds through successful program instructions in the escrow's transaction history. The journal uses a separate connection pool so it can commit while a round transaction holds its locks. RPC requests have a ten-second timeout.

The Telegram API and PostgreSQL cannot commit atomically. Migration 007 adds durable dispatch intents and receipts: a saved Telegram receipt repairs a rolled-back mapping without resending. An intent without a receipt is explicitly `DISPATCH_UNCERTAIN` and leads to refund; the backend cannot safely determine whether Telegram delivered it. This prevents repeated sends while preserving the uncertainty in logs and round state. Failed reminders also lead to refund. Dispatch windows must fit before the quoted deadline, leaving the program's five-minute grace for settlement. Settlement retries use capped exponential backoff; refund failures retain the round for reconciliation and independent buyer refund after grace.

Structured payment logs contain public call/escrow/signature fields, stage counters, durations and short error codes. Stages include `deposit_confirmed`, `settle_sent`, `settle_finalized` (emitted after the payout/release database commit), and `payment_failed`. Exceptions, RPC URLs, wire transactions, key material and held answer content are excluded.

For Docker payments, set the external host `SOLANA_AUTHORITY_KEYPAIR` path and use `docker compose -f docker-compose.yml -f docker-compose.payments.yml up --build`. The override mounts only that key read-only at `/run/askhuman/authority.json`. Configure the remaining Solana variables and Telegram credentials in `.env`. MCP stdio runs on the buyer's host, outside the backend container. Experts register their wallet using `/wallet` in the bot's private chat before a paid call is quoted.

Run `npm run test:solana-backend` with `TEST_DATABASE_URL` pointing to a disposable `_test` database and the compiled `target/deploy/askhuman_escrow.so` available. The test role must be able to create/drop databases: this suite creates a separate randomly named `_test` database and removes only that database after completion. Windows uses the pinned Ubuntu WSL `solana-test-validator`; Linux uses the executable on PATH. This opt-in suite starts an isolated validator on loopback port 18999, generates ephemeral identities and genesis fixtures, sends only localnet transactions, then stops its own validator. Its temporary fixtures, validator logs and payment event evidence remain outside the repository. The suite covers actual deposits, simulated settlement, finalized receipts, restart reconciliation, divergent deposits/refunds, unavailable RPC, expired blockhash and insufficient authority SOL, plus HTTP → held Reply → worker → payout/release within settlement grace. The M5 case also requires `codex` on PATH (or `CODEX_CLI_PATH`), validates paid tools through stdio and the actual Codex CLI app-server without a model turn, and waits five minutes for buyer-only refund with the backend stopped. A test-only loopback RPC proxy stubs the devnet genesis response while forwarding transactions to localnet; production has no localnet bypass and wrong-genesis unit tests remain enforced. The suite is skipped by default because it requires the local Solana toolchain. No devnet transaction is sent by this test command.

## Expert payments in Telegram (Milestone 6)

An expert already registered in `experts` starts the bot and sends `/wallet <address>` in its **private chat**. The webhook secret authenticates the update; `message.from.id` identifies the expert. The command requires a single 32-byte base58 Solana address. Unknown senders without an active draft receive a registration invitation in private chat; no wallet is saved. Group chats, missing chat information or a private chat that does not match the sender cannot change wallets. A command sent as Reply still registers a wallet and never becomes an answer. Invalid input produces an English usage notice without changing the current wallet. Registration is also available with payments disabled. Telegram's sender and chat fields follow the [Bot API message contract](https://core.telegram.org/bots/api#message).

The confirmation shows the saved address and explains that it affects **future quotes only**. A quoted round keeps its `expert_wallet` even if the expert changes wallets before deposit or settlement. A paid call for an expert without a wallet returns `EXPERT_WALLET_MISSING` and creates no call or question delivery.

After the deposit is verified, each question shows the expert's reward in test tokens with six decimal places, the response window in seconds and the attempt number. The platform fee is separate from the expert's reward. Each attempt is its own ForceReply message; the second starts with `Reminder`. Use Reply on either attempt of that round while the current window is open. The timer starts at dispatch, and webhook receipt time determines eligibility. The complete 4,000-character question remains within Telegram's message limit, including payment information and the Reply instruction.

The expert receives a receipt only after finalized settlement, payout persistence and answer release have committed. It includes the quoted payout wallet, amount, call/round and a devnet Explorer transaction link. Localnet receipts identify the local signature and do not claim public Explorer evidence. Expiry produces a separate notice when the round stops accepting answers; it describes a pending refund without claiming success. The refund notice is sent only after the refund is finalized. Late replies and replies to settled/refunded rounds receive guidance without becoming answers. No receipt, notice or payment log contains held-answer content.

Migration 008 adds `telegram_notices`. Wallet confirmations and rejected-answer guidance are deduplicated by update ID; receipts, expiry and refund notices are deduplicated by round and kind. Notices are queued in the same transaction as the domain decision and claimed in a separate committed transaction before sending. The payment worker drains pending notices even for terminal rounds after a restart. With payments disabled, wallet/rejected-paid-reply handlers drain the queue when invoked. Ordinary free questions, replies and standalone-text guidance retain their existing behavior.

Telegram's [sendMessage parameters](https://core.telegram.org/bots/api#sendmessage) provide no client idempotency key. Therefore a send failure is recorded as `uncertain` with `TELEGRAM_NOTICE_UNCERTAIN`; a crash after claiming may leave `sending`. Neither is automatically resent. The wallet update or finalized payment remains committed; HTTP handlers report a sanitized delivery error and workers log failure. Review these records before any manual retry, since the expert may already have received the notice:

```sql
SELECT idempotency_key, status, claimed_at, sent_at, last_error
FROM telegram_notices
WHERE status IN ('pending', 'sending', 'uncertain')
ORDER BY created_at;
```

Do not reset `sending` or `uncertain` to `pending` without checking delivery and stopping active senders. This policy prevents duplicate notices at the cost of potentially missing a notice after ambiguous delivery; financial receipts and answer availability remain verifiable through the API and chain. Rollback 008 removes the notice journal: stop the backend and preserve delivery records before a manual rollback. Never roll it back while sends are in progress.

The default suite covers wallet authorization/validation, immutable quotes, duplicate commands/attempts/notices, maximum-length questions, finality, refund failures, crashes around notice delivery and free-mode regression. The opt-in `drives HTTP` local-validator case also registers the expert through `/wallet`, executes real local deposits and settlement, and verifies the finalized Telegram receipt using a test messenger. It sends no real Telegram messages.

## Buyer payments through MCP stdio (Milestone 5)

On the buyer's host, configure `PAYMENTS_ENABLED=true`, `SOLANA_CLUSTER=devnet`, `SOLANA_RPC_URL`, `SOLANA_PROGRAM_ID`, `SOLANA_TEST_MINT`, `SOLANA_FEE_RECIPIENT`, and an absolute `SOLANA_BUYER_KEYPAIR` path outside the repository. Symlinks into the repository and reuse of the authority key are rejected. Set `ASKHUMAN_API_URL` to the separately running API and `ASKHUMAN_TOTAL_BUDGET` to a positive integer in token base units. The example cumulative ceiling `5500000` authorizes one 5.00 fund plus a 0.50 platform fee across all sessions, until the ceiling is increased locally. Network fees and account rent are additional SOL costs. Use a dedicated devnet wallet; do not place key contents in MCP configuration or source control.

Build with `npm run build`, then start Codex from this repository. `npm run start:mcp` and the project Codex configuration load the local `.env`; explicit process environment values take precedence. Keep the MCP `cwd` set to the absolute repository path even when launching Codex from this repository, because its daemon may start elsewhere. Startup fails explicitly for missing buyer settings, a wrong genesis, a mismatched Config, an unavailable program, or an invalid mint. The stdio process does not require the database, Telegram secrets or the authority key.

Authorize a session before approving `ask_expert` for a paid question. Approval authorizes one deposit within that session and the persistent general ceiling. The tool requests a quote with the buyer address, checks fund plus fee, buyer, beneficiary, round, PDA and deadlines, builds the generated `open_call` instruction locally, simulates, persists the deposit signature and validity before broadcast, submits, waits for **confirmed**, and asks the backend to verify the deposit before dispatch. Its JSON and text results contain the same payment receipt, including `depositSignature` and a devnet Explorer link. `get_answer` returns payment and attempt status and releases messages after **finalized** settlement. `ask_expert` with `callId` applies the same signing and confirmation flow to each new paid round.

If submission or backend confirmation is uncertain, the tool returns an error with public `recovery` identifiers (`callId`, `escrow`, and the deposit signature when available). Do not open a replacement paid call on the assumption that nothing was deposited. Inspect that call using `get_answer` and, when the deposit transaction is confirmed, repeat `POST /calls/:id/payment` with its signature. The backend worker also discovers unconfirmed-by-client deposits independently. A refused quote sends no funds; its expert slot expires after the deposit window. Budget reservation remains until the finalized program deadline and verified absence prove that no deposit can land, or a finalized refund is observed. No automatic resigning or replacement deposit occurs.

To recover an open escrow without the API, database, Telegram or platform authority, wait until the on-chain clock is **strictly after** its `deadline + 300 seconds`. Preview with the escrow address returned by the tool:

```bash
npm run solana:refund -- <escrow-address>
npm run solana:refund -- <escrow-address> --execute
```

The preview validates devnet, Config, receipt identity, buyer, mint, open status and clock eligibility, then simulates an unsigned refund. Execution displays the buyer recipient, mint and estimated network fee and requires typing `devnet` in a TTY. Only the buyer signs and pays the network fee. The command returns the finalized refund signature and amount, verifies zero platform fee/payouts and a closed vault, and retains public recovery identifiers on uncertain submission. Run it using the buyer settings above; backend credentials are unnecessary. This commitment handling follows [Solana's transaction submission documentation](https://solana.com/docs/rpc/http/sendtransaction).

Rollback 007 drops recovery journals and must never run with pending external operations. Rollback 006 explicitly rejects incompatible pending calls or repeated prompt mappings; enum rollback 004 retains PostgreSQL's unused enum value.

## Paid follow-up rounds (Milestone 7)

After a paid call returns to `answered`, `ask_expert(callId, question, sessionId, requestId)` requests a fresh quote, signs a new `open_call` deposit through the buyer's MCP stdio process, and confirms the deposit with the backend. Each new round reserves fund plus fee within its authorized session and the cumulative `ASKHUMAN_TOTAL_BUDGET`; prior spending and pending commitments remain counted across sessions. SOL network fees/account rent remain additional costs. HTTP MCP returns `PAYMENT_SIGNER_UNAVAILABLE` before reserving a paid follow-up. Missing quotes and unconfirmed deposits fail explicitly.

Direct API clients call `POST /calls/:id/messages` with `{ "message": "Follow-up question", "buyerWallet": "<original-buyer-address>", "sessionId": "<authorized-session-id>", "requestId": "<stable-operation-uuid>" }`. The response contains `messageId`, `status: "awaiting_deposit"` and the new `payment` quote. The buyer wallet must match the original paid call; this consistency check does not authenticate API callers. The specialist stays the same, and their currently registered wallet is snapshotted for the new round. Deposit through `open_call`, then call `POST /calls/:id/payment` with the new signature. No question reaches Telegram until its own escrow is verified.

Rounds increment monotonically, including after an unfunded expiry or refund. The call and expert locks serialize new quotes with replies, workers and competing calls; the existing buyer constraint prevents another active paid round. Follow-ups are rejected while a question or financial operation is pending. Each paid answer includes its own `round` and exact `replyTo` prompt, even when previous released answers have not yet been consumed. `payment` describes the latest round. Payouts, dispatch attempts and notices retain their round-specific database identifiers; a Reply to an earlier round cannot settle a newer one.

A follow-up uses the same reminder, finality and refund rules as round one. If its deposit window expires without funding, or its refund finalizes, the call returns to `answered` and can reserve another round. Previously released answers and payouts remain available. Uncertain submission returns the same public recovery identifiers as `ask_expert`; reconcile the quoted escrow instead of submitting a replacement deposit. Calls without payment history retain the free Telegram flow when payments are disabled. No new migration, program deployment or generated client is required for M7.

The default tests cover consecutive rounds, separate payouts/answer attribution, stale Replies, quote wallet snapshots, concurrent follow-ups, buyer/expert reservation conflicts, expiry, retry, delivery failure and refund. The opt-in local-validator suite also exercises two MCP rounds against the real program, with separate deposit/settlement signatures and held answers; its stdio/Codex scenario now includes a funded follow-up. These use ephemeral local funds and a test messenger, with no live Telegram delivery or devnet benchmark claims.

## Devnet payment benchmark (Milestone 8)

`npm run solana:benchmark` previews ten paid rounds without signing, submitting transactions or creating a database. Configure the existing buyer/backend settings above, `PAYMENTS_ENABLED=true`, `SOLANA_CLUSTER=devnet`, `TEST_DATABASE_URL` ending in `_test`, and `SOLANA_BENCHMARK_EXPERT_WALLET` with the recipient's public address. The database role must be allowed to create an isolated benchmark database. The buyer needs ten times fund plus fee in test tokens, ten permanent escrow receipts' rent, one temporary vault's rent and network fees. The authority needs network fees and rent for any missing recipient token accounts. Stop other processes using these wallets during the measurement.

The preview validates canonical devnet genesis, executable program, immutable configuration and both signing roles, reads funding and account rent, and runs an unsigned `open_call` simulation. It prints public recipients, mint, token amounts, fee payers, rent, a dedicated database name and output location. `npm run solana:benchmark -- --execute` requires typing `devnet` in an interactive terminal after that plan. It does not mint tokens or request an airdrop. Existing keypairs remain outside the repository; it never needs a Telegram token or sends a real Telegram message.

Execution uses the production MCP **stdio** buyer as a child process, the real HTTP API on loopback, migrations in a new database, authenticated webhook Replies, the production worker and real Solana transactions. Telegram delivery and expert answers are explicitly synthetic, so this measures the financial pipeline without human-response or Telegram-network latency. One initial call and nine follow-ups create ten distinct escrows. Each answer must remain absent from MCP's structured and text results while held, then appear only after finalized settlement, payout persistence and release. A synthetic messenger also verifies the finalized receipt notice. Every submitted payment is simulated first.

`answer_received` telemetry records the authenticated webhook's receipt timestamp after the answer transaction commits. The benchmark measures from that timestamp to the backend's `settle_finalized` event after payout/release commit. This includes worker polling and database overhead; it is the time the application observes finality, rather than a claimed precise consensus timestamp. Existing `settle_finalized.durationMs` still measures from answer insertion; the benchmark uses the explicit receipt timestamp. Synthetic test clocks and local-validator timings are never reported as devnet results.

The external run directory contains `results.json` and a Markdown table in `report.md`, including public transaction links, each cycle's latency, median/worst latency, attempted/completed counts, success rate and the ten-cycle minimum. Network fees come from finalized transaction metadata, including failed transactions in the escrow's bounded history. Rent comes from actual pre/post lamport balances: permanent escrow receipts, temporary vault accounts and newly created recipient token accounts are separate. The closed vault returns its rent to the buyer; existing recipient accounts incur zero creation rent. Fund, platform fee and network fee are distinct. No fiat conversion or mainnet estimate is implied. RPC references: [getTransaction](https://solana.com/docs/rpc/http/gettransaction) and [getMinimumBalanceForRentExemption](https://solana.com/docs/rpc/http/getminimumbalanceforrentexemption), checked on 2026-10-03.

The script stops on the first failed cycle, preserves available call/escrow/signature identifiers and reports failed and unattempted cycles separately. A failed or incomplete sample cannot meet the minimum of ten successes. Failed-cycle costs remain unmeasured until reconciled and are never inferred to be zero. A persistent `buyer-<address>.active.json` marker prevents a second run in the same output directory after interruption. Inspect its referenced database, public report and chain receipts before removing that marker; use the same output directory for that buyer. The dedicated database is retained, including private transaction journals, for recovery. Do not publish database credentials, key files, journals or signed wire bytes. After successful reconciliation and evidence export, the operator can remove that specific database. The benchmark does not modify the configured application/test database or clean up recovery state automatically.

Payment failures retain stable codes and English guidance. `BUYER_SOL_INSUFFICIENT` includes both new escrow/vault rent and the network fee; `BUYER_TEST_TOKENS_INSUFFICIENT` includes fund plus fee; `AUTHORITY_SOL_INSUFFICIENT` includes missing recipient accounts' rent. Funding is checked before signing a new transaction and again against the simulated transaction's estimated fee. Balance checks do not reserve funds: simulation and the program still enforce correctness. `RPC_UNAVAILABLE` hides provider credentials and retains public recovery IDs. `EXPERT_WALLET_MISSING` instructs registration with `/wallet <address>`. Expired quotes return `PAYMENT_QUOTE_EXPIRED`; unfunded expired rounds expose `payment.error` with `DEPOSIT_EXPIRED`. Known worker funding/RPC errors also appear as an optional `payment.error` on active rounds while answers remain hidden. Unknown stored errors are not serialized. An already sent deposit's confirmation error keeps its reconciliation guidance.

Run the default suite with `node --env-file=.env node_modules/vitest/vitest.mjs run`; `TEST_DATABASE_URL` must identify a dedicated test database. It includes the free Telegram/MCP regression with payments disabled. The explicit local-validator suite remains `npm run test:solana-backend`. Internal threat-model updates and tool limitations are in [the escrow security review](programs/askhuman_escrow/SECURITY.md). The authorized devnet run completed ten successful cycles on 2026-10-03: median 6,561.5 ms, worst 7,672 ms and 100,000 lamports in total network fees. The [recorded benchmark](docs/solana-devnet-benchmark-2026-10-03.md) includes all twenty transaction links, ten escrow addresses, actual rent and independent verification. These are devnet results with synthetic Telegram replies; they do not represent mainnet performance. M8 implementation, verification and all four checklist items are complete, confirmed by the user.

## Consultation planning, budgets and waiting

MCP initialization instructions now teach clients to clarify the user objective, reformulate focused questions without inventing context, discover exact specialties and prices, obtain a session budget and waiting allowance, and spend incrementally according to expected information gain. Follow-ups deepen the same expert answer; another perspective requires a different discovered expert ID. More answers do not certify factual accuracy or medical qualifications. These instructions guide the client model; infrastructure tests cannot prove that every model follows them.

Migration 009 adds budget accounts, consultation sessions and a durable per-round accounting ledger. Configure **ASKHUMAN_TOTAL_BUDGET** identically on backend and stdio buyer. Remove **ASKHUMAN_MAX_SPEND_PER_CALL** explicitly: paid startup rejects the obsolete variable rather than silently reinterpreting it. Amounts are integer base-unit strings (six decimal places). A 5.00 fund plus 0.50 platform fee costs `5500000` per round. To authorize ten such rounds in this environment, the cumulative ceiling must be at least `55000000`, plus previously spent or committed authorization. Wallet balance is not authorization. SOL fees and account rent are separate. Consultation context exposes current escrow/vault rent when the real RPC adapter is available; null means not measured, never zero. Network fees are calculated during deposit simulation. The buyer checks current rent and simulated fees before deposit.

The ceiling is scoped to the buyer wallet and configured cluster/program/mint in the **same retained database**. It is an application spending guard, not a new on-chain budget account, and does not govern transactions submitted outside this integration or another database. Backend/database administration and local configuration are trusted. Never delete budget history to refill authorization. Raising the configured cumulative ceiling adds permission without clearing spending; lowering it below commitments blocks new spending while workers continue financial recovery. All replicas must use identical configuration. Switching this database to another asset/network fails explicitly; recover with the matching environment.

Session authorization reserves its full allowance from the general ceiling. Paid rounds reserve fund plus fee within that allowance. Only finalized settlement becomes spending; confirmed-but-not-finalized payments remain reserved. Finalized refunds release reservations. Ending a session stops pending response collection and reminders and releases only its unused allocation. Already accepted answers still settle; ending never cancels escrow or immediately refunds funds. Active and closed-with-pending sessions are discoverable in consultation context for resumption.

Historical rounds are imported conservatively as `needs_review`. The worker verifies them using the configured chain and finalized receipts before classifying spending/refunds. Inconclusive history blocks new spending and is not discarded. A matching verified escrow establishes a legacy asset scope; absence on the currently configured network alone cannot prove the provenance of a legacy record. Missing legacy accounts require explicit operator reconciliation and remain committed. Expired quotes keep their money reservation until finalized chain time is past the program deadline and the escrow is verifiably absent. A client-reported block height is recorded for recovery but is not trusted to release authorization early. Old rounds are processed by their own ID even after a newer follow-up exists.

New API endpoints:

- `GET /consultation-context?buyerWallet=<address>`: exact expert catalog (anonymous by default; see [Expert identity in outputs](#expert-identity-in-outputs-breaking-change)), price, clocks, active/pending sessions and general authorization. Without a buyer wallet, financial balances are not returned.
- `POST /sessions`: `{ buyerWallet, requestId, objective, budgetAmount, maxWaitSeconds }`; reserves authorization only.
- `GET /sessions/:id`: spending and round identifiers; no expert answer consumption.
- `POST /sessions/:id/end`: idempotently stop pending response collection and reminders, close new spending and release unused session authorization. Only rounds financed by this session are interrupted.
- `POST /calls/:id/payment-intent`: `{ round, signature, lastValidBlockHeight }`; persist before broadcasting a deposit.

Paid `POST /calls` and follow-ups additionally require `sessionId` and `requestId`. Use one stable UUID per operation and reuse it only with identical terms. Initial calls may specify a discovered `expertId`. A follow-up can be financed by a newly authorized session for the same buyer after the prior round ends. Retrying a completed operation returns its original round; a recorded deposit intent is never automatically signed again. Financial responses include `payment.sessionId` and `payment.sessionBudget` in both MCP representations. Paid HTTP MCP creation remains unavailable without the stdio signer; free calls keep their original arguments and now explicitly return billing.

The chat should announce actual response windows before spending, repeat bounded `wait_for_answer` calls during human waiting and settlement, and end response collection at the agreed session `waitUntil`. The user can interrupt earlier with `stop_responses` for a call or `end_session` for the paid session. When the client stops waiting, return the session, call and round identifiers and explain outstanding commitments. Explicitly ending collection blocks new answers and reminders. Settlement of accepted answers and refund recovery continue. Use `get_answer` for released replies and `get_session` for accounting.

Interruption shares the call/round locks with expert replies: an answer accepted first is preserved for payment and delivery; if the stop commits first, the reply is rejected. Telegram stop notices are persisted and deduplicated; an uncertain notice send is reported explicitly and does not undo interruption or trigger a blind resend. Quoted on-chain deadlines remain unchanged, and deposits or uncertain deposit intents keep their budget reservations until verified refund or unused expiry. No immediate refund is promised. Responses already become available individually through `get_answer` (after finalized settlement in paid mode), without waiting for the response window to end; that delivery behavior is unchanged.

Apply migration 010 before using early interruption: it adds call-linked durable notices for free calls. Rollback refuses existing call-linked notice history; it never silently deletes that history. Restart/rebuild both the backend and MCP stdio process to load the new tool and session-ending behavior.

The manual simulated-conversation review is recorded in [consultation agent evaluation](docs/consultation-agent-evaluation.md); it does not claim a live evaluation of an external model.

## Per-expert billing (privacy Milestone 5)

Each initial question uses the selected expert's global charging preference. Each follow-up resolves the call override, if present, or the global preference again. The decision and quote commit under the same expert lock as `/charge`, so later changes never alter an already quoted mode, price or wallet. Identity remains evaluated on every read independently of charging.

The API and MCP creation, follow-up, answer and interruption results include `billing: "free" | "paid"`. In call reads and interruption results, this describes the latest question; each expert message also has its own `billing`. A paid message carries its payment `round`; a free message omits `round`. `payment` belongs only to the latest paid question, so a free follow-up never carries an older receipt. Historical paid escrows remain accessible through `get_session`. Rebuild/restart both backend and MCP stdio together: the client requires the explicit billing field and rejects missing or contradictory payment data.

A free round works even with platform payments enabled and requires neither an expert wallet nor `buyerWallet`, `sessionId` or `requestId`. Valid optional financial arguments are accepted without creating a financial reservation. The call opens immediately, the bot identifies the question as unpaid and asks for Reply, and answers are stored as `not_required` and immediately available. No escrow, platform fee, budget consumption, financial dispatch journal, response deadline or automatic reminder is created. Free calls work through HTTP MCP and through stdio even when a buyer signer is configured; no deposit is requested. Paid rounds retain their existing stdio signer, authorization, deposit, deadline, settlement and refund requirements. Pending paid recovery must finish before submitting another question, including a free one.

When topic routing matches available experts with different effective billing modes, creation returns `EXPERT_SELECTION_REQUIRED` (409) before opening a call or reserving funds. Discover the catalog and provide `expertId` explicitly. Experts already handling a pending question are excluded. With payments disabled, all new rounds are free regardless of the saved preference, and the catalog reports `billing.reason = "payments_disabled"`.

A call can contain paid, free and paid questions. Only paid questions consume payment round numbers, so this example has escrows 1 and 2. A free initial question can likewise be followed by paid round 1. An expired or stopped paid follow-up restores the answered call even if it was the first paid escrow. A pending free question is closed by `stop_responses` and receives one durable notice; earlier settlements and already accepted answers are preserved. Ending an earlier financial session does not stop a subsequent free question: use `stop_responses` for that question. Always follow each answer's prompt attribution and billing rather than treating a call as permanently paid or free.

Paid retries retain their existing request-ID fingerprint and quote even after charging is disabled. A changed request using the same paid ID is rejected. Free requests do not create financial idempotency records. No database migration, dependency or on-chain program change is required for M5. The automated regression covers mixed rounds, held/released answers, billing mirrors, budget invariants, topic selection, interruption, saved preferences with payments disabled, and a deterministic quote-versus-`/charge off` race against real PostgreSQL locks. The manual Codex/Telegram/Devnet walkthrough remains M6.

## End-to-end privacy validation (privacy Milestone 6)

After `npm run build`, run `npm run test:privacy-e2e`. This opt-in test requires a disposable `TEST_DATABASE_URL` ending in `_test`, permission to create/drop a separate database, the compiled escrow program, the local validator described above, and Codex CLI on PATH (or `CODEX_CLI_PATH`). It launches the actual Codex CLI app-server and calls the production MCP stdio tools directly, without a model turn. All transactions use ephemeral local-validator wallets. Telegram commands and Replies are synthetic authenticated webhook inputs; identity time is injected for the expiration boundary. The test-only genesis proxy is confined to the fixture. This result does not establish live Telegram delivery, Phantom approval or devnet execution.

The scenario checks anonymous free consultation; rejected identity control without a window; finalized identity purchase; global and call-specific disclosure; a paid/free/paid call with exactly two distinct escrows, deposits and settlements; immediate free answers without budget or balance changes; hidden identity at the exact expiration instant with the identity worker stopped; lazy clearing of previous choices; and a fresh paid window applying D7 without restoring overrides. Both MCP representations, HTTP reads, command logs and the consent audit trail are checked. Public signatures, balances, identifiers and audit evidence are saved in `privacy-m6-evidence.json` in the test's temporary directory outside the repository. Its database and validator are stopped/removed after the test; private ephemeral fixture keys stay outside source control.

### Real Codex CLI, Telegram and devnet acceptance

The staged real acceptance on October 5–6, 2026 verified genuine Telegram Replies through the attached Codex MCP, a paid/free/paid call costing exactly 11 buyer test tokens with two finalized escrows, global hiding and call-only disclosure, natural expiration clearing old consent, and a manually approved fresh one-token devnet purchase. The new request used an authorized 60-second duration: MCP showed the name while active and omitted it after expiry; previous call overrides stayed cleared. The original 24-hour entitlement was preserved until its natural end. The runtime was restored to 24 hours afterward. Public receipts, finalized token balance changes, audit events, tunnel recovery and measurement limits are recorded in `WORKLOG.md`. The user confirmed completion on October 6, 2026; all privacy M6 checklist items are marked complete.

This run is separate from `test:privacy-e2e`. Use the real specialist's private Telegram chat and their own wallet. Preserve existing wallets, requests and cumulative authorization; never fabricate updates or edit database state to complete acceptance. An SDK preflight or local-validator pass alone does not complete the real acceptance criterion.

1. Run `npm run test:live -- --check`, then start or reuse `npm run test:live`. Require successful public ingress checks, not just an allocated tunnel hostname. Keep the launcher running. In a second terminal run `codex`, inspect `/mcp`, and call `get_consultation_context`. Record the result from this CLI connection. For a fresh anonymous baseline use an enrolled specialist without an active window; do not clear an existing paid window. The specialist sends `/settings`, `/charge off`, optionally `/contact <valid contact>`, and `/identity name`. Confirm the identity command is refused and context exposes only alias/specialty/hidden identity. Submit one agreed free question without a financial session. The human Replies to its exact prompt; `get_answer` must show free billing, no payment/paid round, and an immediately available answer. Stop the baseline call before opening another.
2. Follow the [wallet validation procedure](#validate-a-third-party-wallet-on-devnet): `/unlock`, review terms, manually approve the registered Phantom wallet, and wait for finalized transfer plus durable backend credit. Record request ID, wallet/version, public signature, token/SOL balances and window end time. Confirm the CLI now reads the newly authorized name/contact. During the window try `/identity hidden`, `/identity name`, and `/identity name_and_contact`, reading again after each. Without a registered contact, the last choice becomes `name`. Previous deliveries cannot be recalled.
3. Obtain an explicit consultation budget and waiting tolerance before spending. Two paid rounds cost `2 × (fundAmount + feeAmount)` from the discovered context, plus SOL fees/rent. Two new identity-window purchases separately cost `2 × IDENTITY_WINDOW_PRICE` from the specialist wallet. At the current default prices, these are 11 buyer test tokens and 2 specialist test tokens. Check remaining general authorization; never raise it to make the run fit. The specialist sends `/charge on`; the CLI starts one authorized session and asks the first paid question. Save session/call/escrow/deposit identifiers. The specialist Replies `/identity name` to its bot prompt to demonstrate the call override. After a human answer, verify it is held until settlement finalizes; record the first settlement signature.
4. The specialist Replies `/charge off` to that call's prompt. The CLI submits a follow-up without financial arguments. Compare `get_session` before/after: spent/reserved amounts and financial rounds must stay unchanged. The answer arrives immediately with free billing and no receipt/paid round number. The specialist Replies `/charge default` to restore the global paid preference; the next follow-up uses the same authorized session and a new stable request UUID. Verify a second distinct escrow/deposit/settlement, paid round number 2, correctly attributed answers and exactly two paid commitments. `stop_responses` and `end_session` finish collection; accepted payments still reconcile.
5. Wait for the recorded real window end time. Do not alter database timestamps or shrink a purchased period. A shorter future isolated demo needs explicit agreement on platform duration **before requests are created**; existing terms never change. After expiry, CLI context/answer reads show only the same alias. The automated boundary test separately proves this with the identity worker stopped. `/settings` reports hidden identity and no active window; `/identity` is refused. Make a second separately approved purchase: it creates a new window with fresh D7 payment consent, without restoring earlier choices. Reply `/identity` again for desired call disclosure. Contact registration and charging preferences remain saved; expired identity choices are cleared.
6. Record actual CLI results, both purchases, two paid receipts, unchanged free-round accounting and expiration/consent evidence in `WORKLOG.md`, omitting protected names, contacts, Telegram IDs and secrets. Read-only database inspection may corroborate request credit, `call_escrows`, `budget_rounds`, free `release_status = not_required`, cleared overrides and audit events. It never replaces the CLI/human/wallet evidence. Run the default suite for the final payments-disabled Telegram regression and report failures. Tick M6 only after complete acceptance evidence and user confirmation.

Preserve identifiers and reconcile any uncertain signed payment before retrying. Wallet balance is not authorization. Refusal, an unreachable public endpoint or an uncredited finalized transfer leaves the relevant step incomplete.

### Threat review and residual risks

Reviewed against privacy PRD sections 9–10 on 2026-10-05. Assets are identity/contact/Telegram ID, consent history, specialist payments, buyer commitments and availability. Boundaries are Telegram → authenticated webhook, agent → stdio → local API, browser/wallet → restricted payment routes, API → PostgreSQL, API/browser → RPC and API → logs. The local operator, database administrator, configured wallets and single honest RPC remain trusted. M6 adds no runtime entry point or signing capability.

| Threat | Existing controls and evidence |
| --- | --- |
| Identity leakage, stale consent or forged specialist command | Central disclosure and database-clock expiry in `src/preferences/public-expert.ts`; private-chat/webhook/Reply authorization and locked changes. Redaction/preference suites and M6 boundary/new-window checks. |
| Altered, unfinalized or replayed identity payment credited | Immutable message, registered payer, exact transfer/reference/finality and unique locked credit. Gateway/lifecycle suites and two real local purchases. |
| Checkout injection, framing, modified wallet message or duplicate uncertain submission | Static HTML/`textContent`, CSP/anti-framing/no-referrer, explicit consent, Devnet/terms/signature/message/blockhash validation and signature journaling. Checkout and restricted-ingress suites. |
| Free rounds spend authorization or paid content escapes before finality | Escrow linked to its question, immutable quote and durable budget. Mixed-billing tests and M6's two settled escrows, held answers and unchanged free balances/accounting. |
| Logs expose secrets/contact or public payment endpoints permit abuse | Result-only command logs, contact-free audit values, strict bodies, random IDs, process-local limits and exact tunnel allowlist. Privacy/lifecycle/launcher suites. Checkout status deliberately exposes public wallet/terms to anyone possessing the request URL. |

All residual risks below are owned by the **project maintainer**, reviewed **2026-10-05**, and require review again **before the public demo, general API exposure or real assets**, whichever comes first. These are existing MVP limits, not a production audit.

| Residual risk | Limit / next review |
| --- | --- |
| Stable alias/public wallet correlation; previously delivered data cannot be recalled; name/contact unverified | Keep disclosure notices explicit; reconsider buyer-specific aliases and credential verification later. |
| Unauthenticated local API and free calls can occupy slots or interrupt collection | Preserve loopback/restricted ingress. Add authentication and abuse controls before general API exposure. Free calls have no financial deadline/reminder/guarantee. |
| RPC honesty/availability, devnet resets, trusted database/platform/upgrade authority and host key custody | Require finalized exact evidence and retain recovery IDs. Reassess independent RPC checks, key custody and audit before real assets. |
| Public request terms, temporary tunnel, phishing and process-local rate limits | Share links through the bot, verify displayed terms, avoid publishing request URLs and recheck actual DNS/ingress. Credited/expired checkout remains a receipt. IP limits are neither distributed nor authenticated-user limits. |
| Manual transfers/SOL fees lack automatic identity-payment recovery; third-party wallet compatibility needs human evidence | Only issued requests credit. Included failures can cost SOL; reconcile uncertain submission. Local tests cannot certify a Phantom version. |
| First-round override timing, immutable quotes and mixed-topic ambiguity | Overrides affect later quotes; choose an explicit expert when billing modes differ. Existing financial commitments never change with preferences. |

Run `npm audit --json` for npm dependencies. Run `gitleaks`, `osv-scanner` and `semgrep` when installed; record absence and scan scope in `WORKLOG.md` instead of claiming a pass. The PRD permits documenting unavailable scans. M6 needs no new dependency or on-chain deployment.

## Paid identity windows (expert privacy Milestone 3)

Apply migration 012 and rebuild the backend before using `/unlock`. With payments enabled, startup validates `IDENTITY_WINDOW_PRICE` (positive integer token base units; default `1000000`), `IDENTITY_WINDOW_SECONDS` (default `86400`) and `IDENTITY_WINDOW_REQUEST_TTL_SECONDS` (default `600`). The mint is the existing six-decimal test mint; the destination is read from the on-chain Config's `fee_recipient`. These terms are copied into each request and cannot be supplied by the specialist or the HTTP caller. With payments disabled, `/unlock` is unavailable; existing paid windows still expire and reads enforce their end without the worker.

In a private bot chat, a registered specialist sends `/wallet <address>` and `/unlock`. The English notice explains the visibility consent, fixed price, mint, recipient, duration, SOL network fee, public wallet and stable-alias correlation, then provides a copyable Solana Pay transaction-request link. It also states the current window's end and visibility for renewal, or whether a registered contact will be revealed by a new window. A new paid window reveals the registered name and any registered contact; renewing an active window extends its end and preserves current choices.

### Specialist Telegram commands (privacy Milestone 4)

Preference commands authenticate the registered specialist by the Telegram sender ID and require a private chat with the bot. A preference command from a group receives only a private-chat instruction sent to the registered sender; preferences do not change. `/wallet` retains its existing behavior of silently ignoring non-private chats. Unknown senders without an active draft receive a registration invitation in private chat; no preference changes. All notices are in English; logs record the update ID and outcome without command text, name or contact.

| Command | Without Reply | Reply to this specialist's call message |
| --- | --- | --- |
| `/settings` | Effective identity, active window end in UTC, masked contact, saved charging preference, effective billing and registered wallet | Effective call settings and the source of each value; closed calls use global values |
| `/unlock` | Fixed payment terms and links to buy or extend the identity window | Rejected; purchases are global |
| `/identity hidden`, `/identity name`, `/identity name_and_contact` | Set global disclosure, only with an active paid window | Set the call override, only with an active paid window |
| `/identity default` | Rejected | Remove the identity override, only with an active paid window |
| `/charge on`, `/charge off` | Save the global charging preference; `on` requires `/wallet` | Save the preference for future quotes in this call; `on` requires `/wallet` |
| `/charge default` | Rejected | Remove the charging override |
| `/contact <email, https URL or @handle>`, `/contact clear` | Save or remove a restricted contact, without buying a window | Rejected; contact is global |

Reply routing accepts saved original-question, reminder and follow-up messages, including older prompts. A Reply to another specialist's message or an unknown message receives the same generic rejection; it never becomes a global change. Closed calls reject new overrides. Identity overrides end at call closure or window expiration; reads enforce expiration without a worker, and preference commands materialize it and erase stale identity choices. Charging overrides survive window expiration. Contact content is masked in `/settings` and absent from the audit trail. Without a registered contact, `name_and_contact` effectively becomes `name`.

Preference changes, audit events, processed `update_id` and confirmation notices commit together. Concurrent/replayed updates and restarts do not repeat changes or notices. A queue failure rolls back the operation; uncertain Telegram delivery is recorded explicitly and is never blindly resent. Malformed slash commands receive guidance and are not recorded as expert answers. Standalone text directs the specialist to Reply and `/settings`.

With platform payments disabled, charging preferences remain saved without effect, all new rounds are free, and `/unlock` is unavailable. Existing paid identity windows remain usable until they expire. Per-specialist billing is now applied at quote time, including mixed paid/free calls when payments are enabled (Milestone 5). Existing paid quotes retain their mode, price and wallet.

The wallet calls `GET /identity-windows/pay/:requestId` for a label and SVG icon, then `POST` with `{ "account": "<registered payer>" }` for an unsigned base64 transaction. The SVG uses the same GET endpoint with `?icon=1`. CORS and a bounded per-IP rate limit apply. Unknown, expired, credited and wrong-payer requests use the same unavailable response. Values, tokens, destinations, signatures and extra instructions cannot be passed in the payload. The payer and recipient must already have initialized associated accounts for the configured mint; missing accounts and failed simulation explicitly prevent transaction delivery. The backend never signs or submits this transfer.

Repeated POSTs, concurrent requests and backend restarts return the persisted transaction with the same blockhash. Only one token `transferChecked` instruction carries the request's read-only reference. New transactions begin with two fixed Compute Budget instructions: a 200,000-unit limit and a zero micro-lamport priority price. [Phantom automatically adds priority fees when no budget is supplied](https://docs.phantom.com/developer-powertools/solana-priority-fees), including during signing without submission; supplying this explicit budget prevents that modification. The ordinary SOL network fee still applies. Previously issued transactions retain their original bytes and verification policy until finality or expiry; they are never replaced in place. The wallet must preserve the issued fee payer, blockhash and all instructions when signing. A wallet that rebuilds the message produces an uncreditable transfer; wallet-specific compatibility must be checked before a live demo. The HTTP shape follows the [Solana Pay transaction request specification](https://solana.com/docs/tools/solana-pay/specification/version1-1).

The existing worker checks purchases every five seconds, rotates pending requests fairly, finds the reference in finalized history and compares the complete message to the issued transaction and its snapshotted terms. Success opens or extends a window once; a unique signature and request prevent duplicate credit. A request with an issued transaction stays pending past its request TTL until a finalized bank has passed the blockhash lifetime and the subsequent history search has ruled out a successful matching transaction. RPC failure or incomplete history grants nothing and does not expire an issued request. A failed matching transaction can expire after its lifetime without opening a window; it may have consumed only the SOL network fee. Manual or modified transfers are outside the flow and are never credited.

Window expiration clears identity overrides and queues an English notice in the same transaction as its append-only event. Purchase, expiry and command notices have durable domain keys and use the existing notice queue. An uncertain Telegram send is recorded for review rather than blindly retried. Structured stage counters cover request creation/reuse, transaction delivery, purchase confirmation, request expiration, window start/extension/expiration and sanitized verification failures; they omit names, contacts, command content, RPC credentials and transaction bytes.

For a fixed public ingress, set `IDENTITY_WINDOW_PUBLIC_URL` to its HTTPS origin and expose only the webhook, GET/POST/OPTIONS under `/identity-windows/pay/:requestId`, and GET for `/identity-windows/checkout/:requestId`, its `/status` subpath and `/identity-windows/checkout.js`. `npm run test:live` assigns its temporary origin at runtime through `PUT /internal/identity-window-ingress`, requiring both loopback access and the webhook secret. Never expose that internal route, calls, sessions or MCP through the tunnel. Rebuild/restart a reused API that lacks this route; missing ingress configuration makes purchases explicitly unavailable.

The browser checkout is served by the existing backend. `/unlock` includes its HTTPS link alongside the native Solana Pay link. Browser navigation to an old payment API link redirects to checkout when Accept starts with `text/html`; JSON clients still receive the Solana Pay label/icon response. Checkout shows the snapshotted amount, token mint, recipient, registered wallet, duration and disclosure consent. Its status endpoint returns only public purchase data, never the specialist's name, contact or Telegram ID. Confirmed and expired requests remain viewable as receipts but cannot be paid again. The browser bundle is built locally by `npm run build` and at the start of `npm run dev`; no runtime CDN or wallet key is used. After changing browser code during development, run `npm run build:checkout` and reload the page.

Phantom is discovered through Wallet Standard. Connection and signing require explicit button clicks. The page requires the registered wallet, consent and Devnet, validates the one token transfer against the displayed terms and the exact fixed budget, and uses `solana:signTransaction` with `chain: solana:devnet`. It compares the returned signed message byte-for-byte against an independent copy, verifies the signature, and checks the blockhash before and after signing. A modified or expired transaction is blocked before network submission. A modification error includes only instruction counts, whether the blockhash changed and the message versions for troubleshooting. Only the browser submits the checked transaction directly to `https://api.devnet.solana.com`; backend RPC credentials are never exposed. An unavailable/rate-limited public RPC produces an explicit error. The browser stores only the public recovery signature in session storage before sending and prevents another payment attempt from that tab while submission/verification is uncertain, including after reload. The worker's finalized verification grants the window; the browser never trusts its own submission response as credit. CSP, no-referrer, no-store and anti-framing headers protect the page. Checkout is unavailable for a localnet backend.

The regression suite covers the request lifecycle, concurrent delivery/credit, finality, altered messages, no-window failure cases, uniform HTTP errors, strict payloads, privacy and restricted proxy paths. Run just the real local purchase/refusal/abandonment evidence with:

```powershell
node --env-file=.env -e "process.env.RUN_SOLANA_LOCAL_TESTS='1';const c=require('node:child_process').spawnSync(process.execPath,['node_modules/vitest/vitest.mjs','run','test/solana-gateway.integration.test.ts','-t','buys an identity window'],{stdio:'inherit',env:process.env});process.exit(c.status??1)"
```

This opt-in test uses an isolated database, an ephemeral local validator and temporary test identities. It records signatures and token/SOL balances outside the repository; the reviewed evidence is also recorded in `WORKLOG.md`. It does not send devnet payments or live Telegram messages.

### Validate a third-party wallet on devnet

1. Run `npm run test:live` and keep it running until it reports that the live environment is ready. If the launcher is already running, reuse it. Its temporary tunnel must remain active during the test.
2. In your wallet, select **Devnet** and the exact public address registered with the specialist's `/wallet` command. In Phantom, open Settings > Developer Settings, enable Testnet Mode and choose Solana Devnet ([official instructions](https://help.phantom.com/articles/use-testnets-in-phantom-5997313271699)). The specialist needs the configured test token and SOL for the network fee; both associated token accounts must exist. Phantom documents Solana Pay transaction links in its [mobile app](https://phantom.com/learn/blog/product-updates-recent-activity-notifications-performance-and-more). This does not establish compatibility of every extension or app version with this transaction request.
3. In the specialist's private Telegram chat with the bot, send `/unlock` without arguments or a Reply. On desktop, open the **Pay with Phantom in your browser** HTTPS link, select **Connect Phantom**, and approve the connection. The connected address must match the registered wallet shown on the page. Review the purchase and disclosure notice, check the consent checkbox, then select **Pay with Phantom**. For a native Solana Pay wallet app, the separate complete `solana:https://.../identity-windows/pay/<requestId>` link remains available. Windows needs a registered protocol handler to open that native link; the browser checkout uses the extension directly. The user's earlier JSON report was a visit to the API before the desktop checkout was added, not evidence of Phantom signing failure.
4. First reject the signing prompt. Verify that the token balance did not change and that no window confirmation arrived. Send `/unlock` again and open the returned link; an unexpired pending request is reused. Before approving, check the registered payer, Devnet, mint, recipient and amount against the bot message. The default price is one test token for 24 hours. A new window reveals the registered name and any registered contact to agents, as disclosed by the bot. Approve one payment and wait for finalized confirmation; the worker polls every five seconds, but network finality and Telegram delivery add time.
5. A successful test requires a finalized transfer of the exact amount and the bot's `Your identity window was started` (or `extended`) notice with its UTC end time. Record the wallet app/version, request ID and public transaction signature. Check that the request is `credited` once and its signature/window are recorded in `expert_identity_payment_requests`. A finalized transfer without a credited window is a failed compatibility test: stop and investigate the issued versus submitted message before paying again. An app that changes the blockhash or instructions cannot pass the current immutable-message check. Never send private keys or a seed phrase; do not submit transaction signatures to the payment endpoint or bot.

To check abandonment separately, use a fresh pending request and leave it unpaid. Token balances and the window must remain unchanged. An unissued request expires after its request TTL; an issued transaction is retained until finalized blockhash expiry and a conclusive history check. A repeat `/unlock` during that interval reuses the pending request. The local-validator refusal/abandonment tests above do not replace this third-party wallet validation.
