# Baileys development connection

Current direction: [WhatsApp PRD](../PRD-MVP-Integracao-WhatsApp.md), selected by the user on 2026-10-21. The former [Cloud API specification](whatsapp-cloud-api-archive.md) and [Meta evidence](whatsapp-m0.md) are historical. Baileys uses an existing WhatsApp account as a linked device; Meta's public test sender cannot be paired here.

On 2026-10-21 the user confirmed marking the completed M0 preparation: documented decision/dependencies/procedure, private session directory and local panel, synthetic boundary checks and minimal readiness evidence. Pairing was deferred and the unused panel was stopped. Real connection, self-message delivery and session restoration remain open. Each later milestone in the PRD now carries its own real-validation dependency; synthetic development can advance through M4, while the controlled pilot waits for actual pairing and the integrated checks.

## Run M0 locally

Requirements: the repository's Node.js 22+ runtime, installed dependencies and WhatsApp on the operator's phone. No Graph token, App Secret, business onboarding, public webhook, Meta MCP or database is required by this launcher.

```powershell
npm run whatsapp:baileys -- --check
npm run whatsapp:baileys
```

Open **http://127.0.0.1:3113** on this computer. In WhatsApp, open **Linked devices → Link a device** and scan the displayed QR. Pairing is an operator action; do not paste the QR or session files into chat. The page refreshes the QR as it changes, then hides it when connected. It does not import conversations or automatically reply to incoming messages.

Once connected, **Send one test to the linked account** sends exactly `AskHuman WhatsApp connection test.` to the paired account itself. The local panel allows one attempt per process, including uncertain attempts; it never retries a message automatically. `accepted` is not delivery. Look for `delivered`/`read` receipts where available and inspect the message on your phone. This diagnostic path cannot send arbitrary consultations or select another recipient.

Stop the foreground command with **Ctrl+C**. The socket closes without logging the account out. A subsequent run reuses saved credentials; actual restoration must be observed before claiming it works for this account. Removing the linked device in WhatsApp revokes the session. Revoked/invalid session files are not automatically deleted or replaced; review the old account/session before pairing again into a new private directory.

## Private configuration

| Setting | Development behavior |
| --- | --- |
| WHATSAPP_BAILEYS_AUTH_DIR | Absolute path outside the project; default is `~/.askhuman/whatsapp-baileys-dev`. Existing path ancestors/junctions are resolved before credentials are created. |
| WHATSAPP_BAILEYS_PORT | Explicit loopback panel port; default 3113. A port conflict fails instead of selecting another port. |
| WHATSAPP_PROVIDER | Current project default is `baileys`. The old adapter requires explicit `cloud_api`; there is no automatic provider switch. |
| WHATSAPP_ENABLED | Keep `false` in the main application. Baileys consultation dispatch is not implemented; enabling the main runtime fails explicitly for this provider. The M0 launcher is independent. |

The private directory contains long-lived linked-device credentials and Signal keys. Protect it with the operating system's user access controls and exclude it from unencrypted/shared backups. The development multi-file helper is not the production session-store design. `askhuman-session.lock` holds the owning PID and prevents concurrent use. If the process crashes, verify that this exact owner is gone before manually removing only the stale lock; never delete the auth directory to hide an error.

The panel binds only `127.0.0.1` and validates exact Host, request Origin and a per-process action token. It disables caching and framing. QR is rendered in memory and served locally as PNG; no QR file or raw credential is logged. Do not expose this panel through a tunnel or reverse proxy. It has no API/MCP, payment or application-webhook routes.

The isolated launcher also redacts dependency console arguments: libsignal can otherwise print complete session objects even when the socket logger is quiet. Console diagnostics retain only fixed codes and method/severity; the socket logger retains warnings/errors as fixed diagnostics. Counts remain visible on the panel. Raw keys, content, addresses and dependency stack traces are not written to logs. The main application's console is unaffected.

Only selected connection failures reconnect, with at most three attempts and waits of 1, 3 and 10 seconds. Logout is terminal. Credential-save failure stops the connection. Message send, QR pairing, reconnection and domain consent are separate operations.

## Implementation and verification

- Session controller: [session.ts](../src/whatsapp/baileys/session.ts).
- Operator launcher and local panel: [whatsapp-baileys-test.ts](../scripts/whatsapp-baileys-test.ts).
- Synthetic session/HTTP boundary checks: [whatsapp-baileys.test.ts](../test/whatsapp-baileys.test.ts).
- Dependency: `@whiskeysockets/baileys` **7.0.0-rc14**, pinned; qrcode/pino are also pinned. This is a prerelease.

Run `npx vitest run test/whatsapp-baileys.test.ts test/whatsapp.test.ts`, typecheck and scoped lint. These tests use synthetic sockets and a local temporary filesystem; no WhatsApp account or database is contacted. They prove state/error boundaries, not successful pairing or delivery. The `--check` command loads actual installed dependencies and validates configuration without creating a socket or a session.

The M1 session/account and identity contracts below are implemented locally. The full consultation adapter remains pending: durable ingress, Baileys Reply events, reconciliation, domain-owned dispatcher, consent and contextual review. Cloud API's numeric-ID parser and 24-hour/template guards must not be reused as Baileys rules or bypassed with synthetic service-window records. The retained Cloud outbox explicitly rejects Baileys namespaces.

## M1 identity and shared contracts

