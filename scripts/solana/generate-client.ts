import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createFromRoot } from "codama";
import { rootNodeFromAnchor } from "@codama/nodes-from-anchor";
import { renderVisitor } from "@codama/renderers-js";
import type { AnchorIdl } from "@codama/nodes-from-anchor";

const idlPath = path.resolve("target/idl/askhuman_escrow.json");
const raw = await readFile(idlPath, "utf8");
const idl = JSON.parse(raw) as AnchorIdl;
await mkdir("idl", { recursive: true });
await writeFile("idl/askhuman_escrow.json", raw, "utf8");
await createFromRoot(rootNodeFromAnchor(idl)).accept(
  renderVisitor(path.resolve("."), {
    generatedFolder: "src/solana/generated",
    syncPackageJson: false,
    importExtension: "js",
    kitImportStrategy: "rootOnly",
    formatCode: true,
  }),
);
console.log("Generated Kit client from the Anchor build IDL.");
