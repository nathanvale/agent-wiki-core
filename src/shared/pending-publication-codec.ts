import {
  nativeBlockHandle,
  normalizePlainBlock,
  routeFromCommandIdentity,
  titleNoteForAppearance,
} from "../note-surface/rules.ts";
import type {
  BlockAppearance,
  BlockKey,
  HeaderFieldWrite,
  HeaderValue,
  NativeBlockHandle,
  ObservedBlock,
  SectionEditEntry,
} from "../note-surface/rules.ts";
import { sealForPlainBlock } from "./section-seals.ts";

export type PendingBlockState = {
  readonly key: BlockKey;
  readonly seal: string | null;
  readonly titleNote: string | null;
  readonly approved: boolean | null;
  readonly adapterKey: string | null;
};

export type PendingTargetBlock =
  | {
      readonly kind: "keep";
      readonly key: BlockKey;
      readonly seal: string | null;
      readonly titleNote: string | null;
      readonly approved: boolean | null;
      readonly adapterKey: string | null;
      readonly baseIndex: number | null;
    }
  | {
      readonly kind: "put";
      readonly key: BlockKey;
      readonly seal: string;
      readonly titleNote: string | null;
      readonly fields: string;
      readonly appearance: BlockAppearance;
      readonly plainText: string | null;
    };

export type PendingTargetPayload = {
  readonly blocks: readonly PendingTargetBlock[];
  readonly headerFields: readonly HeaderFieldWrite[];
  readonly writtenAt: string | null;
};

export function pendingRepairFor(
  commandIdentity: string,
  hasHandEdit: boolean,
): string {
  const route = routeFromCommandIdentity(commandIdentity);
  if (hasHandEdit) {
    return `Rescue the hand-edited block, then run \`${route}\` again to finish the pending publication.`;
  }
  return `Run \`${route}\` again to settle the pending publication.`;
}

export function provenanceFieldsFor(
  fields: Readonly<Record<BlockKey, string>>,
  key: BlockKey,
): string {
  return Object.hasOwn(fields, key) ? (fields[key] ?? "") : "";
}

export function pendingBlockStateOf(block: ObservedBlock): PendingBlockState {
  return {
    key: block.key,
    seal: block.plain === null ? null : sealForPlainBlock(block.plain),
    titleNote:
      block.appearance.kind === "callout" ? block.appearance.titleNote : null,
    approved:
      block.appearance.kind === "callout" &&
      block.appearance.callout === "approved",
    adapterKey: block.adapterKey,
  };
}

export function pendingBlockStatesPositivelyEqual(
  left: PendingBlockState | null,
  right: PendingBlockState | null,
): boolean {
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  if (left.approved === null || right.approved === null) return false;
  return (
    left.key === right.key &&
    left.seal === right.seal &&
    left.titleNote === right.titleNote &&
    left.approved === right.approved
  );
}

export function pendingBlockStateConsistentWithRecorded(
  live: PendingBlockState | null,
  recorded: PendingBlockState | null,
): boolean {
  if (live === null && recorded === null) return true;
  if (live === null || recorded === null) return false;
  const approvedConsistent =
    recorded.approved === null || live.approved === recorded.approved;
  return (
    live.key === recorded.key &&
    live.seal === recorded.seal &&
    live.titleNote === recorded.titleNote &&
    approvedConsistent
  );
}

export function baseBlocksJsonFor(blocks: readonly ObservedBlock[]): string {
  return JSON.stringify(blocks.map(pendingBlockStateOf));
}

export function targetBlocksJsonFor(
  edit: readonly SectionEditEntry[],
  fields: Readonly<Record<BlockKey, string>>,
  headerFields: readonly HeaderFieldWrite[],
  writtenAt: string,
  baseBlocks?: readonly ObservedBlock[],
): string {
  const baseIndexByHandle = new Map<NativeBlockHandle, number>(
    (baseBlocks ?? []).map((block, index) => [block.handle, index] as const),
  );
  const blocks: PendingTargetBlock[] = edit.map((entry) => {
    if (entry.kind === "keep") {
      return {
        kind: "keep",
        ...pendingBlockStateOf(entry.block),
        baseIndex: baseIndexByHandle.get(entry.block.handle) ?? null,
      };
    }
    const normalizedPlain = normalizePlainBlock(entry.block.plain);
    return {
      kind: "put",
      key: entry.block.key,
      seal: sealForPlainBlock(normalizedPlain),
      titleNote: titleNoteForAppearance(entry.block.appearance),
      fields: provenanceFieldsFor(fields, entry.block.key),
      appearance: entry.block.appearance,
      plainText:
        entry.block.appearance.kind === "approved" ? normalizedPlain : null,
    };
  });
  const payload: PendingTargetPayload = {
    blocks,
    headerFields: headerFields.map((field) => ({
      name: field.name,
      value: field.value,
    })),
    writtenAt,
  };
  return JSON.stringify(payload);
}

