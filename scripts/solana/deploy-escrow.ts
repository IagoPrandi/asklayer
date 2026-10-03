import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  getDeployWithMaxDataLenInstruction,
  getInitializeBufferInstruction,
  getWriteInstruction,
  LOADER_V3_PROGRAM_ADDRESS,
} from "@solana-program/loader-v3";
import {
  getAddressEncoder,
  getProgramDerivedAddress,
  lamports,
} from "@solana/kit";
import { ASKHUMAN_ESCROW_PROGRAM_ADDRESS } from "../../src/solana/generated/index.js";
import {
  assertSafeSolanaRpc,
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

async function main(): Promise<void> {
  const execute = hasExecuteFlag();
  const config = loadSolanaScriptConfig();
  const rpc = createSafeRpc(config);
  await assertSafeSolanaRpc(rpc, config);
  const deployer = await loadKeypair(
    path.join(config.keypairDirectory, "deployer.json"),
  );
  const program = await loadKeypair(
    path.join(config.keypairDirectory, "escrow-program.json"),
  );
  if (program.address !== ASKHUMAN_ESCROW_PROGRAM_ADDRESS)
    throw new Error("Program key does not match the built IDL.");
  const buffer = (
    await loadOrCreateKeypair(config.keypairDirectory, "escrow-buffer.json")
  ).keypair;
  const binary = await readFile("target/deploy/askhuman_escrow.so");
  const hash = createHash("sha256").update(binary).digest("hex");
  const [programData] = await getProgramDerivedAddress({
    programAddress: LOADER_V3_PROGRAM_ADDRESS,
    seeds: [getAddressEncoder().encode(program.address)],
  });
  const existing = (
    await rpc
      .getAccountInfo(program.address, {
        encoding: "base64",
        commitment: "finalized",
      })
      .send()
  ).value;
  if (existing !== null)
    throw new Error(
      "Program already exists. This command performs first deployment only; inspect it before upgrading.",
    );
  const programRent = await rpc.getMinimumBalanceForRentExemption(36n).send();
  const bufferRent = await rpc
    .getMinimumBalanceForRentExemption(BigInt(37 + binary.length))
    .send();
  const dataRent = await rpc
    .getMinimumBalanceForRentExemption(BigInt(45 + binary.length))
    .send();
  const chunks = Math.ceil(binary.length / 900);
  const maxNetworkFee = BigInt(chunks + 2) * 10_000n;
  const balance = (
    await rpc.getBalance(deployer.address, { commitment: "confirmed" }).send()
  ).value;
  const bufferAccount = (
    await rpc
      .getAccountInfo(buffer.address, {
        encoding: "base64",
        commitment: "finalized",
      })
      .send()
  ).value;
  // Loader v3 returns buffer rent to the payer before funding ProgramData.
  const peakRent = bufferRent > dataRent ? bufferRent : dataRent;
  const remainingRent =
    peakRent > (bufferAccount?.lamports ?? 0n)
      ? peakRent - (bufferAccount?.lamports ?? 0n)
      : 0n;
  const maxDebit = programRent + remainingRent + maxNetworkFee;
  const initialize = [
    getCreateAccountInstruction({
      payer: deployer,
      newAccount: buffer,
      lamports: lamports(bufferRent),
      space: BigInt(37 + binary.length),
      programAddress: LOADER_V3_PROGRAM_ADDRESS,
    }),
    getInitializeBufferInstruction({
      sourceAccount: buffer.address,
      bufferAuthority: deployer.address,
    }),
  ];
  if (
    bufferAccount !== null &&
    bufferAccount.owner !== LOADER_V3_PROGRAM_ADDRESS
  )
    throw new Error("Buffer has an unexpected owner.");
  const prepared =
    bufferAccount === null
      ? await prepareAndSimulateTransaction(rpc, deployer, initialize, {
          sign: false,
        })
      : null;
  console.log(
    JSON.stringify(
      {
        cluster: config.cluster,
        feePayer: deployer.address,
        upgradeAuthority: deployer.address,
        recipientProgram: program.address,
        programData,
        buffer: buffer.address,
        binaryBytes: binary.length,
        binarySha256: hash,
        writeTransactions: chunks,
        programRentLamports: programRent.toString(),
        programDataRentLamports: dataRent.toString(),
        temporaryBufferRentLamports: bufferRent.toString(),
        networkFeeBudgetLamports: maxNetworkFee.toString(),
        maximumTemporaryDebitLamports: maxDebit.toString(),
        balanceLamports: balance.toString(),
        fundingDeficitLamports: (balance < maxDebit
          ? maxDebit - balance
          : 0n
        ).toString(),
        initializationSimulation:
          prepared === null
            ? "existing buffer: must reconcile before execution"
            : "passed (unsigned)",
        mode: execute ? "execute after confirmation" : "preview",
      },
      null,
      2,
    ),
  );
  if (balance < maxDebit)
    throw new Error(
      `Deployer requires up to ${maxDebit} lamports, has ${balance}. Fund this devnet wallet before deploying.`,
    );
  if (execute) {
    await requireInteractiveConfirmation(config.cluster);
    const receipts: unknown[] = [];
    const evidence = path.join(
      config.keypairDirectory,
      "escrow-deployment-result.json",
    );
    async function record(receipt: unknown) {
      receipts.push(receipt);
      await writePrivateJson(evidence, {
        program: program.address,
        programData,
        buffer: buffer.address,
        binarySha256: hash,
        cluster: config.cluster,
        receipts,
      });
    }
    if (prepared !== null)
      await record(
        await sendPreparedTransaction(
          rpc,
          await prepareAndSimulateTransaction(rpc, deployer, initialize),
        ),
      );
    const rawBuffer = (
      await rpc
        .getAccountInfo(buffer.address, {
          encoding: "base64",
          commitment: "finalized",
        })
        .send()
    ).value;
    if (rawBuffer === null || rawBuffer.owner !== LOADER_V3_PROGRAM_ADDRESS)
      throw new Error("Buffer is missing after initialization.");
    const bytes = Buffer.from(rawBuffer.data[0], "base64");
    if (
      bytes.length !== 37 + binary.length ||
      bytes.readUInt32LE(0) !== 1 ||
      bytes[4] !== 1 ||
      !bytes
        .subarray(5, 37)
        .equals(Buffer.from(getAddressEncoder().encode(deployer.address)))
    )
      throw new Error("Buffer layout or authority mismatch.");
    for (let offset = 0; offset < binary.length; offset += 900) {
      const chunk = binary.subarray(offset, offset + 900);
      if (bytes.subarray(37 + offset, 37 + offset + chunk.length).equals(chunk))
        continue;
      const write = getWriteInstruction({
        bufferAccount: buffer.address,
        bufferAuthority: deployer,
        offset,
        bytes: chunk,
      });
      await record(
        await sendPreparedTransaction(
          rpc,
          await prepareAndSimulateTransaction(rpc, deployer, [write]),
        ),
      );
      console.log(
        `Uploaded ${Math.min(offset + 900, binary.length)}/${binary.length} bytes.`,
      );
    }
    const uploaded = (
      await rpc
        .getAccountInfo(buffer.address, {
          encoding: "base64",
          commitment: "finalized",
        })
        .send()
    ).value;
    if (
      uploaded === null ||
      !Buffer.from(uploaded.data[0], "base64").subarray(37).equals(binary)
    )
      throw new Error(
        "Uploaded binary differs from the build; deployment refused.",
      );
    const deploy = [
      getCreateAccountInstruction({
        payer: deployer,
        newAccount: program,
        lamports: lamports(programRent),
        space: 36n,
        programAddress: LOADER_V3_PROGRAM_ADDRESS,
      }),
      getDeployWithMaxDataLenInstruction({
        payerAccount: deployer,
        programDataAccount: programData,
        programAccount: program.address,
        bufferAccount: buffer.address,
        authority: deployer,
        maxDataLen: BigInt(binary.length),
      }),
    ];
    await record(
      await sendPreparedTransaction(
        rpc,
        await prepareAndSimulateTransaction(rpc, deployer, deploy),
      ),
    );
    const onChain = (
      await rpc
        .getAccountInfo(programData, {
          encoding: "base64",
          commitment: "finalized",
        })
        .send()
    ).value;
    const executable = (
      await rpc
        .getAccountInfo(program.address, {
          encoding: "base64",
          commitment: "finalized",
        })
        .send()
    ).value;
    if (
      onChain === null ||
      executable === null ||
      !executable.executable ||
      onChain.owner !== LOADER_V3_PROGRAM_ADDRESS ||
      !Buffer.from(onChain.data[0], "base64").subarray(45).equals(binary)
    )
      throw new Error("Finalized deployment verification failed.");
    console.log(
      `Verified finalized deployment: ${program.address}; SHA-256 ${hash}. Evidence: ${evidence}`,
    );
  }
}
await main().catch((error: unknown) =>
  reportSolanaScriptFailure("Escrow deployment failed", error),
);
