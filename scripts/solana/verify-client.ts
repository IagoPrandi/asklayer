import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { address } from "@solana/kit";
import { z } from "zod";
import {
  EscrowStatus,
  getEscrowDecoder,
} from "../../src/solana/generated/index.js";
import { roundAddresses } from "./escrow-client.js";

const receipts = z
  .array(
    z.object({
      address: z.string(),
      data: z.array(z.number().int().min(0).max(255)),
      fund: z.string(),
      fee: z.string(),
      wallets: z.array(z.string()),
      amounts: z.array(z.string()),
    }),
  )
  .parse(
    JSON.parse(await readFile("target/escrow-test-receipts.json", "utf8")),
  );
for (const receipt of receipts) {
  const decoded = getEscrowDecoder().decode(Uint8Array.from(receipt.data));
  assert.equal(receipt.data.length, 267);
  assert.equal(decoded.status, EscrowStatus.Settled);
  assert.equal(decoded.fund, BigInt(receipt.fund));
  assert.equal(decoded.feePaid, BigInt(receipt.fee));
  assert.deepEqual(decoded.experts, receipt.wallets);
  assert.deepEqual(
    decoded.payouts.slice(0, decoded.experts.length).map(String),
    receipt.amounts,
  );
  assert.equal(
    (await roundAddresses(Uint8Array.from(decoded.callId), decoded.round))
      .escrow,
    address(receipt.address),
  );
}
assert.equal(receipts.length, 5);
console.log(
  "Generated TypeScript client decoded all 5 actual LiteSVM SBF receipts and reproduced their PDAs.",
);
