import type {
  BlockKey,
  NativeBlockHandle,
  ObservedBlock,
  SectionEditEntry,
  SurfaceFault,
} from "../note-surface/rules.ts";
import type { StoredBlockEntry } from "../shared/item-store/blocks.ts";
import { sealForSealedText } from "../shared/section-seals.ts";

function entriesInForce(
  storedEntries: readonly StoredBlockEntry[],
): ReadonlyMap<BlockKey, StoredBlockEntry> {
  const latest = new Map<BlockKey, StoredBlockEntry>();
  for (const entry of storedEntries) {
    const known = latest.get(entry.blockKey);
    if (known === undefined || entry.version > known.version) {
      latest.set(entry.blockKey, entry);
    }
  }
  return new Map([...latest].filter(([, entry]) => entry.state === "in-note"));
}

function invalidEdit(repair: string): SurfaceFault {
  return { kind: "invalid-edit", repair };
}

function uncheckedBaseBlockFault(
  block: ObservedBlock,
  inForce: ReadonlyMap<BlockKey, StoredBlockEntry>,
): SurfaceFault | null {
  const entry = inForce.get(block.key);
  if (entry === undefined) {
    return invalidEdit(
      `Block "${block.key}" has no block entry in force for this record and section, so its bytes are the owner's; keep it in the edit, or move or remove it by hand.`,
    );
  }
  if (entry.seal !== sealForSealedText(block.sealedText)) {
    return invalidEdit(
      `Block "${block.key}" no longer matches its seal, so the text between its markers is the owner's; keep it in the edit, or put back what the command wrote, or remove the block and its markers by hand.`,
    );
  }
  return null;
}

function deletedApprovedFault(
  edit: readonly SectionEditEntry[],
  baseKeys: ReadonlySet<BlockKey>,
  inForce: ReadonlyMap<BlockKey, StoredBlockEntry>,
): SurfaceFault | null {
  for (const entry of edit) {
    if (entry.kind !== "put" || baseKeys.has(entry.block.key)) continue;
    const stored = inForce.get(entry.block.key);
    if (stored === undefined || stored.plainText === null) continue;
    return invalidEdit(
      `Approved block "${entry.block.key}" was deleted from the note by hand; its text is kept in its block entry, and a command does not write it back uninvited.`,
    );
  }
  return null;
}

export function editPreconditionFault(
  baseBlocks: readonly ObservedBlock[],
  edit: readonly SectionEditEntry[],
  storedEntries: readonly StoredBlockEntry[],
): SurfaceFault | null {
  const inForce = entriesInForce(storedEntries);
  const keptHandles = new Set<NativeBlockHandle>(
    edit.flatMap((entry) =>
      entry.kind === "keep" ? [entry.block.handle] : [],
    ),
  );
  for (const block of baseBlocks) {
    if (keptHandles.has(block.handle)) continue;
    const fault = uncheckedBaseBlockFault(block, inForce);
    if (fault !== null) return fault;
  }
  return deletedApprovedFault(
    edit,
    new Set(baseBlocks.map((block) => block.key)),
    inForce,
  );
}