function asObjectMap(value: unknown): Map<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return new Map<string, unknown>(Object.entries(value));
}

function parseApproved(raw: unknown): boolean | null {
  return typeof raw === "boolean" ? raw : null;
}

function parseAdapterKey(raw: unknown): string | null {
  return typeof raw === "string" ? raw : null;
}

function parseBaseIndex(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0
    ? raw
    : null;
}

function parsePendingBlockState(raw: unknown): PendingBlockState | null {
  const map = asObjectMap(raw);
  if (map === null) return null;
  const key = map.get("key");
  const seal = map.get("seal");
  const titleNote = map.get("titleNote");
  if (typeof key !== "string") return null;
  if (seal !== null && typeof seal !== "string") return null;
  if (titleNote !== null && typeof titleNote !== "string") return null;
  return {
    key,
    seal,
    titleNote,
    approved: parseApproved(map.get("approved")),
    adapterKey: parseAdapterKey(map.get("adapterKey")),
  };
}

function parseAppearance(raw: unknown): BlockAppearance {
  const map = asObjectMap(raw);
  const kind = map?.get("kind");
  if (kind === "approved") return { kind: "approved", folded: true };
  if (kind === "draft") return { kind: "draft" };
  if (kind === "generated") {
    const rebuiltAt = map?.get("rebuiltAt");
    return {
      kind: "generated",
      rebuiltAt: typeof rebuiltAt === "string" ? rebuiltAt : "",
    };
  }
  const writtenOn = map?.get("writtenOn");
  return {
    kind: "command",
    writtenOn: typeof writtenOn === "string" ? writtenOn : "",
  };
}

function parseTargetBlock(raw: unknown): PendingTargetBlock | null {
  const map = asObjectMap(raw);
  if (map === null) return null;
  const kind = map.get("kind");
  const key = map.get("key");
  if (typeof key !== "string") return null;
  const seal = map.get("seal");
  const titleNote = map.get("titleNote");
  const parsedTitleNote = typeof titleNote === "string" ? titleNote : null;
  if (kind === "keep") {
    return {
      kind: "keep",
      key,
      seal: typeof seal === "string" ? seal : null,
      titleNote: parsedTitleNote,
      approved: parseApproved(map.get("approved")),
      adapterKey: parseAdapterKey(map.get("adapterKey")),
      baseIndex: parseBaseIndex(map.get("baseIndex")),
    };
  }
  if (kind === "put" && typeof seal === "string") {
    const fields = map.get("fields");
    const plainText = map.get("plainText");
    return {
      kind: "put",
      key,
      seal,
      titleNote: parsedTitleNote,
      fields: typeof fields === "string" ? fields : "",
      appearance: parseAppearance(map.get("appearance")),
      plainText: typeof plainText === "string" ? plainText : null,
    };
  }
  return null;
}

function parseHeaderValue(raw: unknown): HeaderValue | undefined {
  if (raw === null || typeof raw === "string") return raw;
  if (Array.isArray(raw) && raw.every((item) => typeof item === "string")) {
    return raw;
  }
  return undefined;
}

function parseHeaderWrites(raw: unknown): readonly HeaderFieldWrite[] {
  if (!Array.isArray(raw)) return [];
  const writes: HeaderFieldWrite[] = [];
  for (const item of raw) {
    const map = asObjectMap(item);
    if (map === null) continue;
    const name = map.get("name");
    const value = parseHeaderValue(map.get("value"));
    if (typeof name === "string" && value !== undefined) {
      writes.push({ name, value });
    }
  }
  return writes;
}

export function parseBaseBlocks(rawJson: string): readonly PendingBlockState[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const blocks: PendingBlockState[] = [];
  for (const item of parsed) {
    const block = parsePendingBlockState(item);
    if (block !== null) blocks.push(block);
  }
  return blocks;
}

function parseTargetBlockList(items: readonly unknown[]): PendingTargetBlock[] {
  const blocks: PendingTargetBlock[] = [];
  for (const item of items) {
    const block = parseTargetBlock(item);
    if (block !== null) blocks.push(block);
  }
  return blocks;
}

