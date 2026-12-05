import {
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../note-surface/rules.ts";
import type {
  BlockKey,
  HeaderFieldWrite,
  ObservedBlock,
  PlainBlock,
  SectionEditEntry,
  SectionRead,
} from "../../note-surface/rules.ts";
import type { ParsedDraftBlock } from "../draft-audit/parse/rules.ts";
import { orderKeptDraftChapters } from "../draft-audit/section/rules.ts";
import { parseChapterProvenance } from "../section/provenance/rules.ts";
import { isChapterHeading, parseChapterTitle } from "../section/title/rules.ts";
import { chapterRepairPlainLines } from "./repair/rules.ts";

export type ChapterApplySectionPlan = {
  readonly edit: readonly SectionEditEntry[];
  readonly fields: Readonly<Record<BlockKey, string>>;
  readonly headerFields: readonly HeaderFieldWrite[];
  readonly headingsWritten: readonly string[];
  readonly chapterKey: string | null;
  readonly newChapterBlockKey: BlockKey | null;
  readonly newChapterPlain: PlainBlock | null;
};

function blockHeadingOf(block: ObservedBlock): string | null {
  if (block.plain === null) return null;
  const line = normalizePlainBlock(block.plain).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(line)?.[1]?.trim() ?? null;
}

function isDraftChapterHeading(heading: string): boolean {
  const title = parseChapterTitle(heading);
  return (
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft)
  );
}

function isApprovedChapterBlock(
  block: ObservedBlock,
  section: SectionRead,
): {
  readonly isApproved: boolean;
  readonly chapterKey: string | null;
} {
  const heading = blockHeadingOf(block);
  if (heading === null || !isChapterHeading(heading)) {
    return { isApproved: false, chapterKey: null };
  }
  const title = parseChapterTitle(heading);
  if (title.kind === "draft" || (title.kind === "malformed" && title.isDraft)) {
    return { isApproved: false, chapterKey: title.key };
  }
  const entry = section.entries.get(block.key) ?? null;
  const approved =
    entry === null || parseChapterProvenance(entry.fields, false).approved;
  return { isApproved: approved, chapterKey: title.key };
}

function newestDraftApprovedChapter(draftBlocks: readonly ParsedDraftBlock[]): {
  readonly chapterKey: string;
  readonly approvedDate: string | null;
} | null {
  for (const block of draftBlocks) {
    if (!block.isChapter || block.chapterTitle?.kind !== "approved") continue;
    const parsed =
      block.provenanceRaw === null
        ? null
        : parseChapterProvenance(block.provenanceRaw, false);
    return {
      chapterKey: block.chapterTitle.key,
      approvedDate: parsed?.approvedDate ?? null,
    };
  }
  return null;
}

function singleBlockMatchesNote(
  draftBlock: ParsedDraftBlock,
  noteBlock: ObservedBlock,
  section: SectionRead,
  sealOf: (block: ObservedBlock) => string | null,
): boolean {
  if (noteBlock.plain === null || noteBlock.key !== draftBlock.key) {
    return false;
  }
  if (normalizePlainBlock(noteBlock.plain) !== draftBlock.plain) return false;
  const entry = section.entries.get(noteBlock.key);
  if (entry === undefined) return false;
  if (
    draftBlock.provenanceRaw !== null &&
    entry.fields !== draftBlock.provenanceRaw
  ) {
    return false;
  }
  return sealOf(noteBlock) === entry.seal;
}

function headersMatchDraft(
  draftBlocks: readonly ParsedDraftBlock[],
  draftSummary: string | null,
  headerFields: Readonly<Record<string, unknown>>,
  declaredHeaderKeys: ReadonlySet<string> | null,
): boolean {
  if (draftSummary !== null && headerFields["summary"] !== draftSummary) {
    return false;
  }
  const newest = newestDraftApprovedChapter(draftBlocks);
  if (newest === null) return true;
  const expectsField = (name: string) =>
    declaredHeaderKeys === null || declaredHeaderKeys.has(name);
  if (
    expectsField("last_chapter") &&
    headerFields["last_chapter"] !== newest.chapterKey
  ) {
    return false;
  }
  if (
    newest.approvedDate !== null &&
    expectsField("updated") &&
    headerFields["updated"] !== newest.approvedDate
  ) {
    return false;
  }
  return true;
}

