# Escrow and payment application security review — devnet MVP

Reviewed on 2026-10-03 (America/Sao_Paulo). This is an internal code review for a devnet MVP, not an independent audit or approval for real funds.

Sources reviewed: the local Solana Foundation `references/security.md`, Trail of Bits `solana-vulnerability-scanner/SKILL.md`, and its `resources/VULNERABILITY_PATTERNS.md`. The scanner is an instruction-based six-pattern review; it does not bundle an executable scanner. Solana Lints, Soteria, and cargo-audit are not installed in this environment. Rust Clippy and the npm dependency audit are separate checks.

## Six-pattern scanner findings

| Pattern | Review and decision |
| --- | --- |
| Arbitrary CPI | All transfers use `transfer_checked` and closure uses the legacy SPL Token program through `Program<Token>`. System initialization uses `Program<System>`. No caller-controlled CPI target. Tests replace both programs with invalid addresses. |
| Improper PDA validation | Config uses `config`; escrow uses `escrow`, 16-byte call ID and little-endian u32 round; vault uses `vault`, escrow address. Initialization derives canonical bumps through Anchor; subsequent operations validate stored bumps. No user-supplied bump. |
| Missing ownership check | Config/Escrow and fixed token accounts use typed Anchor accounts. Remaining expert accounts are deserialized as `Account<TokenAccount>` after canonical ATA and writable checks, with owner/mint checks. Counterfeit owners, discriminators and mints are exercised in LiteSVM. |
| Missing signer check | Deployer, buyer, settlement authority and refund signer are `Signer`. Settlement binds Config.authority. Buyer refunds require the stored buyer and a clock strictly after deadline plus grace; outsiders fail even after expiry. |
| Sysvar spoofing | Time comes from `Clock::get()`, not a caller-provided sysvar account. No unchecked sysvar loader. |
| Instruction introspection | No introspection or instruction-index authentication. No correlated instruction can be replayed to authorize a withdrawal. |

No unresolved finding in those six categories was identified. Successful malicious-input rejection tests are evidence of the tested cases, not a proof of absence of vulnerabilities.

## Findings addressed during implementation

| Finding | Severity | Decision and evidence |
| --- | --- | --- |
| First-caller configuration takeover | High | `initialize_config` validates the executable program's actual ProgramData address and requires its upgrade authority to sign. Initialization is one-time through `init`. Impostor and duplicate initialization tests pass. |
| Remainder manipulation through settlement list order | Medium | Filter selected experts in original registration order before division; require dynamic ATAs in that same order. Reversed selection lists and a noncontiguous subset are tested. |
| Mint freeze authority could stop independent refunds | Medium | Configuration rejects a mint with a freeze authority, and requires six decimals. Legacy Token only; Token-2022 is excluded by account types and program ID despite the Anchor macro's dependency feature requirement. |
| SBF stack limit | High correctness risk | Box larger fixed accounts. Final SBF build passes without stack overflow diagnostics; LiteSVM executes that binary rather than native handlers. |
| Generated account decoder does not validate owner/discriminator | High client risk | Demo wrapper validates exact owner, discriminator, allocation length and escrow PDA before using decoded chain data. Generated codecs are not edited. The M4 gateway now performs full quote, vault and beneficiary verification separately, as reviewed below. |
| Duplicate mutable account aliases | Reviewed | Selected expert addresses are unique and remaining slots must match distinct ATAs. An expert may also be the fee recipient or buyer: legacy Token CPIs safely credit the same ATA; this does not create a second mutable program-state snapshot. No manually serialized token balances. |
| Closed-vault revival / repeated payout | Reviewed | Escrow remains owned by the program with a terminal status. Vault closure uses SPL Token's closure, returning rent to the recorded buyer. Subsequent settle/refund and repeated open of the same round fail. |
| Arithmetic and conservation | Reviewed | Checked fund+fee, timestamps, surplus and split arithmetic; fund covers at least one base unit per expert. Five shared fixtures execute on SBF, including a large integer. Expert payouts sum exactly to fund, fee only in settle, unsolicited surplus returns to buyer. |