export function parseTargetPayload(rawJson: string): PendingTargetPayload {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { blocks: [], headerFields: [], writtenAt: null };
  }
  if (Array.isArray(parsed)) {
    return {
      blocks: parseTargetBlockList(parsed),
      headerFields: [],
      writtenAt: null,
    };
  }
  const map = asObjectMap(parsed);
  if (map === null) {
    return { blocks: [], headerFields: [], writtenAt: null };
  }
  const rawBlocks = map.get("blocks");
  const rawWrittenAt = map.get("writtenAt");
  return {
    blocks: Array.isArray(rawBlocks) ? parseTargetBlockList(rawBlocks) : [],
    headerFields: parseHeaderWrites(map.get("headerFields")),
    writtenAt: typeof rawWrittenAt === "string" ? rawWrittenAt : null,
  };
}

function headerValueMatches(
  actual: unknown,
  expected: string | readonly string[],
): boolean {
  if (typeof expected === "string") {
    return actual === expected;
  }
  if (!Array.isArray(actual) || actual.length !== expected.length) {
    return false;
  }
  return expected.every((item, index) => actual[index] === item);
}

export function effectiveHeaderWrites(
  writes: readonly HeaderFieldWrite[],
): readonly HeaderFieldWrite[] {
  const latestByName = new Map<string, HeaderValue>();
  for (const write of writes) {
    latestByName.set(write.name, write.value);
  }
  return [...latestByName.entries()]
    .toSorted(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => ({ name, value }));
}

export function headerMatchesTarget(
  actual: Readonly<Record<string, unknown>>,
  writes: readonly HeaderFieldWrite[],
): boolean {
  for (const write of effectiveHeaderWrites(writes)) {
    const hasField =
      Object.hasOwn(actual, write.name) && actual[write.name] !== undefined;
    if (write.value === null) {
      if (hasField) return false;
      continue;
    }
    if (!hasField || !headerValueMatches(actual[write.name], write.value)) {
      return false;
    }
  }
  return true;
}

function pickBaseBlockForKeep(
  entry: Extract<PendingTargetBlock, { readonly kind: "keep" }>,
  reconstructedBase: readonly ObservedBlock[],
  usedBaseIndices: Set<number>,
): ObservedBlock {
  if (
    entry.baseIndex !== null &&
    entry.baseIndex < reconstructedBase.length &&
    !usedBaseIndices.has(entry.baseIndex)
  ) {
    const indexed = reconstructedBase[entry.baseIndex];
    if (indexed !== undefined) {
      usedBaseIndices.add(entry.baseIndex);
      return indexed;
    }
  }
  if (entry.adapterKey !== null) {
    const byAdapter = reconstructedBase.findIndex(
      (block, index) =>
        !usedBaseIndices.has(index) && block.adapterKey === entry.adapterKey,
    );
    if (byAdapter >= 0) {
      const matched = reconstructedBase[byAdapter];
      if (matched !== undefined) {
        usedBaseIndices.add(byAdapter);
        return matched;
      }
    }
  }
  const byKey = reconstructedBase.findIndex(
    (block, index) => !usedBaseIndices.has(index) && block.key === entry.key,
  );
  if (byKey >= 0) {
    const matched = reconstructedBase[byKey];
    if (matched !== undefined) {
      usedBaseIndices.add(byKey);
      return matched;
    }
  }
  return {
    key: entry.key,
    plain: null,
    appearance: { kind: "plain" },
    handle: nativeBlockHandle(),
    adapterKey: entry.adapterKey,
  };
}

export function reconstructPendingCommitInputs(
  baseBlocks: readonly PendingBlockState[],
  targetBlocks: readonly PendingTargetBlock[],
): {
  readonly baseBlocks: readonly ObservedBlock[];
  readonly edit: readonly SectionEditEntry[];
} {
  const reconstructedBase: ObservedBlock[] = baseBlocks.map((block) => ({
    key: block.key,
    plain: null,
    appearance: { kind: "plain" },
    handle: nativeBlockHandle(),
    adapterKey: block.adapterKey,
  }));
  const usedBaseIndices = new Set<number>();
  const edit: SectionEditEntry[] = targetBlocks.map((entry) => {
    if (entry.kind === "put") {
      return {
        kind: "put",
        block: {
          key: entry.key,
          plain: entry.plainText ?? "",
          appearance: entry.appearance,
        },
      };
    }
    return {
      kind: "keep",
      block: pickBaseBlockForKeep(entry, reconstructedBase, usedBaseIndices),
    };
  });
  return { baseBlocks: reconstructedBase, edit };
}