export function isDraftLanded(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly unmarkedDraftCount: number;
  readonly draftSummary: string | null;
  readonly section: SectionRead;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly hasAnySealFinding: boolean;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): boolean {
  if (
    input.hasAnySealFinding ||
    input.unmarkedDraftCount > 0 ||
    (input.section.note.unmarkedBlocks?.length ?? 0) > 0
  ) {
    return false;
  }
  const noteBlocks = input.section.note.blocks;
  if (input.draftBlocks.length !== noteBlocks.length) return false;
  for (let index = 0; index < input.draftBlocks.length; index += 1) {
    const draftBlock = input.draftBlocks[index];
    const noteBlock = noteBlocks[index];
    if (
      draftBlock === undefined ||
      noteBlock === undefined ||
      !singleBlockMatchesNote(
        draftBlock,
        noteBlock,
        input.section,
        input.sealOf,
      )
    ) {
      return false;
    }
  }
  return headersMatchDraft(
    input.draftBlocks,
    input.draftSummary,
    input.section.note.context.headerFields,
    input.declaredHeaderKeys,
  );
}

function findMatchingNoteApprovedChapter(
  draftBlock: ParsedDraftBlock,
  noteBlocks: readonly ObservedBlock[],
  section: SectionRead,
  claimed: ReadonlySet<BlockKey>,
  draftBlockKeys: ReadonlySet<BlockKey>,
): ObservedBlock | null {
  const draftKey = draftBlock.chapterTitle?.key ?? null;
  for (const block of noteBlocks) {
    if (claimed.has(block.key)) continue;
    const info = isApprovedChapterBlock(block, section);
    if (!info.isApproved) continue;
    if (block.key === draftBlock.key) return block;
    if (
      draftKey !== null &&
      !draftBlockKeys.has(block.key) &&
      info.chapterKey === draftKey
    ) {
      return block;
    }
  }
  return null;
}

