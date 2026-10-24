# Financial foundation — E0 M1

Contract version: `financial.v1`. Baseline inspected on 2026-10-24, on the working tree based on `c7bbe70` (see WORKLOG for the actual source/checks). This is an additive, offline foundation; it does not replace the running payment system. [E0](../PRDs/AskHuman-PRDs-Pagamentos-Invisiveis-v2/01-PRD-E0-Fundacao-e-Contratos.md) owns this delivery.

Scope routing (2026-10-24, D-E0-2/D-E3-1): E0 retains neutral financial contracts and documentary fiat/custody assessment. [E3](../PRDs/AskHuman-PRDs-Pagamentos-Invisiveis-v2/04-PRD-E3-Fiat-On-Off-Ramp.md) owns BlindPay account/API/terms configuration and provider-specific sandbox homologation. Missing BlindPay setup or tos_id does not block E0; fiat stays unavailable until E3's implementation, verification and acceptance gates pass. E0's wallet/sponsor and generic reconciliation/security requirements are preserved.

## Measured baseline and compatibility inventory

| Surface / source | Implemented behavior | Limits / deferred work |
| --- | --- | --- |
| [Payment configuration](../../src/payments/config.ts), [network checks](../../src/solana/network.ts) | Disabled by default; enabled payments accept devnet/localnet only. RPC genesis checked against cluster; known public genesis hashes forbidden on localnet. Amounts are integer token units. | No mainnet configuration, provider account, fiat currency or production mint registry. `loadPaymentConfig` alone is not the RPC verification step. |
| [Payment gateway](../../src/payments/gateway.ts), [Solana adapter](../../src/payments/solana-gateway.ts) | `deriveEscrow`, `read`, `settle`, `refund`, deposit verification and recovery. Buyer signs deposit; backend holds authority. Program, mint, recipients, amount, deadline and finality checked. | Authority can settle/refund an open escrow; this is not a user-scoped delegated signer. No gas sponsor or reusable vault. |
| [Payment service](../../src/payments/service.ts), migrations 004–010 | Eight round states: `awaiting_deposit`, `funded`, `settling`, `settled`, `unfunded_expired`, `refunding`, `refunded`, `settle_failed`. Answers are `held` until verified finalized settlement, then `released`. Budget rounds: `reserved`, `spent`, `released`, `needs_review`. | Logical budget is not a funded vault. `settle_failed` is unresolved finance, not evidence of refund. Existing `payouts` rows mean expert on-chain allocations, not bank payouts. |
| [Call service](../../src/services/call-service.ts), [preferences](../../src/preferences/domain.ts) | Resolves billing at quote time and again per follow-up. Free mode requires neither buyer wallet nor financial session. Paid mode requires approved privacy inspection, expert wallet, buyer/session/general budget and stable request ID. | Future E4 authenticated operation approval has not been added. A free follow-up does not authorize later paid work. |
| [HTTP routes](../../src/http/routes.ts) | `/consultation-context`, `/calls`, `/calls/:id`, `/calls/:id/messages`, `/calls/:id/stop-responses`; financial `/sessions`, `/sessions/:id`, `/sessions/:id/end`, `/calls/:id/payment-intent`, `/calls/:id/payment`. | No new `/payin`, `/payout`, wallet or approval routes in E0. Do not mistake these domain contracts for public APIs. |
| [MCP](../../src/mcp/server.ts), [payment summary](../../src/payments/schema.ts), [buyer signer](../../src/solana/buyer.ts) | Existing consultation/session/investigation/feedback tools preserved. stdio buyer uses a separately configured key file; backend authority cannot sign deposits. | Existing paid summaries expose buyer/expert wallet, escrow and transaction references. This is a known difference from the macro's future no-wallet MCP projection; E0 does not silently break existing schemas. No fiat/KYC/provider identifiers exist in this MCP contract. |
| [Identity windows](../../src/identity-windows/service.ts), [routes](../../src/identity-windows/routes.ts), preferences/public-expert | Separate payment request, exact immutable terms, expiry, finalized receipt, effective disclosure on every read. `/identity-windows/checkout/:requestId`, its `/status`, `/identity-windows/pay/:requestId` GET/POST and checkout JS. | Identity purchase is separate from consultation; login/consultation approval never authorizes it. Private registration is not public identity. |
| [Telegram registration](../../src/telegram/registration.ts), preferences | Free registration and settings, wallet/charging commands; exact Reply attribution. | Chat Reply and channel identity are not authorization to move funds. |
| [WhatsApp consultations](../../src/whatsapp/consultations.ts), migrations 020–025, [operations](../whatsapp-operations.md) | Durable identity/transport, invitation consumption, free/paid domain integration and separate paid capability gate. | Real M4/M6 transport cycles/pilot still pending. No synthetic wallet or bank consent from a phone number. |
| [Mini App M1 contract](../mini-app-m1/README.md) | Approved design/prototype and registration/distribution specification only. `Earned` is settled earnings. | Authenticated Mini App runtime M2–M5 remains unimplemented. Public digital identity checkout is not authorized by the old devnet checkout. |

