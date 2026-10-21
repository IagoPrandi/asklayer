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

The full consultation adapter is still pending: fixed session/account namespaces, phone JID/LID handling, durable ingress, exact Reply mappings, reconciliation, domain-owned dispatcher, consent and contextual review. Cloud API's numeric-ID parser and 24-hour/template guards must not be reused as Baileys rules or bypassed with synthetic service-window records.

Sources: [maintainer repository](https://github.com/WhiskeySockets/Baileys) and [maintainer quickstart](https://github.com/WhiskeySockets/docs/blob/main/quickstart.mdx), read on 2026-10-21. Baileys is unofficial, may break with protocol changes and does not guarantee platform permission or account availability. M0 remains open until the operator pairs the chosen account and actual behavior is verified. No production release or financial operation is implied.