## Deployment and demo boundaries

- Scripts reuse the M1 cluster/genesis guard and refuse mainnet/testnet. New key files stay outside the repository; build-generated keys stay in the ignored Linux cache, never act as the deployment signer, and are not copied into source control.
- Deployment preview simulates buffer creation without signing. Execution requires `--execute` and interactive devnet/localnet consent; subsequent transactions are simulated before submission and reconciled at finalized commitment. It verifies uploaded bytes and finalized ProgramData bytes against the local SHA-256 build.
- Loader v3 returns buffer rent to the payer before paying ProgramData rent; peak funding uses the larger rent, plus program account rent and a conservative fee budget. Preview reports each component and available funds.
- Upload retries inspect the exact existing buffer's authority, length and bytes, and do not repeat matching chunks. An existing executable program causes an explicit refusal: upgrades are outside this script's first-deploy scope.
- The demo saves public round plans before sending deposits. Its late-settlement and premature-refund checks require the corresponding generated custom error, so infrastructure failures cannot count as successful rejection evidence.
- RPC error serialization preserves bigint instruction indexes and custom error codes from Kit. A live premature-refund simulation exposed the original JSON serialization error; its regression test covers exact custom codes and integers beyond JavaScript's safe range.

## Residual risks and ownership

### M8 application and benchmark review (2026-10-03)

Assets reviewed: escrow/test-token balances, buyer and authority keys, held answers, specialist availability, recovery journals and benchmark evidence. Trust boundaries remain MCP stdio → loopback API → database/RPC, secret-authenticated Telegram webhook → answer routing, and program → fixed legacy SPL Token program. Reviewed M6 wallet registration/notice delivery and M7 paid follow-ups as part of the current application. No on-chain policy or deployed bytecode changed.

| Threat or failure | Current mitigation and remaining limit |
| --- | --- |
| Buyer cannot afford tokens, account rent or fees | Read and validate the canonical buyer token account and its balance before signing. Query actual escrow/vault rent and SOL balance; recheck against the simulated fee. Funding checks race with other wallet use; simulation and on-chain accounting remain authoritative. |
| Authority can pay a fee but cannot create recipient accounts | Query existence of distinct recipient ATAs, budget their rent plus the network fee, simulate and recheck before storing/submitting a new signed transaction. A known failure surfaces an allowlisted `payment.error`; answer release remains blocked. |
| RPC exception exposes credentials | Transport failures become `RPC_UNAVAILABLE` without a nested cause. Gateway/buyer preserve that public code and public recovery IDs; startup, HTTP and MCP use English guidance. Never serialize unknown database error text or a raw provider exception. One dishonest RPC remains trusted for chain state/finality. |
| Expert wallet changed or an older Reply settles the new round | Registration authenticates the Telegram sender and applies only to future quotes. Each quote snapshots its wallet; question/round identity is checked under locks. Stale, late and duplicate Replies cannot settle a different round. Compromise of the Telegram account can affect future quotes. |
| Paid content leaks or a notice implies payment too early | Held answers remain filtered from structured/text MCP results. Payout persistence, release and terminal-round state commit together after finalized receipt checks. Receipt notices queue transactionally; ambiguous Telegram delivery still requires manual recovery. |
| Disabled payments accidentally bypass paid escrow | Existing paid answers remain hidden and paid follow-ups are blocked. Free calls retain the original Telegram/MCP contract. Turning payments off does not finish outstanding escrow operations; reconcile them first. |
| Interrupted benchmark starts a duplicate financial run | Save public progress and retain the isolated database's recovery journals. An exclusive external buyer marker blocks another benchmark in the same output directory until reconciliation. The marker does not lock other applications or a different directory. Stop other wallet users; inspect chain state after crashes. No automatic replacement deposit or fabricated success. |
| Benchmark overstates evidence or hides costs | Use production buyer/gateway and real devnet transactions. Label synthetic Telegram/expert responses. Record real webhook receipt time and post-commit finalized observation; distinguish fees, temporary vault rent, permanent receipt rent and recipient account creation. Count failed/unattempted cycles and refuse to qualify fewer than ten completed cycles. Incomplete-cycle costs require manual reconciliation. |
| Public evidence includes private material | Output permits public IDs/timestamps/costs and stable error codes, excluding answer text, RPC/database credentials, key bytes and signed wire bytes. Keypairs and reports resolve outside the repository. The retained database contains private journals and must not be published. |

