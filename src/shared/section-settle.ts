import type {
  HeaderFieldWrite,
  HeaderValue,
  NoteSurface,
} from "../note-surface/rules.ts";
import type {
  BlockEntryWrite,
  StoredBlockEntry,
  StoredPendingPublication,
} from "./item-store/blocks.ts";

export type PendingTargets = {
  readonly writtenAt: string;
  readonly route: string;
  readonly puts: readonly BlockEntryWrite[];
  readonly leftNoteKeys: readonly string[];
  readonly headerValues: readonly HeaderFieldWrite[];
  readonly savedName?: string;
};

export type SettleOutcome = {
  readonly row: StoredPendingPublication;
  readonly landed: boolean;
};

export function pendingTargetsJson(targets: PendingTargets): string {
  return JSON.stringify({
    writtenAt: targets.writtenAt,
    route: targets.route,
    puts: targets.puts.map((put) => ({
      blockKey: put.blockKey,
      seal: put.seal,
      fields: put.fields,
      plainText: put.plainText,
    })),
    leftNoteKeys: targets.leftNoteKeys,
    headerValues: targets.headerValues.map((write) => ({
      name: write.name,
      value: write.value,
    })),
    ...(targets.savedName === undefined
      ? {}
      : { savedName: targets.savedName }),
  });
}

export function targetHeaderValues(
  writes: readonly HeaderFieldWrite[],
): readonly HeaderFieldWrite[] {
  const last = new Map<string, HeaderValue>();
  for (const write of writes) last.set(write.name, write.value);
  return [...last].map(([name, value]) => ({ name, value }));
}

function readHeaderValue(value: unknown): HeaderValue | undefined {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) && !Object.is(value, -0) ? value : undefined;
  }
  if (!Array.isArray(value)) return undefined;
  const items: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return undefined;
    items.push(item);
  }
  return items;
}

function readHeaderValues(raw: unknown): readonly HeaderFieldWrite[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const values: HeaderFieldWrite[] = [];
  for (const entry of raw) {
    const item: unknown = entry;
    if (typeof item !== "object" || item === null) return null;
    const name = ownString(item, "name");
    const value = Object.hasOwn(item, "value")
      ? readHeaderValue(Reflect.get(item, "value"))
      : undefined;
    if (name === null || value === undefined) return null;
    values.push({ name, value });
  }
  return values;
}

function ownString(record: object, key: string): string | null {
  const value: unknown = Object.hasOwn(record, key)
    ? Reflect.get(record, key)
    : undefined;
  return typeof value === "string" ? value : null;
}

function readPut(item: unknown): BlockEntryWrite | null {
  if (typeof item !== "object" || item === null) return null;
  const blockKey = ownString(item, "blockKey");
  const seal = ownString(item, "seal");
  const fields = ownString(item, "fields");
  const plainText = ownString(item, "plainText");
  if (blockKey === null || seal === null || fields === null) return null;
  return { blockKey, seal, fields, adapterKey: null, plainText };
}

function readPuts(raw: unknown): readonly BlockEntryWrite[] | null {
  if (!Array.isArray(raw)) return null;
  const puts: BlockEntryWrite[] = [];
  for (const item of raw) {
    const put = readPut(item);
    if (put === null) return null;
    puts.push(put);
  }
  return puts;
}

function readStringList(raw: unknown): readonly string[] | null {
  if (!Array.isArray(raw)) return null;
  const values: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") return null;
    values.push(item);
  }
  return values;
}

export function readPendingTargets(json: string): PendingTargets | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
  if (typeof parsed !== "object" || parsed === null) return null;
  const writtenAt = ownString(parsed, "writtenAt");
  const route = ownString(parsed, "route");
  const puts = readPuts(Reflect.get(parsed, "puts"));
  const leftNoteKeys = readStringList(Reflect.get(parsed, "leftNoteKeys"));
  const headerValues = readHeaderValues(
    Object.hasOwn(parsed, "headerValues")
      ? Reflect.get(parsed, "headerValues")
      : undefined,
  );
  if (
    writtenAt === null ||
    route === null ||
    puts === null ||
    leftNoteKeys === null ||
    headerValues === null
  ) {
    return null;
  }
  const savedName = ownString(parsed, "savedName");
  return {
    writtenAt,
    route,
    puts,
    leftNoteKeys,
    headerValues,
    ...(savedName === null ? {} : { savedName }),
  };
}

export async function settleFor(
  surface: NoteSurface,
  row: StoredPendingPublication | null,
): Promise<SettleOutcome | null> {
  if (row === null || surface.profile.publication !== "atomic-file") {
    return null;
  }
  const landed =
    row.stepState !== null && (await surface.landed(row.stepState));
  return { row, landed };
}

export function changedLandedHeaderFields(
  decision: SettleOutcome | null,
  headerFields: Readonly<Record<string, unknown>>,
): readonly string[] {
  if (decision === null || !decision.landed) return [];
  const targets = readPendingTargets(decision.row.targetBlocksJson);
  if (targets === null) return [];
  return targets.headerValues.flatMap((target) => {
    const current = Object.hasOwn(headerFields, target.name)
      ? (headerFields[target.name] ?? null)
      : null;
    return Bun.deepEquals(current, target.value, true) ? [] : [target.name];
  });
}

function entriesLeavingNote(
  entries: readonly StoredBlockEntry[],
  blockKey: string,
): StoredBlockEntry[] {
  return entries.flatMap((entry) => {
    if (entry.blockKey !== blockKey) return [entry];
    if (entry.plainText === null) return [];
    return [{ ...entry, state: "left-note" as const, adapterKey: null }];
  });
}

function sameContent(entry: StoredBlockEntry, put: BlockEntryWrite): boolean {
  return (
    entry.state === "in-note" &&
    entry.seal === put.seal &&
    entry.fields === put.fields &&
    entry.plainText === put.plainText
  );
}

function entriesWithPut(
  entries: readonly StoredBlockEntry[],
  row: StoredPendingPublication,
  targets: PendingTargets,
  put: BlockEntryWrite,
): StoredBlockEntry[] {
  const versions = entries.filter((entry) => entry.blockKey === put.blockKey);
  const latest = versions.toSorted(
    (left, right) => right.version - left.version,
  )[0];
  if (latest !== undefined && sameContent(latest, put)) return [...entries];
  return [
    ...entries.filter(
      (entry) => entry.blockKey !== put.blockKey || entry.plainText !== null,
    ),
    {
      recordId: row.recordId,
      section: row.section,
      blockKey: put.blockKey,
      version: (latest?.version ?? 0) + 1,
      seal: put.seal,
      fields: put.fields,
      writtenAt: targets.writtenAt,
      route: targets.route,
      operationId: row.operationId,
      state: "in-note",
      adapterKey: null,
      plainText: put.plainText,
    },
  ];
}

export function entriesAfterSettle(
  stored: readonly StoredBlockEntry[],
  decision: SettleOutcome | null,
): readonly StoredBlockEntry[] {
  if (decision === null || !decision.landed) return stored;
  const targets = readPendingTargets(decision.row.targetBlocksJson);
  if (targets === null) return stored;
  let entries = [...stored];
  for (const key of targets.leftNoteKeys) {
    entries = entriesLeavingNote(entries, key);
  }
  for (const put of targets.puts) {
    entries = entriesWithPut(entries, decision.row, targets, put);
  }
  return entries;
}