On 2026-10-21 the user confirmed M1's local implementation and synthetic verification and authorized its four implementation checkboxes. M1 remains partially complete: durable session events (M2), phone LINK/review/confirmation commands (M3) and actual namespace/account/JID/link verification after M0 pairing remain unchecked. Invitation acceptance also remains M3 work. These confirmations neither start a session nor enable consultations in the main application.

On the first authenticated connection, the M0 launcher writes `askhuman-account.json` in the locked private auth directory. It contains a random `baileys:<uuid>` namespace and the canonical linked account JID. The file is flushed before the session becomes `connected`; failure, corruption or another account closes the socket with a fixed private-safe error. Restarts retain the namespace. Device suffix changes alone are permitted. Account/JID values never appear in `/status` or dependency diagnostics. Do not remove or rewrite this file to repair an account mismatch: a different account requires a separate private session directory and gets a new namespace, without inheriting experts or calls. The existing development storage and process-lock limitations still apply.

`src/whatsapp/baileys/identity.ts` exposes internal session boundaries. `bindBaileysAccount` persists that exact namespace/account in `baileys_accounts` when domain integration is attached; this registry is immutable. M0 continues to require no database. `baileysAddress` accepts the authenticated session's account and exact individual sender JID. It removes only a device suffix, rejects unsupported domains and preserves `@s.whatsapp.net` versus `@lid`. It never reconstructs a phone number, converts Cloud IDs, reads contacts or treats a provider alternate address as automatic ownership proof. A new PN/LID identity needs its own authenticated link/replacement flow. These methods must never receive a buyer-supplied authenticated address; the durable session event integration is M2.

Migration `022` preserves `020`/`021` and Telegram backfill, validates Baileys identities against the registry and makes consultation destinations non-null. New consultations lock the same `experts` row for either channel, then use the existing shared open-call unique index. Future invitation acceptance must revalidate under this lock and create the real call in that transaction; M1 does not implement invitations or create placeholder calls. Telegram compatibility mappings are rejected for calls pinned to another channel. Rollback refuses to discard bindings or identity audit evidence; no production database is migrated by tests or the local M0 launcher.

`ChannelIdentityService` implements the following **internal authenticated-provider operations**:

- `beginLink(source, { replaceIdentityId? })`: issue one ten-minute challenge, store its hash and revoke prior pending challenges from that origin. The target is the other channel.
- `claimLink(client, destination, code)`: prove the destination through a trusted provider event inside its processing transaction. Bounded claims, occupied destinations, foreign namespaces and unsupported addresses cannot merge experts.
- `reviewLink(source, challengeId)` then `confirmLink(source, challengeId, confirmationDigest)`: require the same active source, a digest bound to the destination/channel/replacement and a still-valid challenge. Successful confirmation consumes it once. Telegram-to-WhatsApp and WhatsApp-to-Telegram preserve the same expert, alias, wallet, history and preferences. A real authenticated Telegram link updates the nullable compatibility column through its existing trigger; no artificial ID is assigned.
- Explicit WhatsApp replacement requires an authenticated Telegram origin and a fresh destination proof/review. It blocks while any consultation is not closed or a send is in progress/uncertain. It deactivates the old identity, preserves historical destinations, revokes its pending link challenges and cancels pending outbox items. New consent is required; old consent is never copied. Telegram replacement is rejected by this recut rather than bypassing the legacy identity invariant.
- `setPreference(source, channel)`: select an active linked identity for **future** consultations. Linking itself does not change preference or grant invitation consent. Repeated preference selection is idempotent. Linked/replaced/preferred events store private identity references without transport addresses or codes and cannot be updated/deleted.

The Telegram free/paid dispatcher, interruption/financial notices, feedback delivery and receipts now resolve the consultation's pinned identity; exact Reply lookup uses shared message mappings. Legacy identity-window operations originate on Telegram and retain that explicit channel through the real active identity, independently of future consultation preference. WhatsApp identity-window operations must bind their own origin when implemented; they cannot use the legacy Telegram service as a fallback. An unsupported destination produces `EXPERT_CHANNEL_UNAVAILABLE`, with no Telegram substitution. Provider-specific registration and Telegram commands still accept real authenticated Telegram sender IDs; their WhatsApp command equivalents and phone review UX belong to M3. A WhatsApp-only or WhatsApp-preferred expert remains unavailable for new consultations until M2–M4 implement the transport/domain flow. Existing Telegram consultations keep their channel after a preference change.

Synthetic coverage: `test/whatsapp-baileys-identity.test.ts` and `test/whatsapp-baileys-identity.integration.test.ts`, plus the existing WhatsApp/Telegram/payment/privacy suites. Integration fixtures migrate and truncate tables: use a newly created, isolated local `TEST_DATABASE_URL` ending in `_test`, never an existing evidence or production database. Verify persistence, namespace/account mismatch, distinct PN/LID, two-sided links, expiry/replay/ownership conflicts, concurrent calls/replacement, pending/uncertain sends, migration rollback and public-data minimization. These checks do not prove observed account identifiers, pairing, real links, delivery or Reply behavior; those remain required after M0 pairing.

Sources: [maintainer repository](https://github.com/WhiskeySockets/Baileys) and [maintainer quickstart](https://github.com/WhiskeySockets/docs/blob/main/quickstart.mdx), read on 2026-10-21. Baileys is unofficial, may break with protocol changes and does not guarantee platform permission or account availability. M0 remains open until the operator pairs the chosen account and actual behavior is verified. No production release or financial operation is implied.
