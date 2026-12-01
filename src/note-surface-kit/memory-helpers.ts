import { headerFieldsEqual } from "../note-contract/header-values/rules.ts";
import {
  normalizePlainBlock,
  parseSectionMarkdownBlocks,
} from "../note-surface/rules.ts";
import type {
  BlockAppearance,
  BlockKey,
  HeaderFieldWrite,
  HeaderValue,
  NoteLocation,
  NoteSurface,
  ObservedAppearance,
  PlainBlock,
  PrepareInput,
  PrivacyLevel,
  RecordId,
  SectionEditEntry,
  SectionHeading,
  SurfaceFault,
  SurfaceFinding,
  SurfaceProfile,
  SurfaceRevision,
} from "../note-surface/rules.ts";

export type MemoryBlockSeed = {
  readonly key?: BlockKey;
  readonly plain: PlainBlock | null;
  readonly appearance?: ObservedAppearance;
  readonly adapterKey?: string | null;
  readonly finding?: SurfaceFinding;
  readonly nativeBytes?: string;
  readonly line?: number | null;
};

export type MemorySectionSeed = string | readonly MemoryBlockSeed[];

export type MemoryRecordSeed = {
  readonly recordId: RecordId;
  readonly family: string;
  readonly location?: NoteLocation;
  readonly title?: string | null;
  readonly headerFields?: Readonly<Record<string, unknown>>;
  readonly sections?: Readonly<Record<SectionHeading, MemorySectionSeed>>;
  readonly sectionFindings?: Readonly<
    Record<SectionHeading, readonly SurfaceFinding[]>
  >;
};

export type MemoryRefusedRecordSeed = {
  readonly recordId: RecordId | null;
  readonly fault: SurfaceFault;
};

export type MemoryNoteSurfaceSeed = {
  readonly profile?: Partial<SurfaceProfile>;
  readonly adapterKeys?: boolean;
  readonly wikiRoot?: string;
  readonly unsupportedHeaderFields?: readonly string[];
  readonly records?: readonly MemoryRecordSeed[];
  readonly refusedRecords?: readonly MemoryRefusedRecordSeed[];
};

export type MemoryBlockEdit = {
  readonly key?: BlockKey;
  readonly plain?: PlainBlock | null;
  readonly appearance?: ObservedAppearance;
  readonly finding?: SurfaceFinding | null;
  readonly nativeBytes?: string;
};

export interface MemoryNoteSurface extends NoteSurface {
  setProfile(patch: Partial<SurfaceProfile>): void;
  editBlock(
    recordId: RecordId,
    section: SectionHeading,
    key: BlockKey,
    edit: MemoryBlockEdit,
  ): void;
  deleteBlock(recordId: RecordId, section: SectionHeading, key: BlockKey): void;
  addBlock(
    recordId: RecordId,
    section: SectionHeading,
    block: MemoryBlockSeed,
  ): void;
  setSectionMarkdown(
    recordId: RecordId,
    section: SectionHeading,
    markdown: string,
  ): void;
  editHeaderField(
    recordId: RecordId,
    name: string,
    value: HeaderValue | undefined,
  ): void;
  nativeBytesOf(
    recordId: RecordId,
    section: SectionHeading,
    key: BlockKey,
  ): string | null;
  readCount(recordId?: RecordId, section?: SectionHeading): number;
  faultPoints(blockCount?: number): readonly string[];
  failNextPublishAt(faultPoint: string | null): void;
  onNextPublishPoint(point: string | null, action?: () => void): void;
}

export type StoredBlock = {
  key: BlockKey;
  plain: PlainBlock | null;
  appearance: ObservedAppearance;
  adapterKey: string | null;
  finding: SurfaceFinding | null;
  nativeBytes: string;
  line: number | null;
};

export type StoredSection = {
  blocks: StoredBlock[];
  findings: SurfaceFinding[];
};

export type StoredRecord = {
  readonly recordId: RecordId;
  readonly family: string;
  readonly location: NoteLocation;
  readonly title: string | null;
  headerFields: Record<string, unknown>;
  readonly sections: Map<SectionHeading, StoredSection>;
  revisionNumber: number;
};

export type HandleBinding = {
  readonly revision: SurfaceRevision;
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly stored: StoredBlock;
};

export type PreparedPlan = {
  readonly recordId: RecordId;
  readonly section: SectionHeading;
  readonly intentKey: string;
  readonly privacy: PrivacyLevel;
  readonly baseRevisionNumber: number;
  readonly edit: readonly SectionEditEntry[];
  readonly headerFields: readonly HeaderFieldWrite[];
  readonly baseHeaderFields: Readonly<Record<string, unknown>>;
  readonly targetHeaderFields: Readonly<Record<string, unknown>>;
  readonly changed: boolean;
  readonly baseBlocks: readonly StoredBlock[];
};

export const memoryFaultPoints = {
  beforeWrite: "before-write",
  afterBlock: (index: number) => `after-block-${String(index)}`,
  afterHeader: "after-header",
  afterWrite: "after-write",
} as const;