There are 25 existing up/down migration pairs (001–025); no migration or schema alteration is introduced by M1/M2. `financial_wallets`, `fiat_transfers`, append-only events and durable claims remain proposed in macro §5 and E0 M3. No SDK dependency was installed.

## Explicit precedence

| Rule | Existing authority / E0 decision | Verification / pending work |
| --- | --- | --- |
| Free API needs no wallet | `resolveBilling(false, ...)` returns free before checking wallet; disabled config creates no payment/identity subsystem. Free privacy/attribution gates remain. | Contract regression and existing call/MCP integration suites. |
| Paid dispatch and answer release | Existing privacy approval precedes quote/commit; finalized deposit precedes paid dispatch; finalized settlement precedes paid answer release. | Existing payment suites; E0 adds no shortcut. |
| Identity and finance separation | Financial commands use internal UUID references only; reject extra name/contact/account/document fields. Public projection is an explicit allowlist. | Negative input/output tests. Existing optional public expert name/contact stays governed by its own disclosure policy. |
| MCP, Telegram, WhatsApp | Existing tools/routes/Reply contracts remain authoritative. New provider references stay private. | No runtime imports of the E0 module. Current MCP wallet exposure is recorded above for later explicit migration. |
| Mini App and wallet creation | Free registration stays independent. Macro D2 first-login trigger conflicts with E1 first-financial-access scope. | Unresolved product decision before E1; E0 does not create wallets or choose a trigger. Mini App Stars/distribution boundary remains in its approved M1. |
| Pilot / signing / vault | E3 requirement differs across E7 path/table; E2 sponsored signing precedes E4; E6 refund accounting needs clarification. | Existing package audit remains open. No E0 contract test authorizes a real signer or changes those requirements. |

## Versioned TS contracts

Source of truth: [schema.ts](../../src/financial/contracts/schema.ts), [provider interfaces](../../src/financial/contracts/providers.ts), [offline boundary](../../src/financial/contracts/offline-boundary.ts). Five SDK-independent interfaces: `WalletProvider`, `FiatRailProvider`, `FeeSponsor`, `PaymentAuthorizer`, `ChainEscrow`. This TS contract version is frozen for review; changing meaning or required fields requires a new version. Public OpenAPI routes belong to the later implementing stage.

Every command includes `version`, UUID `request_id`, UUID `wallet_owner_id`, `network`, `genesis_hash`, ISO UTC `expires_at`, SHA-256 `quote_digest`. SHA-256 covers the canonical recursively key-sorted JSON of **every other field**, including operation, request, owner, network and expiry. It binds terms; it is not a signature or evidence of consent. Adapters must resolve owner/authentication/approval and verify the exact transaction bytes before signing. Six-decimal token amounts and BRL minor units are canonical decimal strings, positive where required, bounded to signed bigint; token plus fee must also fit. Never convert via JavaScript floating point. Sandbox mint is explicitly configured and is not assumed to be USDC.

| Operation / interface | Additional valid payload fields | Invalid example / reason |
| --- | --- | --- |
| `wallet.create` / WalletProvider.create | `account_ref: UUID`, `control_model: "user_owned"` | `control_model: "server_owned"` rejected; ownership is proposed, not proven by this string |
| `wallet.sign` / WalletProvider.sign | Quoted round below + `wallet_ref`, `authorization_ref`, `transaction_digest` | Missing authorization reference; arbitrary raw signing has no contract |
| `payin` / FiatRailProvider.payin | `fiat: {currency:"BRL",minor:"3000"}`, `token: {mint,decimals:6,amount:"5000000"}`, `owner_wallet`, `account_ref`, `provider_quote_ref` | `currency:"USD"`, numeric/decimal amount, bank account inline rejected |
| `payout` / FiatRailProvider.payout | Same fiat/token + `owner_wallet`, `beneficiary_ref`, `refund_wallet`, `provider_quote_ref`, `authorization_ref` | Missing beneficiary/authorization rejected; provider must check beneficiary ownership |
| `authorize` / PaymentAuthorizer.authorize | Quoted round + `approval_ref`, `transaction_digest` | Login token or chat Reply instead of verified approval rejected by adapter; reference existence alone is insufficient |
| `sponsor` / FeeSponsor.sponsor | Quoted round + `transaction_digest`, `authorization_ref`, `max_fee_lamports:"5000"`, `max_rent_lamports:"2039280"` | Negative fee/rent or omitted authorization rejected |
| `escrow` / ChainEscrow.escrow | Quoted round + `authorization_ref`, `escrow_ref` | Missing call/round/authorization or wrong program rejected |
| `settle` / ChainEscrow.settle | Quoted round + `escrow_ref`, `answer_ref` | Missing answer reference rejected; adapter must verify eligible answer and finalized distribution |
| `refund` / ChainEscrow.refund | Quoted round + `escrow_ref`, `refund_wallet`, `refund_amount:"5500000"` | Destination different from buyer or amount exceeding fund+fee rejected. Vault refunds need a future version/verified ownership model. |
| `reconcile` / FiatRailProvider or ChainEscrow | `target_request_id`, `target_operation`, `provider_ref` | Unsupported target kind/unknown fields rejected. Adapter reads prior operation; must not initiate a new payment. |

