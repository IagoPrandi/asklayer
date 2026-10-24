# Trust, ownership and responsibility — E0 M2

Reviewed 2026-10-24. Proposed responsibilities, not legal conclusions or signed terms. [Architecture/baseline](architecture.md), [provider evidence](provider-capabilities.md), [E0 PRD](../PRDs/AskHuman-PRDs-Pagamentos-Invisiveis-v2/01-PRD-E0-Fundacao-e-Contratos.md).

Documentary delivery M2.4 accepted by the user on 2026-10-24. That acceptance confirms the recorded proposals and unresolved conditions; it does not establish legal compliance, bind a partner or approve real-money operation.

## Money events and powers

| Event | Economic owner / beneficiary | Key or instruction controller | Contractual custodian / unresolved dependency | Refund right / source of truth |
| --- | --- | --- | --- | --- |
| Free registration/question/answer | No financial asset | No wallet/sponsor/financial signer needed | None introduced by AskHuman; ordinary account/privacy responsibilities continue | No financial receipt or refund; domain/Reply evidence |
| Pix payin pending | Buyer retains contractual claim until conversion/credit under partner terms | Bank account holder authorizes transfer; provider/banking partner executes conversion | Provider's corridor-specific legal entity and bank contracts must identify possession, segregation, insolvency and refund obligations | Payin failure/late payment return follows contracted rail; cannot infer USDC from bank notification |
| Token credit to buyer wallet | Buyer | Proposed Privy user owner; server is not owner/quorum member with unrestricted export | Wallet infrastructure control and provider obligations need tested configuration and signed terms | Available on-chain after verified finality; return to bank is a separate payout |
| Per-operation approval | No change in asset ownership | Authenticated owner approves exact terms; authorizer checks bound transaction/policy | AskHuman records consent, not custody proof | Denial/expiry moves no funds; approval is not a deposit |
| Sponsored transaction | User owns tokens; sponsor spends its own SOL | User signs token authority; sponsor co-signs fee/rent only after transaction inspection | Sponsor is responsible for its fee wallet and security/operational costs | Fee/rent costs and recipient of rent return must be explicit; failed tx can still incur network fees |
| Escrow deposit | Buyer funds committed to round-specific rules | Buyer authorizes deposit; existing program authority can choose settle/refund; program controls PDA | No unrestricted treasury deposit proposed. Existing authority/upgrade powers remain a trust dependency, not a legal non-custody finding | Existing escrow rules/deadline and source buyer wallet; chain is source of truth |
| Held answer | No settlement to expert yet | Domain validates answer eligibility; authority schedules settlement | AskHuman must retain answer and evidence while outcome is unresolved | No payout/earned assertion from mere receipt of a reply |
| Finalized settlement | Expert owns fund; AskHuman owns fee only on settlement | Escrow program and authority under checked beneficiaries | Authority/upgrade governance and independent audit required before mainnet | Finalized chain distribution; future Earned includes this once |
| Escrow refund | Buyer recovers fund per contract | Existing authority/program, immutable original buyer destination | Dispute rules and financial recovery procedure require later review | Refund returns on-chain; never label it bank-paid or implicitly initiate Pix |
| Payout authorized / processing | Expert owns claim to token/bank outcome under partner terms | Expert authorizes exact token delegation/amount; provider executes bank leg | Partner holds/controls collected funds in conversion; exact custodian/legal entity unresolved | On-chain collection is not bank payment. Provider-confirmed bank failure/refund and chain receipt must reconcile |
| Identity window purchase | Purchaser pays separate entitlement; no consultation funds reused | Separate checkout signer and immutable terms | Existing devnet flow; future public distribution/payment-provider decision remains separate | Entitlement only after finalized verified payment; do not share private registration through finance |
| Recovery / export / delegation | Owner remains titular, subject to chosen control model | User recovery/MFA and owner-only export proposed; restricted revocable additional signer only after E5 proof | Recovery availability, owner loss, provider shutdown and export policy require sandbox plus contract | Recovery must not silently replace owner or permit unilateral server export |

**Existing vs proposed:** current stdio deposit signer is a process key file. Existing backend holds settlement/refund authority and may pay its own transaction costs. It does not yet implement a user-owned Privy wallet, isolated gas sponsor, fiat partner or mainnet governance. Contract UUIDs and a `user_owned` field do not prove ownership.

## Accounting meanings and cost allocation

- `Earned`: lifetime finalized gross expert settlements (before a separately disclosed payout cost); never add an incoming bank transfer or count the same settlement again on withdrawal. Refunds and corrections require explicit linked accounting entries in E0 M3.
- Available: verified current spendable on-chain balance after commitments, not lifetime earnings, provider pending amounts or a cached sum of events. A displayed amount needs asset/network/as-of time.
- In transit: token debit/collection and unresolved bank credit tracked separately; never add it to available or claim `paid_to_bank` from a Solana signature.
- Proposed sponsor: AskHuman-funded, capped SOL fee wallet; fee and rent are separate consumption records. Owner wallet need not hold SOL. This proposal has no approved operating budget and no enabled runtime.
- Proposed fiat costs: display quoted spread, commission, bank/partner fees, token amount debited and fiat net credited before owner confirmation. No undisclosed deduction or automatic re-quote/re-authorization. Who absorbs each corridor's fees/refunds remains commercial approval work.

## Proposed operational/legal responsibility by customer and country

| Scope | Proposed responsible party | Required evidence / unresolved commercial and legal work |
| --- | --- | --- |
| Brazil individual buyer/expert, BRL/Pix | Partner performs KYC/rail checks and banking execution; AskHuman binds stable principal, consent, exact operation, source/destination and reconciled evidence | Contracting legal entity, supported activity/customer class, CPF/bank-name matching, self-custody declaration, limits, sanctions, taxation, dispute/refund/support, data roles and retention. Counsel must review actual flow; provider marketing is not an AskHuman compliance finding. |
| Brazil company | Partner KYB; company/representative proves authority; AskHuman enforces authorized account action | Beneficial owners, representative powers, corporate bank ownership, third-party/nested-payment restrictions, invoicing/fees and production eligibility. No assumption that individual onboarding covers companies. |
| US individual/company or USD rail | Separate partner/country onboarding, sponsor and legal review | No US/ACH pilot chosen; country/customer/product permissions, licensed partner, limits and obligations must be confirmed. BRL contract v1 does not support USD. |
| Other countries/customer types | Product/counsel plus partner validate before enabling corridor | Unsupported by the initial BRL-only contract. No worldwide rollout inferred from a vendor's general coverage table. |
| All wallets/sponsors/operators | Engineering owns exact transaction verification, secrets, signer separation, monitoring/reconciliation; product owner accepts limits; independent security review before mainnet | Named operating owner, service level, emergency revoke, shutdown/exit, cost budget and contractual escalation remain unassigned. No compliance or production approval in E0 M1/M2. |

No documents, bank accounts, KYC payloads or real customer information were submitted during this work. The external source review is a technical evidence inventory. Responsibilities remain **dependent on contract** and qualified legal review where indicated.