Tool review: npm dependency audit, TypeScript/ESLint and Rust Clippy are available. Gitleaks, Semgrep, cargo-audit, Solana Lints and Soteria were not found in this environment; the worklog records the actual checks and limited current-worktree secret scan. These checks are not an external audit, full-history secret scan or proof of security. No dependency or Rust program update is part of M8.

Residual risks remain accepted only for devnet: unauthenticated API/slot reservation, compromised buyer host, single RPC and settlement authority, upgrade authority, test-mint authority, no answer-quality validation, cumulative spending beyond the per-call cap, retention of receipt rent, and refund despite an accepted answer if settlement cannot finish in grace. API buyer-address continuity does not authenticate its caller. The benchmark verifies the financial pipeline; its synthetic specialist does not establish human demand, useful answer quality or live Telegram reliability. Owner: project maintainer. Review before any new cluster/asset, public API exposure, or real funds.

### M4 backend review (2026-10-03)

`src/payments/solana-gateway.ts` now supplies the quote/vault checks previously reserved for M4. Startup verifies the permitted genesis, loader-v3 executable program, Config authority/mint/fee recipient, and six-decimal legacy SPL mint without freeze authority. Key paths must resolve outside the repository. Each round read uses a coherent escrow/vault RPC snapshot and verifies the program owner, discriminator, exact allocation, derived PDA, buyer, call ID, round, mint, snapshotted beneficiary, quoted amounts/deadline, and vault token owner, mint, balance, initialization and lack of delegation/close authority. Unexpected terms never dispatch or settle; a validated buyer/round identity can still refund divergent terms. Finalized terminal receipts require a closed vault and consistent payout/fee/refund fields.

Receipt transaction verification checks the program discriminator and the escrow at its exact instruction account index, preventing unrelated transactions that append the escrow as an extra account from becoming payment evidence. Signed settlement/refund wire bytes and their validity windows persist before submission in an independent journal. Pending retries reuse the same signature; replacement requires finalized failure or finalized block-height expiry. A pending settlement is never retransmitted as a refund. A separate production journal pool avoids pool starvation while round locks are held. Payout insertion, answer release and round completion remain one database transaction; completion telemetry is emitted only after commit.

Durable Telegram intents prevent repeating an uncertain external send. A saved message receipt repairs a rolled-back mapping; a missing receipt leads to explicit `DISPATCH_UNCERTAIN` and refund. This does not provide an external exactly-once Telegram guarantee. Gateway and worker logs expose short error codes and public identifiers only; payment HTTP errors omit nested exceptions that could contain RPC credentials or answer content.

Verification includes raw-account trust-boundary tests and actual local-validator deposits, settlement/refund, expired-blockhash recovery, unavailable RPC, draining and replenishing the configured authority's local SOL, and held-answer release inside grace. Local genesis fixtures and identities contain no devnet private key material. No Rust program, deployed bytecode or on-chain policy changed in M4.

Residual backend risks: one trusted RPC remains the source of chain state and finality; receipt recovery requires available transaction history (the bounded scan returns an explicit error if evidence is unavailable); unknown Telegram delivery can result in refund despite the expert seeing an orphan question; recovery journals must be retained while external operations are pending. The current buyer scripts use top-level escrow instructions. Review these constraints before M5 and before any real asset deployment; owner is the project maintainer.

