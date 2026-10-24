# WhatsApp consultation and pilot operations

M4 and M6 now share the existing consultation, investigation and payment services through the Baileys runtime. This is local implementation and isolated-test evidence. A real pilot, native contextual-review setup and paid transactions remain separate acceptance stages in [the WhatsApp PRD](PRDs/PRD-MVP-Integracao-WhatsApp.md). No production configuration or financial authorization is implied by these procedures.

## Consultation contract

The owner creates an active investigation, then calls `invite_expert` with its version, an explicit expert, the same structured question payload (or legacy text) and `billing: free` or `paid`. HTTP equivalents remain under `/investigations/:id/invitations`. The generic invitation contains no question. `get_expert_invitation` reports acceptance and expiry; transport acceptance, delivery and read never imply ACCEPT. Only an authenticated Reply containing ACCEPT to that invitation reserves the request.

After acceptance, use the existing `ask_expert` with the same investigation, expert and question, plus a new stable round request ID. Call creation consumes the accepted invitation atomically. Retries of that round ID recover the original call. Changed content, billing, consent, investigation version, expiry or owner fails closed. The resulting call ID is returned by the invitation read after consumption. Cancel an unconsumed reservation with `cancel_expert_invitation`; use `stop_responses` for an existing call.

Questions and follow-ups go through the durable outbox, including contextual review of the final destination/content envelope at enqueue and send claim. Follow-ups retain the call's identity even after the specialist changes their future channel preference. The participant must use Reply to the exact question. Loose text gets guidance, foreign authors cannot answer, and an old-question supplement never closes a newer pending question. Inbox retries do not duplicate answers. Processed input text is cleared after the authorized domain answer is stored.

`get_answer` consumes only released answers. Investigation history and reports recover attributed released answers after restart; hidden identity and held paid answers retain their existing contracts. Feedback starts private. Explicit selected sharing uses the pinned recipient and the same inspected outbox. A provider delivery/read receipt is transport evidence; Reply RECEIVED on the exact feedback is a separate authenticated acknowledgement. An uncertain feedback send is reconciled without resending.

## Paid capability

Both the existing payment configuration and `WHATSAPP_PAID_ENABLED=true` are required. The latter defaults to false. Setting it alone supplies no buyer signer, wallet, budget or authorization. It applies to Baileys; Cloud API is not a fallback. A specialist can save a public Solana address using `WALLET <address>`. CHARGE ON requires enabled paid capability and CONFIRM by Reply to its exact review; CHARGE OFF keeps its separate review. Existing quotes retain their copied wallet and financial terms.

The paid invitation still creates no quote or escrow. The existing paid `ask_expert` path obtains the buyer's session authorization and deposit. Only verified deposit processing queues the paid question. Queueing while disconnected starts no response clock. The durable send claim records its external message ID and starts the response deadline before network I/O. Receipts, reconnects and restarts never reset that deadline or the original on-chain deadline. This is evidence of a send attempt, not proof of delivery or reading.

An accepted attempt can receive a new, separately identified reminder within the existing maximum attempts and deadline. A sending/uncertain/failed/cancelled attempt never causes a blind resend. If its response window expires, or a disconnected pending dispatch no longer fits within the original deadline, financial recovery follows the existing refund path. STOP cancels pending output without releasing deposited funds. Responses use trusted inbox receipt time; provider timestamps cannot extend the window. A paid answer stays held until finalized settlement. Financial notices blocked by consent or privacy are retained with a visible reason and cannot roll back settlement/refund recovery.

## Controlled-pilot gates

Before admitting participants, the operator and user must review actual evidence for M0–M4, resolve the outstanding linking/invitation scenarios, authorize the selected environment and consenting participants, and configure the native contextual reviewer. Synthetic approval fixtures are never pilot approval. Pairing alone does not establish readiness. Review the following operational evidence before starting:

| Area | Required operational evidence |
| --- | --- |
| Session storage | Account pin matches the selected database; one process owns file and database leases; credentials and Signal keys are outside the checkout with owner-only OS access. The current multi-file store remains a development store, not a production storage attestation. |
| Recovery and backup | A protected encrypted backup and a tested restore to an isolated environment, with the original runtime stopped and no concurrent copy active. Do not create unencrypted key copies in this repository or shared folders. Record only counts, dates and pass/fail evidence. |
| Support access | Named operator authorization, minimum OS/database privileges, private support access and fixed-code logs. Never copy QR, keys, personal chat, profile fields, addresses or raw error payloads into support evidence. |
| Retention and deletion | Record the participant notice, approved content-retention period, backup expiry and deletion/tombstone procedure. The limited pruning command below is not full account erasure. Domain history, consent evidence, uncertain sends and unsettled funds require explicit reconciliation and an approved retention decision. External WhatsApp/agent copies cannot be recalled. |
| Cost and risk review | Review the persistent worker, PostgreSQL storage/backups, protected session storage, infrastructure budget/owner, protocol/account risk and stop criteria with the user. No costs, caps or responsible person have been invented here. |

## Private operator CLI

`npm run whatsapp:operate -- status` requires explicit `WHATSAPP_OPERATIONS_DATABASE_URL` and `WHATSAPP_BAILEYS_AUTH_DIR`. There is no fallback to the main database. It validates the account binding and reports counts, paired-credential readiness and whether the recorded file-lock PID exists. It opens no socket and cannot verify connection health or prove that a recycled PID is the correct owner. Check the actual listener/command line and session diagnostics separately. It never migrates, sends, settles, refunds or deletes session files.

`npm run whatsapp:operate -- pause --apply` pauses new invitations, consumption and follow-ups. Existing committed dispatches and financial recovery continue; pause is not STOP or financial cancellation. `resume --apply` reopens admission only after the operator has reviewed the real prerequisites. These commands do not assert that a pilot is approved.

For shutdown, pause admission, cancel unconsumed invitations and end pending collection through the original owner APIs. Keep the session/payment workers running until recovery and receipts are reconciled. Inspect calls awaiting an answer or deposit, active invitations, pending/reconciliation input, pending/uncertain output, outstanding financial commitments and blocked notices. `safeToStop` is true only when admission is paused and all these counts are zero. Answered calls with no pending obligation can remain persisted for later resumption; they do not prevent safe shutdown. Graceful shutdown always drains the current bounded worker/send and closes the socket without logout; durable unsettled work must still be recorded if an emergency shutdown is unavoidable. Do not clear an uncertain operation merely to obtain a green status.

`npm run whatsapp:operate -- prune --before=<ISO-date> --apply` clears text/link-capability hashes only from processed, unreferenced ingress older than the explicit cutoff, which must be at least 24 hours old. It preserves answer/reference provenance, active drafts, pending or uncertain notices, domain history and finance. It is account-scoped and returns a count. Do not schedule it with an invented retention policy or treat it as full participant deletion.

## Verification

Use a dedicated loopback `TEST_DATABASE_URL` ending in `_test`; integration fixtures migrate and truncate that selected database. Never point them at real participant evidence, even when that database also ends in `_test`. Run typecheck, repository lint, the affected WhatsApp/consultation/payment/investigation tests and the complete build. [The M4–M6 integration suite](../test/whatsapp-consultations.integration.test.ts) exercises MCP → HTTP → domain → outbox → synthetic session Reply → inbox → released answer and follow-up, exact feedback acknowledgement, operational admission/shutdown, isolated paid finality/refund and original deadlines. No test fixture sends a real message or transaction. Preserve real acceptance evidence separately; do not tick milestone checkboxes from these results alone.
