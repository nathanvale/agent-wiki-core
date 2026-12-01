import {
  normalizePlainBlock,
  titleNoteForAppearance,
} from "../note-surface/rules.ts";
import type {
  BlockAppearance,
  BlockKey,
  HeaderFieldWrite,
  HeaderValue,
  ObservedBlock,
  SectionEditEntry,
} from "../note-surface/rules.ts";
import { sealForPlainBlock } from "./section-seals.ts";

export type PendingBlockState = {
  readonly key: BlockKey;
  readonly seal: string | null;
  readonly titleNote: string | null;
  readonly approved: boolean;
};

export type PendingTargetBlock =
  | {
      readonly kind: "keep";
      readonly key: BlockKey;
      readonly seal: string | null;
      readonly titleNote: string | null;
      readonly approved: boolean;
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

export function routeFromCommandIdentity(commandIdentity: string): string {
  const parts = commandIdentity.split(".");
  return parts.length > 1 ? parts.slice(1).join(" ") : commandIdentity;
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
  };
}

export function pendingBlockStatesEqual(
  left: PendingBlockState | null,
  right: PendingBlockState | null,
): boolean {
  if (left === null && right === null) return true;
  if (left === null || right === null) return false;
  return (
    left.key === right.key &&
    left.seal === right.seal &&
    left.titleNote === right.titleNote &&
    left.approved === right.approved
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
): string {
  const blocks: PendingTargetBlock[] = edit.map((entry) => {
    if (entry.kind === "keep") {
      return {
        kind: "keep",
        ...pendingBlockStateOf(entry.block),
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

function parsePendingBlockState(raw: unknown): PendingBlockState | null {
  const map = asObjectMap(raw);
  if (map === null) return null;
  const key = map.get("key");
  const seal = map.get("seal");
  const titleNote = map.get("titleNote");
  if (typeof key !== "string") return null;
  if (seal !== null && typeof seal !== "string") return null;
  if (titleNote !== null && typeof titleNote !== "string") return null;
  return { key, seal, titleNote, approved: map.get("approved") === true };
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
      approved: map.get("approved") === true,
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

export function headerMatchesTarget(
  actual: Readonly<Record<string, unknown>>,
  writes: readonly HeaderFieldWrite[],
): boolean {
  for (const write of writes) {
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
