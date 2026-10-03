import {
  getAddressEncoder,
  getProgramDerivedAddress,
  getU32Encoder,
  fetchEncodedAccount,
  assertAccountExists,
  type Address,
  type Decoder,
} from "@solana/kit";
import {
  ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
  CONFIG_DISCRIMINATOR,
  ESCROW_DISCRIMINATOR,
  getConfigDecoder,
  getEscrowDecoder,
} from "../../src/solana/generated/index.js";
import type { SafeSolanaRpc } from "./config.js";

export const SETTLE_GRACE_SECONDS = 300n;
export async function configAddress() {
  return (
    await getProgramDerivedAddress({
      programAddress: ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
      seeds: ["config"],
    })
  )[0];
}
export async function roundAddresses(callId: Uint8Array, round: number) {
  if (
    callId.length !== 16 ||
    !Number.isInteger(round) ||
    round < 1 ||
    round > 0xffff_ffff
  )
    throw new Error("Invalid call ID or round.");
  const [escrow] = await getProgramDerivedAddress({
    programAddress: ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
    seeds: ["escrow", callId, getU32Encoder().encode(round)],
  });
  const [vault] = await getProgramDerivedAddress({
    programAddress: ASKHUMAN_ESCROW_PROGRAM_ADDRESS,
    seeds: ["vault", getAddressEncoder().encode(escrow)],
  });
  return { escrow, vault };
}
async function readProgramAccount<T>(
  rpc: SafeSolanaRpc,
  address: Address,
  discriminator: ArrayLike<number>,
  decoder: Decoder<T>,
  expectedSize: number,
): Promise<T> {
  const account = await fetchEncodedAccount(rpc, address, {
    commitment: "finalized",
  });
  assertAccountExists(account);
  if (
    account.programAddress !== ASKHUMAN_ESCROW_PROGRAM_ADDRESS ||
    account.data.length !== expectedSize ||
    Array.from(discriminator).some(
      (byte, index) => account.data[index] !== byte,
    )
  )
    throw new Error("Invalid program account owner, length or discriminator.");
  return decoder.decode(account.data);
}
export function readConfig(rpc: SafeSolanaRpc, address: Address) {
  return readProgramAccount(
    rpc,
    address,
    CONFIG_DISCRIMINATOR,
    getConfigDecoder(),
    105,
  );
}
export async function readEscrow(rpc: SafeSolanaRpc, address: Address) {
  const state = await readProgramAccount(
    rpc,
    address,
    ESCROW_DISCRIMINATOR,
    getEscrowDecoder(),
    267,
  );
  const expected = await roundAddresses(
    Uint8Array.from(state.callId),
    state.round,
  );
  if (
    expected.escrow !== address ||
    state.experts.length < 1 ||
    state.experts.length > 3 ||
    new Set(state.experts).size !== state.experts.length
  )
    throw new Error("Invalid escrow PDA or beneficiaries.");
  return state;
}
export async function chainTime(rpc: SafeSolanaRpc): Promise<bigint> {
  const slot = await rpc.getSlot({ commitment: "confirmed" }).send();
  const time = await rpc.getBlockTime(slot).send();
  if (time === null) throw new Error("RPC did not return the on-chain clock.");
  return time;
}
