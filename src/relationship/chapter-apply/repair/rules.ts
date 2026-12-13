import {
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../note-surface/rules.ts";
import { textOrder } from "../../../shared/text/rules.ts";
import type {
  BlockKey,
  NativeBlockHandle,
  ObservedBlock,
  PlainBlock,
  SectionEditEntry,
  SectionRead,
} from "../../../note-surface/rules.ts";
import { parseChapterProvenance } from "../../section/provenance/rules.ts";
import {
  chapterKeyOf,
  isChapterHeading,
  parseChapterTitle,
} from "../../section/title/rules.ts";

export type RepairApprovedEntry = {
  readonly blockKey: BlockKey;
  readonly seal: string;
  readonly fields: string;
  readonly plainText: PlainBlock;
};

export type RepairMatchedApproved = {
  readonly block: ObservedBlock;
  readonly entry: RepairApprovedEntry;
};

export type ChapterRepairSummary = {
  readonly chapterKey: string;
  readonly blockKey: BlockKey;
  readonly noteOnlyLines: readonly string[];
};

export type ChapterRepairSectionPlan = {
  readonly edit: readonly SectionEditEntry[];
  readonly fields: Readonly<Record<BlockKey, string>>;
  readonly repairApprovedKeys: readonly BlockKey[];
  readonly repairedChapters: readonly ChapterRepairSummary[];
};

type ChapterSortKey = {
  readonly chapterKey: string;
  readonly lastLocalDate: string;
  readonly firstLocalDate: string;
  readonly blockKey: BlockKey;
};

type PendingRepairedChapter = {
  readonly summary: ChapterRepairSummary;
  readonly sortKey: ChapterSortKey;
};

function headingFromPlain(plain: PlainBlock | null): string | null {
  if (plain === null) return null;
  const line = normalizePlainBlock(plain).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(line)?.[1]?.trim() ?? null;
}

function isApprovedChapterPlain(plain: PlainBlock | null): boolean {
  const heading = headingFromPlain(plain);
  if (heading === null || !isChapterHeading(heading)) return false;
  const title = parseChapterTitle(heading);
  return !(
    title.kind === "draft" ||
    (title.kind === "malformed" && title.isDraft)
  );
}

function chapterSortKeyOf(
  blockKey: BlockKey,
  provenanceFields: string | null,
): ChapterSortKey {
  const parsed =
    provenanceFields === null
      ? null
      : parseChapterProvenance(provenanceFields, false);
  return {
    chapterKey: chapterKeyOf(blockKey) ?? "",
    lastLocalDate: parsed?.window?.lastLocalDate ?? "",
    firstLocalDate: parsed?.window?.firstLocalDate ?? "",
    blockKey,
  };
}

function compareChapterNewestFirst(
  left: ChapterSortKey,
  right: ChapterSortKey,
): number {
  if (left.chapterKey !== right.chapterKey) {
    return textOrder(right.chapterKey, left.chapterKey);
  }
  if (left.lastLocalDate !== right.lastLocalDate) {
    return textOrder(right.lastLocalDate, left.lastLocalDate);
  }
  if (left.firstLocalDate !== right.firstLocalDate) {
    return textOrder(right.firstLocalDate, left.firstLocalDate);
  }
  return textOrder(right.blockKey, left.blockKey);
}

export function noteOnlyLinesBetween(
  block: ObservedBlock,
  keptPlain: PlainBlock,
): readonly string[] {
  const keptCounts = new Map<string, number>();
  for (const line of keptPlain.split("\n")) {
    if (line.trim() === "") continue;
    keptCounts.set(line, (keptCounts.get(line) ?? 0) + 1);
  }
  const sourceText =
    block.plain !== null
      ? normalizePlainBlock(block.plain)
      : normalizePlainBlock(block.sealedText);
  const noteOnly: string[] = [];
  for (const line of sourceText.split("\n")) {
    if (line.trim() === "") continue;
    const remaining = keptCounts.get(line) ?? 0;
    if (remaining > 0) {
      keptCounts.set(line, remaining - 1);
      continue;
    }
    noteOnly.push(line);
  }
  return noteOnly;
}

function provenanceFieldsForEditEntry(
  entry: SectionEditEntry,
  section: SectionRead,
  fields: Readonly<Record<BlockKey, string>>,
): string | null {
  const key = entry.block.key;
  if (Object.hasOwn(fields, key)) return fields[key] ?? null;
  return section.entries.get(key)?.fields ?? null;
}

function insertionIndexForMissingChapter(
  edit: readonly SectionEditEntry[],
  missingSortKey: ChapterSortKey,
  section: SectionRead,
  fields: Readonly<Record<BlockKey, string>>,
): number {
  for (let index = 0; index < edit.length; index += 1) {
    const existing = edit[index];
    if (existing === undefined || !isApprovedChapterPlain(existing.block.plain))
      continue;
    const existingSortKey = chapterSortKeyOf(
      existing.block.key,
      provenanceFieldsForEditEntry(existing, section, fields),
    );
    if (compareChapterNewestFirst(missingSortKey, existingSortKey) < 0) {
      return index;
    }
  }
  return edit.length;
}

export function planChapterRepairSection(input: {
  readonly section: SectionRead;
  readonly approvedMatched: readonly RepairMatchedApproved[];
  readonly approvedMissing: readonly RepairApprovedEntry[];
  readonly sealOf: (block: ObservedBlock) => string | null;
}): ChapterRepairSectionPlan | null {
  const brokenMatched = input.approvedMatched.filter(
    (pair) => input.sealOf(pair.block) !== pair.entry.seal,
  );
  if (brokenMatched.length === 0 && input.approvedMissing.length === 0) {
    return null;
  }

  const brokenByHandle = new Map<NativeBlockHandle, RepairMatchedApproved>(
    brokenMatched.map((pair) => [pair.block.handle, pair]),
  );
  const edit: SectionEditEntry[] = [];
  const fields: Record<BlockKey, string> = {};
  const repairApprovedKeys: BlockKey[] = [];
  const repaired: PendingRepairedChapter[] = [];

  for (const block of input.section.note.blocks) {
    const broken = brokenByHandle.get(block.handle);
    if (broken === undefined) {
      edit.push({ kind: "keep", block });
      continue;
    }
    const keptPlain = normalizePlainBlock(broken.entry.plainText);
    edit.push({
      kind: "put",
      block: {
        key: broken.entry.blockKey,
        plain: keptPlain,
        appearance: { kind: "approved", folded: true },
      },
    });
    fields[broken.entry.blockKey] = broken.entry.fields;
    repairApprovedKeys.push(broken.entry.blockKey);
    repaired.push({
      summary: {
        chapterKey:
          chapterKeyOf(broken.entry.blockKey) ?? broken.entry.blockKey,
        blockKey: broken.entry.blockKey,
        noteOnlyLines: noteOnlyLinesBetween(broken.block, keptPlain),
      },
      sortKey: chapterSortKeyOf(broken.entry.blockKey, broken.entry.fields),
    });
  }

  const missingSorted = input.approvedMissing
    .map((entry) => ({
      entry,
      sortKey: chapterSortKeyOf(entry.blockKey, entry.fields),
    }))
    .toSorted((left, right) =>
      compareChapterNewestFirst(left.sortKey, right.sortKey),
    );

  for (const { entry, sortKey } of missingSorted) {
    const keptPlain = normalizePlainBlock(entry.plainText);
    const putEntry: SectionEditEntry = {
      kind: "put",
      block: {
        key: entry.blockKey,
        plain: keptPlain,
        appearance: { kind: "approved", folded: true },
      },
    };
    const at = insertionIndexForMissingChapter(
      edit,
      sortKey,
      input.section,
      fields,
    );
    edit.splice(at, 0, putEntry);
    fields[entry.blockKey] = entry.fields;
    repairApprovedKeys.push(entry.blockKey);
    repaired.push({
      summary: {
        chapterKey: chapterKeyOf(entry.blockKey) ?? entry.blockKey,
        blockKey: entry.blockKey,
        noteOnlyLines: [],
      },
      sortKey,
    });
  }

  const repairedChapters = repaired
    .toSorted((left, right) =>
      compareChapterNewestFirst(left.sortKey, right.sortKey),
    )
    .map((item) => item.summary);

  return {
    edit,
    fields,
    repairApprovedKeys,
    repairedChapters,
  };
}

function repairedChapterPlainLines(
  chapters: readonly unknown[],
): readonly string[] {
  const lines: string[] = [];
  for (const item of chapters) {
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      continue;
    }
    const entry = new Map<string, unknown>(Object.entries(item));
    const key = entry.get("chapterKey");
    if (typeof key === "string") {
      lines.push(`  repaired: ${key}`);
    }
    const noteOnly = entry.get("noteOnlyLines");
    if (Array.isArray(noteOnly)) {
      for (const line of noteOnly) {
        if (typeof line === "string") {
          lines.push(`    note line not in kept text: ${line}`);
        }
      }
    }
  }
  return lines;
}

export function chapterRepairPlainLines(
  record: ReadonlyMap<string, unknown>,
): readonly string[] {
  const rawLocation = record.get("location");
  const location = typeof rawLocation === "string" ? rawLocation : "note";
  const rawChapters = record.get("repairedChapters");
  const chapterLines = Array.isArray(rawChapters)
    ? repairedChapterPlainLines(rawChapters)
    : [];
  return [...chapterLines, `Location: ${location}`];
}
