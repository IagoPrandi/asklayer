import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import {
  findAssociatedTokenPda,
  getCreateAssociatedTokenIdempotentInstruction,
  fetchToken,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { LOADER_V3_PROGRAM_ADDRESS } from "@solana-program/loader-v3";
import {
  AccountRole,
  address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
  ASKHUMAN_ESCROW_ERROR__REFUND_UNAUTHORIZED,
  ASKHUMAN_ESCROW_ERROR__SETTLEMENT_EXPIRED,
  EscrowStatus,
  getInitializeConfigInstruction,
  getOpenCallInstruction,
  getRefundInstruction,
  getSettleInstruction,
} from "../../src/solana/generated/index.js";
import {
  assertSafeSolanaRpc,
  assertPathOutsideRepository,
  createSafeRpc,
  loadSolanaScriptConfig,
} from "./config.js";
import {
  hasExecuteFlag,
  loadKeypair,
  loadOrCreateKeypair,
  requireInteractiveConfirmation,
  reportSolanaScriptFailure,
  writePrivateJson,
} from "./io.js";
import {
  prepareAndSimulateTransaction,
  sendPreparedTransaction,
} from "./transactions.js";
import {
  chainTime,
  configAddress,
  readConfig,
  readEscrow,
  roundAddresses,
  SETTLE_GRACE_SECONDS,
} from "./escrow-client.js";

async function main(): Promise<void> {
  const execute = hasExecuteFlag();
  const config = loadSolanaScriptConfig();
  const rpc = createSafeRpc(config);
  await assertSafeSolanaRpc(rpc, config);
  const deployer = await loadKeypair(
    path.join(config.keypairDirectory, "deployer.json"),
  );
  const authority = await loadKeypair(
    path.join(config.keypairDirectory, "authority.json"),
  );
  const buyer = await loadKeypair(
    path.join(config.keypairDirectory, "buyer.json"),
  );
  const fee = await loadKeypair(
    path.join(config.keypairDirectory, "fee-recipient.json"),
  );
  const mint = (
    await loadKeypair(path.join(config.keypairDirectory, "test-mint.json"))
  ).address;
  const experts = await Promise.all(
    ["demo-expert.json", "demo-expert-2.json", "demo-expert-3.json"].map(
      async (file) =>
        (await loadOrCreateKeypair(config.keypairDirectory, file)).keypair
          .address,
    ),
  );
  const configPda = await configAddress();
  const ata = async (owner: typeof mint) =>
    (
      await findAssociatedTokenPda({
        owner,
        mint,
        tokenProgram: TOKEN_PROGRAM_ADDRESS,
      })
    )[0];
  const buyerToken = await ata(buyer.address);
  const feeToken = await ata(fee.address);
  const expertTokens = await Promise.all(experts.map(ata));
  const fund = 5_000_000n;
  const feeAmount = 500_000n;
  const resumePath = process.env.SOLANA_DEMO_RESUME_PATH;
  const resume = resumePath === undefined ? null : z.object({
    cluster: z.string(),
    program: z.string(),
    mint: z.string(),
    buyer: z.string(),
    experts: z.array(z.string()),
    feeRecipient: z.string(),
    receipts: z.array(z.object({ stage: z.string(), details: z.unknown() })),
  }).parse(JSON.parse(await readFile(
    assertPathOutsideRepository(resumePath, "SOLANA_DEMO_RESUME_PATH"),
    "utf8",
  )));
  if (resume !== null && (
    resume.cluster !== config.cluster ||
    resume.program !== ASKHUMAN_ESCROW_PROGRAM_ADDRESS ||
    resume.mint !== mint ||
    resume.buyer !== buyer.address ||
    resume.feeRecipient !== fee.address ||
    JSON.stringify(resume.experts) !== JSON.stringify(experts)
  )) throw new Error("Resume manifest differs from the approved demo.");
  let resumedFirst: { escrow: typeof mint; vault: typeof mint; deadline: bigint } | null = null;
  if (resume !== null) {
    if (
      !resume.receipts.some((r) => r.stage === "open_settlement_round") ||
      resume.receipts.some((r) => r.stage === "open_refund_round_plan" || r.stage === "settle_inside_grace")
    ) throw new Error("Resume supports only a funded first round before settlement and before a second deposit. Reconcile other states explicitly.");
    const plan = z.object({
      escrow: z.string(),
      vault: z.string(),
      callId: z.string().regex(/^[a-f0-9]{32}$/),
      deadline: z.string().regex(/^\d+$/),
    }).parse(resume.receipts.find((r) => r.stage === "open_settlement_round_plan")?.details);
    const addresses = await roundAddresses(Buffer.from(plan.callId, "hex"), 1);
    if (addresses.escrow !== plan.escrow || addresses.vault !== plan.vault)
      throw new Error("Resume round PDA mismatch.");
    const state = await readEscrow(rpc, address(plan.escrow));
    if (
      state.status !== EscrowStatus.Open || state.buyer !== buyer.address ||
      state.mint !== mint || state.fund !== fund || state.fee !== feeAmount ||
      state.deadline !== BigInt(plan.deadline) ||
      JSON.stringify(state.experts) !== JSON.stringify(experts)
    ) throw new Error("Resume escrow differs from the approved deposit.");
    if (await chainTime(rpc) > state.deadline + SETTLE_GRACE_SECONDS)
      throw new Error("Resume settlement window has expired; refund the existing round explicitly.");
    resumedFirst = { ...addresses, deadline: state.deadline };
  }
  console.log(
    JSON.stringify(
      {
        cluster: config.cluster,
        program: ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
        mint,
        buyer: buyer.address,
        settlementAuthority: authority.address,
        feeRecipient: fee.address,
        experts,
        eachDepositBaseUnits: (fund + feeAmount).toString(),
        totalDepositsBaseUnits: (2n * (fund + feeAmount)).toString(),
        existingFundedRound: resumedFirst?.escrow ?? null,
        remainingDepositsBaseUnits: ((resumedFirst === null ? 2n : 1n) * (fund + feeAmount)).toString(),
        payoutsBaseUnits: ["1666667", "1666667", "1666666"],
        scenarios: [
          "initialize configuration if absent",
          "buyer deposits; premature self-refund simulation rejects",
          "authority settles after deadline, within 300-second grace",
          "new buyer deposit; settle simulation rejects after grace; buyer refunds without authority",
        ],
        feePayers: {
          initialize: deployer.address,
          depositsAndSelfRefund: buyer.address,
          settlementAndRecipientAtas: authority.address,
        },
        wait: "The real on-chain clock advances normally; refund evidence takes at least five minutes.",
        mode: execute ? "execute after confirmation" : "preview only",
      },
      null,
      2,
    ),
  );
  if (execute) {
    await requireInteractiveConfirmation(config.cluster);
    const receipts: unknown[] = resume === null ? [] : [...resume.receipts];
    const evidence = resumePath === undefined ? path.join(
      config.keypairDirectory,
      `escrow-demo-${Date.now()}.json`,
    ) : assertPathOutsideRepository(resumePath, "SOLANA_DEMO_RESUME_PATH");
    async function record(stage: string, details: unknown) {
      receipts.push({ stage, details });
      await writePrivateJson(evidence, {
        cluster: config.cluster,
        program: ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
        mint,
        buyer: buyer.address,
        experts,
        feeRecipient: fee.address,
        receipts,
      });
    }
    async function send(
      stage: string,
      payer: KeyPairSigner,
      instructions: readonly Instruction[],
    ) {
      const receipt = await sendPreparedTransaction(
        rpc,
        await prepareAndSimulateTransaction(rpc, payer, instructions),
      );
      await record(stage, receipt);
      console.log(`${stage}: ${receipt.signature}`);
      return receipt;
    }
    const existing = (
      await rpc
        .getAccountInfo(configPda, {
          encoding: "base64",
          commitment: "finalized",
        })
        .send()
    ).value;
    if (existing === null) {
      const [programData] = await getProgramDerivedAddress({
        programAddress: LOADER_V3_PROGRAM_ADDRESS,
        seeds: [getAddressEncoder().encode(ASKHUMAN_ESCROW_PROGRAM_ADDRESS)],
      });
      await send("initialize_config", deployer, [
        getInitializeConfigInstruction({
          deployer,
          config: configPda,
          mint,
          programData,
          authority: authority.address,
          feeRecipient: fee.address,
        }),
      ]);
    }
    const onChainConfig = await readConfig(rpc, configPda);
    if (
      onChainConfig.authority !== authority.address ||
      onChainConfig.feeRecipient !== fee.address ||
      onChainConfig.mint !== mint
    )
      throw new Error("Existing configuration differs from the reviewed demo.");
    const buyerBefore = await fetchToken(rpc, buyerToken, {
      commitment: "finalized",
    });
    const initialBuyerAmount = buyerBefore.data.amount + (resumedFirst === null ? 0n : fund + feeAmount);
    if (initialBuyerAmount < 2n * (fund + feeAmount))
      throw new Error(
        "Buyer has insufficient test tokens for both demo rounds.",
      );
    await send(
      "create_recipient_atas",
      authority,
      await Promise.all(
        [fee.address, ...experts].map(async (owner) =>
          getCreateAssociatedTokenIdempotentInstruction({
            payer: authority,
            ata: await ata(owner),
            owner,
            mint,
            tokenProgram: TOKEN_PROGRAM_ADDRESS,
          }),
        ),
      ),
    );
    const balancesBefore = await Promise.all(
      [...expertTokens, feeToken].map(
        async (token) =>
          (await fetchToken(rpc, token, { commitment: "finalized" })).data
            .amount,
      ),
    );
    async function open(stage: string) {
      const callId = randomBytes(16);
      const addresses = await roundAddresses(callId, 1);
      const deadline = (await chainTime(rpc)) + 60n;
      await record(`${stage}_plan`, {
        ...addresses,
        callId: callId.toString("hex"),
        deadline: deadline.toString(),
      });
      await send(stage, buyer, [
        getOpenCallInstruction({
          buyer,
          config: configPda,
          ...addresses,
          mint,
          buyerToken,
          callId,
          round: 1,
          fund,
          fee: feeAmount,
          deadline,
          experts,
        }),
      ]);
      const escrow = await readEscrow(rpc, addresses.escrow);
      const vault = await fetchToken(rpc, addresses.vault, {
        commitment: "finalized",
      });
      if (
        escrow.status !== EscrowStatus.Open ||
        vault.data.owner !== addresses.escrow ||
        vault.data.mint !== mint ||
        vault.data.amount !== fund + feeAmount
      )
        throw new Error("Deposit verification failed.");
      return { ...addresses, deadline };
    }
    function settle(round: Awaited<ReturnType<typeof open>>): Instruction {
      const instruction = getSettleInstruction({
        authority,
        config: configPda,
        escrow: round.escrow,
        vault: round.vault,
        mint,
        buyer: buyer.address,
        buyerToken,
        feeToken,
        validExperts: [...experts].reverse(),
      });
      return {
        ...instruction,
        accounts: [
          ...instruction.accounts,
          ...expertTokens.map((address) => ({
            address,
            role: AccountRole.WRITABLE,
          })),
        ],
      };
    }
    function refund(round: Awaited<ReturnType<typeof open>>) {
      return getRefundInstruction({
        signer: buyer,
        config: configPda,
        escrow: round.escrow,
        vault: round.vault,
        mint,
        buyer: buyer.address,
        buyerToken,
      });
    }
    async function waitAfter(timestamp: bigint) {
      let lastReport = 0;
      while ((await chainTime(rpc)) <= timestamp) {
        if (Date.now() - lastReport > 30_000) {
          console.log(`Waiting for the on-chain clock to pass ${timestamp}.`);
          lastReport = Date.now();
        }
        await delay(1000);
      }
    }
    async function expectRejected(
      stage: string,
      payer: KeyPairSigner,
      instruction: Instruction,
      expectedError: string,
    ) {
      try {
        await prepareAndSimulateTransaction(rpc, payer, [instruction]);
      } catch (error) {
        // Reject only the program's expected custom error, never RPC/network failures.
        if (!(error instanceof Error) || !error.message.includes(expectedError))
          throw error;
        await record(stage, {
          expectedError,
          simulation: "rejected as expected",
          noTransactionSent: true,
        });
        console.log(`${stage}: rejected as expected.`);
        return;
      }
      throw new Error(`${stage} unexpectedly simulated successfully.`);
    }
    const first = resumedFirst ?? (await open("open_settlement_round"));
    await expectRejected(
      "premature_buyer_refund",
      buyer,
      refund(first),
      `"Custom":${ASKHUMAN_ESCROW_ERROR__REFUND_UNAUTHORIZED}`,
    );
    // Open refund round now so both clocks advance together.
    const second = await open("open_refund_round");
    await waitAfter(first.deadline);
    await send("settle_inside_grace", authority, [settle(first)]);
    const settled = await readEscrow(rpc, first.escrow);
    const balancesAfter = await Promise.all(
      [...expertTokens, feeToken].map(
        async (token) =>
          (await fetchToken(rpc, token, { commitment: "finalized" })).data
            .amount,
      ),
    );
    const expected = [1_666_667n, 1_666_667n, 1_666_666n, feeAmount];
    if (
      settled.status !== EscrowStatus.Settled ||
      settled.closedAt <= first.deadline ||
      settled.closedAt > first.deadline + SETTLE_GRACE_SECONDS ||
      balancesAfter.some(
        (balance, i) => balance - balancesBefore[i]! !== expected[i],
      )
    )
      throw new Error(
        "Settlement receipt, timing or token conservation mismatch.",
      );
    await record("settlement_verified", {
      escrow: first.escrow,
      payouts: settled.payouts.map(String),
      feePaid: settled.feePaid.toString(),
      closedAt: settled.closedAt.toString(),
      deadline: first.deadline.toString(),
    });
    await waitAfter(second.deadline + SETTLE_GRACE_SECONDS);
    await expectRejected(
      "settle_after_grace",
      authority,
      settle(second),
      `"Custom":${ASKHUMAN_ESCROW_ERROR__SETTLEMENT_EXPIRED}`,
    );
    await send("buyer_refund_after_grace", buyer, [refund(second)]);
    const refunded = await readEscrow(rpc, second.escrow);
    const buyerAfter = (
      await fetchToken(rpc, buyerToken, { commitment: "finalized" })
    ).data.amount;
    if (
      refunded.status !== EscrowStatus.Refunded ||
      refunded.refundedAmount !== fund + feeAmount ||
      initialBuyerAmount - buyerAfter !== fund + feeAmount
    )
      throw new Error("Refund receipt or token conservation mismatch.");
    for (const round of [first, second]) {
      const vault = (
        await rpc
          .getAccountInfo(round.vault, {
            encoding: "base64",
            commitment: "finalized",
          })
          .send()
      ).value;
      if (vault !== null) throw new Error("Terminal vault was not closed.");
    }
    await record("refund_verified", {
      escrow: second.escrow,
      amount: refunded.refundedAmount.toString(),
      closedAt: refunded.closedAt.toString(),
      deadline: second.deadline.toString(),
      conservation: "passed",
    });
    console.log(`Demo finalized and reconciled. Evidence: ${evidence}`);
  }
}
await main().catch((error: unknown) =>
  reportSolanaScriptFailure("Escrow demo failed", error),
);
