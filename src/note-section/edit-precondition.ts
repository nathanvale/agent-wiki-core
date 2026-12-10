import { normalizePlainBlock } from "../note-surface/rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  ObservedBlock,
  SectionEditEntry,
  SurfaceFault,
} from "../note-surface/rules.ts";
import type { StoredBlockEntry } from "../shared/item-store/blocks.ts";
import { sealForSealedText } from "../shared/section-seals.ts";

type PutBlock = Extract<SectionEditEntry, { readonly kind: "put" }>["block"];

type RepairCheckContext = {
  readonly inForce: ReadonlyMap<BlockKey, StoredBlockEntry>;
  readonly putByKey: ReadonlyMap<BlockKey, PutBlock>;
  readonly fields: Readonly<Record<BlockKey, string>>;
  readonly repairKeys: ReadonlySet<BlockKey>;
  readonly replaceBrokenSealKeys: ReadonlySet<BlockKey>;
  readonly adoptHandKeptKeys: ReadonlySet<BlockKey>;
};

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

function isInvitedApprovedRepair(
  blockKey: BlockKey,
  context: RepairCheckContext,
): boolean {
  if (!context.repairKeys.has(blockKey)) return false;
  const stored = context.inForce.get(blockKey);
  if (stored === undefined || stored.plainText === null) return false;
  const put = context.putByKey.get(blockKey);
  if (put === undefined || put.appearance.kind !== "approved") return false;
  if (normalizePlainBlock(put.plain) !== stored.plainText) return false;
  const putFields = Object.hasOwn(context.fields, blockKey)
    ? (context.fields[blockKey] ?? "")
    : "";
  return putFields === stored.fields;
}

function isInvitedBrokenSealReplacement(
  blockKey: BlockKey,
  context: RepairCheckContext,
): boolean {
  if (!context.replaceBrokenSealKeys.has(blockKey)) return false;
  const stored = context.inForce.get(blockKey);
  if (stored === undefined || stored.plainText !== null) return false;
  return context.putByKey.has(blockKey);
}

function uncheckedBaseBlockFault(
  block: ObservedBlock,
  context: RepairCheckContext,
): SurfaceFault | null {
  const entry = context.inForce.get(block.key);
  if (entry === undefined) {
    if (
      context.adoptHandKeptKeys.has(block.key) &&
      context.putByKey.has(block.key)
    ) {
      return null;
    }
    return invalidEdit(
      `Block "${block.key}" has no block entry in force for this record and section, so its bytes are the owner's; keep it in the edit, or move or remove it by hand.`,
    );
  }
  if (entry.seal !== sealForSealedText(block.sealedText)) {
    if (isInvitedApprovedRepair(block.key, context)) return null;
    if (isInvitedBrokenSealReplacement(block.key, context)) return null;
    return invalidEdit(
      `Block "${block.key}" no longer matches its seal, so the text between its markers is the owner's; keep it in the edit, or put back what the command wrote, or remove the block and its markers by hand.`,
    );
  }
  return null;
}

function deletedApprovedFault(
  edit: readonly SectionEditEntry[],
  baseKeys: ReadonlySet<BlockKey>,
  context: RepairCheckContext,
): SurfaceFault | null {
  for (const entry of edit) {
    if (entry.kind !== "put" || baseKeys.has(entry.block.key)) continue;
    const stored = context.inForce.get(entry.block.key);
    if (stored === undefined || stored.plainText === null) continue;
    if (isInvitedApprovedRepair(entry.block.key, context)) continue;
    return invalidEdit(
      `Approved block "${entry.block.key}" was deleted from the note by hand; its text is kept in its block entry, and a command does not write it back uninvited.`,
    );
  }
  return null;
}

type EditPreconditionInput = {
  readonly baseBlocks: readonly ObservedBlock[];
  readonly edit: readonly SectionEditEntry[];
  readonly storedEntries: readonly StoredBlockEntry[];
  readonly fields?: Readonly<Record<BlockKey, string>> | undefined;
  readonly repairApprovedKeys?: readonly BlockKey[] | undefined;
  readonly replaceBrokenSealKeys?: readonly BlockKey[] | undefined;
  readonly adoptHandKeptKeys?: readonly BlockKey[] | undefined;
};

export function editPreconditionFault(
  input: EditPreconditionInput,
): SurfaceFault | null {
  const {
    baseBlocks,
    edit,
    storedEntries,
    fields = {},
    repairApprovedKeys = [],
    replaceBrokenSealKeys = [],
    adoptHandKeptKeys = [],
  } = input;
  const putByKey = new Map<BlockKey, PutBlock>();
  const keptHandles = new Set<NativeBlockHandle>();
  for (const entry of edit) {
    if (entry.kind === "keep") {
      keptHandles.add(entry.block.handle);
    } else {
      putByKey.set(entry.block.key, entry.block);
    }
  }
  const context: RepairCheckContext = {
    inForce: entriesInForce(storedEntries),
    putByKey,
    fields,
    repairKeys: new Set(repairApprovedKeys),
    replaceBrokenSealKeys: new Set(replaceBrokenSealKeys),
    adoptHandKeptKeys: new Set(adoptHandKeptKeys),
  };
  for (const block of baseBlocks) {
    if (keptHandles.has(block.handle)) continue;
    const fault = uncheckedBaseBlockFault(block, context);
    if (fault !== null) return fault;
  }
  return deletedApprovedFault(
    edit,
    new Set(baseBlocks.map((block) => block.key)),
    context,
  );
}