Quoted round fields: UUID `call_id`, positive integer `round`, `buyer_wallet`, `expert_wallet`, `fee_wallet`, `token`, `fee_amount`, `program`, ISO UTC `deadline` later than quote expiry, `privacy_inspection_id`, `policy_version:"per-operation.v1"`. References are internal UUID locators mapping to opaque third-party IDs in private adapter storage. Name, email, phone, document, bank account, channel ID and unstructured metadata are excluded.

Executable valid/invalid payloads for **all ten operations** are in [financial-contracts.test.ts](../../test/financial-contracts.test.ts). For example, to construct a valid payin in TypeScript:

```ts
const terms = {
  version: 'financial.v1', operation: 'payin',
  request_id: '12345678-1234-4234-8234-123456789012',
  wallet_owner_id: '12345678-1234-4234-8234-123456789012',
  network: 'devnet', genesis_hash: DEVNET_GENESIS_HASH,
  expires_at: '2026-10-24T12:05:00Z',
  fiat: {currency: 'BRL', minor: '3000'},
  token: {mint: sandboxMint, decimals: 6, amount: '5000000'},
  owner_wallet: sandboxWallet, account_ref: accountRef,
  provider_quote_ref: providerQuoteRef,
} as const;
const payload = {...terms, quote_digest: quoteDigest(terms)};
// Invalid: {...payload, fiat: {...payload.fiat, currency: 'USD'}}
// Invalid: {...payload, email: 'private@example.com'}
```

The example is historical/fixed-clock data, not an unexpired live quote. A `FinancialReceipt` includes version, matching request/operation, status `pending | unknown | confirmed | failed`, internal `provider_ref` and verified `evidence_ref` for confirmed results. `confirmed` is operation-local: authorize confirms approval, payin confirms token credit, payout confirms bank outcome, escrow/settle/refund require finalized chain evidence. A receipt reference is a locator, never proof by itself. The adapter must verify the source; offline tests only validate the shape. The future MCP projection exposes only version/request/operation/status, with no wallet/provider/KYC fields; it is **not wired into existing MCP outputs**.

## Idempotency, timeouts and environment boundary

The harness constructor accepts only devnet plus its exact genesis hash, configured mint/program. Requests with another network/genesis/asset/program fail before dispatch. It performs no RPC or provider calls; existing runtime RPC checks remain the startup protection. API endpoints and credentials must be bound to the same tested environment by each future adapter; E0 does not assert this protection for unimplemented SDK adapters or enable mainnet.

One harness instance represents one provider/environment. Same owner/request and identical payload coalesce concurrently and replay the first result, even after expiry. Changed terms/operation under a claimed key return `IDEMPOTENCY_CONFLICT`. Unclaimed expired quotes fail. Handler errors are typed/sanitized. Timeout aborts the signal, keeps the claimed uncertain result and cannot blindly dispatch again; abort is not proof the remote operation stopped. New observation requires a distinct read-only reconciliation request. Unknown never becomes confirmed automatically.

This in-memory harness deliberately has no production crash/restart guarantee; it must not wrap a real mutating provider. E0 M3 owns durable claims/events/state transitions, out-of-order webhooks and migration/rollback tests. E1–E4 own authenticated routes, signing policy, allowlists, provider adapters, environment-specific credentials/endpoints and end-to-end proof. No operational fallback switches provider, environment or currency. Alternative candidates require an explicit decision and their own validation.

Run the offline checks with `npx vitest run test/financial-contracts.test.ts`. [Provider evidence and remaining sandbox gates](provider-capabilities.md); [custody and economic rights](trust-matrix.md). The user explicitly accepted M1 on 2026-10-24; that acceptance covers this offline foundation and local compatibility evidence, not external homologation or production.
