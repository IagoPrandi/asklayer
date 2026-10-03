# Escrow security review — Milestone 3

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
| Generated account decoder does not validate owner/discriminator | High client risk | Demo wrapper validates exact owner, discriminator, allocation length and escrow PDA before using decoded chain data. Generated codecs are not edited. M4 must perform its full quote, vault and beneficiary verification separately. |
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

Owner: project maintainer. Review before M4 integration and again before any change of cluster or asset.

- A single platform authority decides valid responders and can refund any open round. This is the explicitly accepted PRD trust model; no answer-quality validation exists on-chain.
- Upgrade authority can replace the code. Devnet deployment remains upgradeable; mainnet, real assets and external audit are outside scope.
- A single RPC supplies genesis, account state and finality. A dishonest provider is not mitigated by client-side validation alone.
- Public mint authority can mint test tokens; this does not permit withdrawal from program-controlled vaults. No freeze authority is accepted.
- Buyer pays permanent escrow receipt rent; only vault rent is recovered. Authority pays for recipient ATAs. Rent is queried from RPC, not hardcoded in the scripts.
- A script can stop after submission but before finalized evidence is saved. Deployment resumes by inspecting buffer bytes or explicitly reports an existing program. The demo has explicit resume support only for a recorded first deposit before settlement and before a second-round plan, after on-chain identity and deadline verification. Other interrupted states require manual chain reconciliation; no automatic recovery or completion is inferred. M4's durable worker reconciliation is separate work.
- LiteSVM 0.17.0 uses a newer runtime than the pinned Solana CLI. The live devnet RPC reported Solana core 4.3.0, matching the simulator's runtime line; finalized deployment and real instruction execution provide compatibility evidence for that runtime. Revalidate if the network runtime changes.