export function faultPointsFor(
  publication: SurfaceProfile["publication"],
  blockCount: number,
): readonly string[] {
  if (publication === "atomic-file") {
    return [memoryFaultPoints.beforeWrite, memoryFaultPoints.afterWrite];
  }
  const points: string[] = [memoryFaultPoints.beforeWrite];
  for (let index = 0; index < blockCount; index += 1) {
    points.push(memoryFaultPoints.afterBlock(index));
  }
  points.push(memoryFaultPoints.afterHeader);
  points.push(memoryFaultPoints.afterWrite);
  return points;
}

export const defaultMemorySurfaceProfile: SurfaceProfile = Object.freeze({
  surface: "memory",
  notes: "files",
  publication: "atomic-file",
  folding: "default",
  highestLevel: "high",
  history: "store-only",
});

export function toObservedAppearance(
  appearance: BlockAppearance,
): ObservedAppearance {
  switch (appearance.kind) {
    case "approved":
      return {
        kind: "callout",
        callout: "approved",
        titleNote: null,
        folded: true,
        hasClosingLine: false,
      };
    case "draft":
      return {
        kind: "callout",
        callout: "draft",
        titleNote: null,
        folded: false,
        hasClosingLine: false,
      };
    case "generated":
      return {
        kind: "callout",
        callout: "generated",
        titleNote: appearance.rebuiltAt,
        folded: false,
        hasClosingLine: false,
      };
    case "command":
      return {
        kind: "callout",
        callout: "command",
        titleNote: appearance.writtenOn,
        folded: false,
        hasClosingLine: false,
      };
  }
}

export function applyHeaderValue(
  target: Record<string, unknown>,
  name: string,
  value: HeaderValue | undefined,
): void {
  if (value === null || value === undefined) {
    delete target[name];
  } else if (typeof value === "string") {
    target[name] = value;
  } else {
    target[name] = [...value];
  }
}

export function appearancesEqual(
  left: ObservedAppearance,
  right: ObservedAppearance,
): boolean {
  if (left.kind !== right.kind) return false;
  if (left.kind === "plain" && right.kind === "plain") return true;
  if (left.kind === "malformed" && right.kind === "malformed") {
    return left.detail === right.detail;
  }
  if (left.kind === "callout" && right.kind === "callout") {
    return (
      left.callout === right.callout &&
      left.titleNote === right.titleNote &&
      left.folded === right.folded &&
      left.hasClosingLine === right.hasClosingLine
    );
  }
  return false;
}

function editEntryChanged(
  entry: SectionEditEntry,
  baseBlock: PrepareInput["base"]["blocks"][number],
): boolean {
  if (entry.kind === "keep") {
    return entry.block.handle !== baseBlock.handle;
  }
  const normalizedPlain = normalizePlainBlock(entry.block.plain);
  const appearance = toObservedAppearance(entry.block.appearance);
  return (
    entry.block.key !== baseBlock.key ||
    normalizedPlain !== baseBlock.plain ||
    !appearancesEqual(appearance, baseBlock.appearance)
  );
}

export function computeEditChanged(
  input: PrepareInput,
  targetHeaderFields: Readonly<Record<string, unknown>>,
): boolean {
  if (input.edit.length !== input.base.blocks.length) return true;
  for (let index = 0; index < input.edit.length; index += 1) {
    const entry = input.edit[index];
    const baseBlock = input.base.blocks[index];
    if (entry === undefined || baseBlock === undefined) return true;
    if (editEntryChanged(entry, baseBlock)) return true;
  }
  return !headerFieldsEqual(
    input.base.context.headerFields,
    targetHeaderFields,
  );
}

export function cloneStoredBlock(block: StoredBlock): StoredBlock {
  return {
    key: block.key,
    plain: block.plain,
    appearance: block.appearance,
    adapterKey: block.adapterKey,
    finding: block.finding,
    nativeBytes: block.nativeBytes,
    line: block.line,
  };
}

export function sectionSeedsToBlocks(
  sectionSeed: MemorySectionSeed,
): readonly MemoryBlockSeed[] {
  if (typeof sectionSeed === "string") {
    return parseSectionMarkdownBlocks(sectionSeed).map((block) => ({
      key: block.key,
      plain: block.plain,
      line: block.line,
    }));
  }
  return sectionSeed;
}

export function getOrCreateSection(
  record: StoredRecord,
  section: SectionHeading,
): StoredSection {
  const existing = record.sections.get(section);
  if (existing !== undefined) return existing;
  const created: StoredSection = { blocks: [], findings: [] };
  record.sections.set(section, created);
  return created;
}

export function asyncIterableFrom<Item>(
  items: readonly Item[],
): AsyncIterable<Item> {
  return {
    [Symbol.asyncIterator](): AsyncIterator<Item> {
      let index = 0;
      return {
        next(): Promise<IteratorResult<Item>> {
          if (index >= items.length) {
            return Promise.resolve({ done: true, value: undefined });
          }
          const value = items[index];
          index += 1;
          if (value === undefined) {
            return Promise.resolve({ done: true, value: undefined });
          }
          return Promise.resolve({ done: false, value });
        },
      };
    },
  };
}