function headerWritesForClosing(input: {
  readonly draftSummary: string | null;
  readonly chapterKey: string | null;
  readonly approvalDay: string | null;
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly existingHeaderFields: Readonly<Record<string, unknown>>;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): readonly HeaderFieldWrite[] {
  const writes: HeaderFieldWrite[] = [];
  if (input.draftSummary !== null) {
    writes.push({ name: "summary", value: input.draftSummary });
  }
  const canWrite = (name: string) =>
    input.declaredHeaderKeys === null || input.declaredHeaderKeys.has(name);
  const existing = input.existingHeaderFields;
  const newest = newestDraftApprovedChapter(input.draftBlocks);
  const newestKey = newest?.chapterKey ?? null;
  const targetChapterKey =
    input.chapterKey ??
    (newestKey !== null && existing["last_chapter"] !== newestKey
      ? newestKey
      : null);
  if (targetChapterKey !== null && canWrite("last_chapter")) {
    writes.push({ name: "last_chapter", value: targetChapterKey });
  }
  const newestDay = newest?.approvedDate ?? null;
  const targetApprovalDay =
    input.approvalDay ??
    (newestDay !== null && existing["updated"] !== newestDay
      ? newestDay
      : null);
  if (targetApprovalDay !== null && canWrite("updated")) {
    writes.push({ name: "updated", value: targetApprovalDay });
  }
  return writes;
}

type EditAccumulator = {
  readonly edit: SectionEditEntry[];
  readonly fields: Record<BlockKey, string>;
  readonly headingsWritten: string[];
  readonly claimedKeys: Set<BlockKey>;
  readonly draftBlockKeys: ReadonlySet<BlockKey>;
  readonly noteBlocksByKey: ReadonlyMap<BlockKey, ObservedBlock>;
  chapterKey: string | null;
  newChapterBlockKey: BlockKey | null;
  newChapterPlain: PlainBlock | null;
  approvalDay: string | null;
};

function applyDraftChapterBlock(
  draftBlock: ParsedDraftBlock,
  section: SectionRead,
  today: string,
  acc: EditAccumulator,
): void {
  const matched = findMatchingNoteApprovedChapter(
    draftBlock,
    section.note.blocks,
    section,
    acc.claimedKeys,
    acc.draftBlockKeys,
  );
  if (matched !== null) {
    acc.claimedKeys.add(matched.key);
    acc.edit.push({ kind: "keep", block: matched });
    return;
  }
  if (
    draftBlock.provenanceRaw === null &&
    (section.note.unmarkedBlocks ?? []).some(
      (block) => normalizePlainBlock(block.plain) === draftBlock.plain,
    )
  ) {
    return;
  }
  acc.claimedKeys.add(draftBlock.key);
  acc.edit.push({
    kind: "put",
    block: {
      key: draftBlock.key,
      plain: draftBlock.plain,
      appearance: { kind: "approved", folded: true },
    },
  });
  acc.fields[draftBlock.key] = draftBlock.provenanceRaw ?? "";
  acc.headingsWritten.push(draftBlock.heading);
  acc.chapterKey = draftBlock.chapterTitle?.key ?? null;
  acc.newChapterBlockKey = draftBlock.key;
  acc.newChapterPlain = draftBlock.plain;
  const parsedProvenance =
    draftBlock.provenanceRaw === null
      ? null
      : parseChapterProvenance(draftBlock.provenanceRaw, false);
  acc.approvalDay = parsedProvenance?.approvedDate ?? today;
}

function canKeepExistingOtherBlock(
  draftBlock: ParsedDraftBlock,
  existing: ObservedBlock,
  section: SectionRead,
  sealOf: (block: ObservedBlock) => string | null,
  claimedKeys: ReadonlySet<BlockKey>,
): boolean {
  if (claimedKeys.has(existing.key)) return false;
  if (
    existing.plain === null ||
    normalizePlainBlock(existing.plain) !== draftBlock.plain
  ) {
    return false;
  }
  const entry = section.entries.get(existing.key);
  if (entry === undefined) return draftBlock.provenanceRaw === null;
  if (sealOf(existing) !== entry.seal) return false;
  return (
    draftBlock.provenanceRaw === null ||
    draftBlock.provenanceRaw === entry.fields
  );
}

function applyDraftOtherBlock(
  draftBlock: ParsedDraftBlock,
  section: SectionRead,
  today: string,
  sealOf: (block: ObservedBlock) => string | null,
  acc: EditAccumulator,
): void {
  const existing = acc.noteBlocksByKey.get(draftBlock.key);
  if (
    existing !== undefined &&
    canKeepExistingOtherBlock(
      draftBlock,
      existing,
      section,
      sealOf,
      acc.claimedKeys,
    )
  ) {
    acc.claimedKeys.add(existing.key);
    acc.edit.push({ kind: "keep", block: existing });
    return;
  }
  acc.claimedKeys.add(draftBlock.key);
  acc.edit.push({
    kind: "put",
    block: {
      key: draftBlock.key,
      plain: draftBlock.plain,
      appearance: { kind: "command", writtenOn: today },
    },
  });
  acc.fields[draftBlock.key] =
    draftBlock.provenanceRaw ?? "claim evidence none";
  acc.headingsWritten.push(draftBlock.heading);
}

function unreplacedDraftChapterEdits(
  noteBlocks: readonly ObservedBlock[],
  acc: EditAccumulator,
): readonly SectionEditEntry[] {
  const kept: SectionEditEntry[] = [];
  for (const block of noteBlocks) {
    if (acc.claimedKeys.has(block.key)) continue;
    const heading = blockHeadingOf(block);
    if (
      heading === null ||
      !isChapterHeading(heading) ||
      !isDraftChapterHeading(heading)
    ) {
      continue;
    }
    const title = parseChapterTitle(heading);
    if (acc.chapterKey !== null && title.key === acc.chapterKey) continue;
    acc.claimedKeys.add(block.key);
    kept.push({ kind: "keep", block });
  }
  return kept;
}

export function planChapterApplySection(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly draftSummary: string | null;
  readonly section: SectionRead;
  readonly today: string;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly declaredHeaderKeys: ReadonlySet<string> | null;
}): ChapterApplySectionPlan {
  const acc: EditAccumulator = {
    edit: [],
    fields: {},
    headingsWritten: [],
    claimedKeys: new Set<BlockKey>(),
    draftBlockKeys: new Set(input.draftBlocks.map((block) => block.key)),
    noteBlocksByKey: new Map<BlockKey, ObservedBlock>(
      input.section.note.blocks.map((block) => [block.key, block]),
    ),
    chapterKey: null,
    newChapterBlockKey: null,
    newChapterPlain: null,
    approvalDay: null,
  };

  for (const draftBlock of input.draftBlocks) {
    if (draftBlock.isChapter && !isDraftChapterHeading(draftBlock.heading)) {
      applyDraftChapterBlock(draftBlock, input.section, input.today, acc);
    } else {
      applyDraftOtherBlock(
        draftBlock,
        input.section,
        input.today,
        input.sealOf,
        acc,
      );
    }
  }
  const edit = orderKeptDraftChapters(
    acc.edit,
    unreplacedDraftChapterEdits(input.section.note.blocks, acc),
    (entry) => entry.block.plain,
  );

  const headerFields = headerWritesForClosing({
    draftSummary: input.draftSummary,
    chapterKey: acc.chapterKey,
    approvalDay: acc.approvalDay,
    draftBlocks: input.draftBlocks,
    existingHeaderFields: input.section.note.context.headerFields,
    declaredHeaderKeys: input.declaredHeaderKeys,
  });

  return {
    edit,
    fields: acc.fields,
    headerFields,
    headingsWritten: acc.headingsWritten,
    chapterKey: acc.chapterKey,
    newChapterBlockKey: acc.newChapterBlockKey,
    newChapterPlain: acc.newChapterPlain,
  };
}