### M5 buyer review (2026-10-03)

MCP stdio loads only the existing buyer key from an absolute path whose lexical and real targets are outside the repository. Reusing the configured authority as buyer is rejected. Production buyer configuration accepts only devnet and pins the RPC's canonical genesis, generated program ID, executable program, Config mint/fee recipient, legacy SPL mint and six decimals without freeze authority. The per-call limit is a required positive bounded integer covering fund plus fee; SOL fees and rent remain additional costs.

The buyer treats backend quotes as untrusted: validates amounts, its own address, beneficiary encoding, positive database-bounded round, status, deposit expiry, integral on-chain deadline and derived escrow PDA before constructing a single generated `open_call` locally. No arbitrary backend transaction bytes or extra instructions are signed. Genesis and Config are reread before each deposit. Simulation failure sends nothing. Successful RPC submission is followed by signature-status confirmation, then backend deposit verification; only the backend's finalized settlement releases the answer. A failed or uncertain submission/confirmation returns public call/escrow/signature recovery identifiers, never nested exceptions or key material, and never creates an automatic replacement deposit. Concurrent asks in the same stdio process are rejected; the backend retains its buyer-round reservation constraint.

`solana:refund` is independent of backend, database, Telegram and authority. An unsigned preview validates receipt owner/size/discriminator/PDA, recorded buyer, mint, open status and strictly elapsed deadline plus grace, and simulates. Execution requires a displayed devnet plan and interactive confirmation. Buyer is the sole signer and fee payer; finalized verification checks refunded status, zero fee/payouts, amount at least fund plus fee, elapsed grace and closed vault. The program remains the authority for all actual account constraints and transfers.

Acceptance tests use ephemeral local-validator identities and a test-only loopback RPC proxy with a stub devnet genesis response to exercise the production devnet-only stdio path. Genuine wrong-genesis tests enforce the production guard separately. The proxy is never production-selectable; no real devnet keys or assets are used. Codex CLI's app-server directly discovers/calls the MCP tools without a model turn. No Rust, IDL or deployed bytecode changed in M5.

Residual buyer risks: a single dishonest RPC can lie about genesis/finality; a compromised host can read its buyer key; the per-call token cap does not cap SOL rent or network fees; after a process crash before returning public recovery IDs, use the backend worker's deposit discovery and on-chain buyer history to reconcile instead of assuming no deposit. An agent approving several sequential paid calls can cumulatively spend beyond one call's cap; reusable budgets remain outside this MVP. Owner: project maintainer; review before M6/demo and before real assets.

Owner: project maintainer. Review again before any change of cluster or asset.

- A single platform authority decides valid responders and can refund any open round. This is the explicitly accepted PRD trust model; no answer-quality validation exists on-chain.
- Upgrade authority can replace the code. Devnet deployment remains upgradeable; mainnet, real assets and external audit are outside scope.
- A single RPC supplies genesis, account state and finality. A dishonest provider is not mitigated by client-side validation alone.
- Public mint authority can mint test tokens; this does not permit withdrawal from program-controlled vaults. No freeze authority is accepted.
- Buyer pays permanent escrow receipt rent; only vault rent is recovered. Authority pays for recipient ATAs. Rent is queried from RPC, not hardcoded in the scripts.
- A script can stop after submission but before finalized evidence is saved. Deployment resumes by inspecting buffer bytes or explicitly reports an existing program. The demo has explicit resume support only for a recorded first deposit before settlement and before a second-round plan, after on-chain identity and deadline verification. Other interrupted states require manual chain reconciliation; no automatic recovery or completion is inferred. M4's durable worker reconciliation is separate work.
- LiteSVM 0.17.0 uses a newer runtime than the pinned Solana CLI. The live devnet RPC reported Solana core 4.3.0, matching the simulator's runtime line; finalized deployment and real instruction execution provide compatibility evidence for that runtime. Revalidate if the network runtime changes.