function readStringField(
  record: ReadonlyMap<string, unknown>,
  key: string,
): string | null {
  const field = record.get(key);
  return typeof field === "string" ? field : null;
}

function writtenPlainLines(
  record: ReadonlyMap<string, unknown>,
): readonly string[] {
  const rawHeadings = record.get("headingsWritten");
  const lines = Array.isArray(rawHeadings)
    ? rawHeadings.flatMap((h) =>
        typeof h === "string" ? [`  written: ${h}`] : [],
      )
    : [];
  const chapterKey = readStringField(record, "chapterKey");
  const location = readStringField(record, "location") ?? "note";
  return [
    ...lines,
    chapterKey === null
      ? `Location: ${location}`
      : `Chapter: ${chapterKey} (${location})`,
  ];
}

function findingPlainLines(findings: readonly unknown[]): readonly string[] {
  return findings.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return [];
    }
    const finding = new Map<string, unknown>(Object.entries(entry));
    const kind = readStringField(finding, "kind");
    const detail = readStringField(finding, "detail");
    const line = finding.get("line");
    if (kind === null || detail === null) return [];
    const prefix = typeof line === "number" ? `  line ${String(line)}` : " ";
    return [`${prefix} (${kind}): ${detail}`];
  });
}

export function chapterApplyPlainLines(envelope: {
  readonly result: { readonly data: unknown };
}): readonly string[] {
  const data = envelope.result.data;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return [];
  }
  const record = new Map<string, unknown>(Object.entries(data));
  const status = record.get("status");
  if (status === "unchanged") {
    return [
      `No changes written (${readStringField(record, "location") ?? "note"}).`,
    ];
  }
  if (status === "written") return writtenPlainLines(record);
  if (status === "repaired") return chapterRepairPlainLines(record);
  const findings = record.get("findings");
  return Array.isArray(findings) ? findingPlainLines(findings) : [];
}
