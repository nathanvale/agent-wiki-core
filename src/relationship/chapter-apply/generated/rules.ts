import {
  type BlockKey,
  type ObservedBlock,
  type PlainBlock,
  type PrivacyLevel,
  type RecordId,
  type SectionEditEntry,
  type SectionRead,
  blockKeyFromHeading,
  normalizePlainBlock,
  thirdLevelHeadingPattern,
} from "../../../note-surface/rules.ts";
import {
  type ContactSourceName,
  type StoreArrival,
  parseStoreArrival,
} from "../../../shared/generated-blocks/rules.ts";
import {
  type LocalDay,
  type TimeZoneName,
  parseLocalDay,
  parseTimeZoneName,
} from "../../../shared/local-day/rules.ts";
import type { ArchetypeCue } from "../../archetypes/table/rules.ts";
import { isGeneratedBlockHeading } from "../../draft-audit/generated/rules.ts";
import type { ParsedDraftBlock } from "../../draft-audit/parse/rules.ts";
import { generatedBlockMatch } from "../../generated-blocks/match/rules.ts";
import { buildGeneratedBlocks } from "../../generated-blocks/rules.ts";
import type { ReadThroughState } from "../../section/provenance/read-through/rules.ts";
import {
  parseBriefProvenance,
  parseChapterProvenance,
  parseComingUpProvenance,
} from "../../section/provenance/rules.ts";
import {
  isChapterHeading,
  parseChapterTitle,
} from "../../section/title/rules.ts";
import { comingUpHeading } from "../../shape/coming-up/rules.ts";
import { type WeeklyLogRow, logRowNumberOf } from "../../weekly-log/rules.ts";
import type { ChapterApplySectionPlan } from "../rules.ts";

export type ViewFinding = {
  readonly path: string;
  readonly check: "view";
  readonly kind: "view-differs" | "birthdays-unavailable";
  readonly detail: string;
};

type BuiltGeneratedBlock = {
  readonly key: BlockKey;
  readonly heading: string;
  readonly plain: PlainBlock;
  readonly fields: string;
};

type GeneratedBlockApplyState =
  | {
      readonly kind: "rebuild";
      readonly block: BuiltGeneratedBlock;
      readonly existingBlock: ObservedBlock | null;
      readonly changed: boolean;
    }
  | {
      readonly kind: "preserve-hand-edited";
      readonly blockKey: BlockKey;
      readonly existingBlock: ObservedBlock;
      readonly finding: ViewFinding | null;
    };

export type GeneratedBlocksApplyPlan = {
  readonly states: readonly GeneratedBlockApplyState[];
  readonly editEntries: readonly SectionEditEntry[];
  readonly fields: Readonly<Record<BlockKey, string>>;
  readonly headingsWritten: readonly string[];
  readonly preservedHandEditedKeys: ReadonlySet<BlockKey>;
  readonly findings: readonly ViewFinding[];
  readonly needsWrite: boolean;
};

export type FormatFindingLine = (input: {
  readonly summary: string;
  readonly noteLabel: string;
  readonly command: string;
}) => string;

type GeneratedApplyScheduledItem = {
  readonly source: string;
  readonly record: RecordId;
  readonly kind: string;
  readonly locator: string;
  readonly occurredMilliseconds: number;
};

type GeneratedApplyBirthdayRow = {
  readonly date: LocalDay;
  readonly contactSource: ContactSourceName;
};

type GeneratedApplyBirthdaysAnswer =
  | { readonly kind: "ok"; readonly rows: readonly GeneratedApplyBirthdayRow[] }
  | { readonly kind: "refused"; readonly reason: string };

const zeroArrival: StoreArrival = (() => {
  const parsed = parseStoreArrival(0);
  if (parsed === null) throw new Error("Failed to parse zero store arrival.");
  return parsed;
})();

const utcTimeZone: TimeZoneName = (() => {
  const parsed = parseTimeZoneName("UTC");
  if (parsed === null) throw new Error("Failed to parse UTC time zone.");
  return parsed;
})();

export function buildMinuteOf(now: Date): Date {
  return new Date(Math.floor(now.getTime() / 60_000) * 60_000);
}

function localMinuteOf(instant: Date, rawTimeZone: string): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: parseTimeZoneName(rawTimeZone) ?? utcTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const parts = new Map(
    formatter.formatToParts(instant).map((part) => [part.type, part.value]),
  );
  const rawHour = parts.get("hour") ?? "00";
  return `${parts.get("year") ?? "0000"}-${parts.get("month") ?? "01"}-${parts.get("day") ?? "01"}T${rawHour === "24" ? "00" : rawHour}:${parts.get("minute") ?? "00"}`;
}

function readThroughStateOf(
  weeklyLogRows: readonly WeeklyLogRow[],
  storeReadThrough: number,
): ReadThroughState {
  let latestRow: WeeklyLogRow | null = null;
  let latestNumber = -1;
  for (const row of weeklyLogRows) {
    const rowNumber = logRowNumberOf(row.id);
    if (rowNumber > latestNumber) {
      latestNumber = rowNumber;
      latestRow = row;
    }
  }
  return {
    logRow:
      latestRow === null ? { kind: "none" } : { kind: "row", id: latestRow.id },
    store: parseStoreArrival(storeReadThrough) ?? zeroArrival,
  };
}

function headingOfPlainText(plain: PlainBlock): string | null {
  const firstLine = normalizePlainBlock(plain).split("\n")[0] ?? "";
  return thirdLevelHeadingPattern.exec(firstLine)?.[1]?.trim() ?? null;
}

export function hasDraftGeneratedBlock(
  draftBlocks: readonly ParsedDraftBlock[],
  briefHeading: string,
): boolean {
  return draftBlocks.some((block) =>
    isGeneratedBlockHeading(block.heading, briefHeading),
  );
}

export function sectionWithoutGeneratedBlocks(
  section: SectionRead,
  briefHeading: string,
): SectionRead {
  const briefKey = blockKeyFromHeading(briefHeading);
  const comingUpKey = blockKeyFromHeading(comingUpHeading);
  const blocks = section.note.blocks.filter(
    (block) => block.key !== briefKey && block.key !== comingUpKey,
  );
  const unmarkedBlocks = section.note.unmarkedBlocks?.filter((block) => {
    const heading = headingOfPlainText(block.plain);
    return heading === null || !isGeneratedBlockHeading(heading, briefHeading);
  });
  return {
    ...section,
    note: {
      ...section.note,
      blocks,
      ...(unmarkedBlocks === undefined ? {} : { unmarkedBlocks }),
    },
  };
}

type ChapterWindowEntry = {
  readonly key: string;
  readonly firstLocalDate: LocalDay;
  readonly lastLocalDate: LocalDay;
};

function windowEntryFor(
  chapterKey: string,
  provenanceRaw: string | null,
  isDraft: boolean,
): ChapterWindowEntry | null {
  if (provenanceRaw === null) return null;
  const window = parseChapterProvenance(provenanceRaw, isDraft).window;
  if (window === null) return null;
  const firstLocalDate = parseLocalDay(window.firstLocalDate);
  const lastLocalDate = parseLocalDay(window.lastLocalDate);
  if (firstLocalDate === null || lastLocalDate === null) return null;
  return { key: chapterKey, firstLocalDate, lastLocalDate };
}

function collectDraftChapters(
  draftBlocks: readonly ParsedDraftBlock[],
  section: SectionRead,
  existingChapterKeys: Set<string>,
  chapterWindows: ChapterWindowEntry[],
): Set<BlockKey> {
  const draftBlockKeys = new Set<BlockKey>();
  for (const block of draftBlocks) {
    draftBlockKeys.add(block.key);
    const chapterKey = block.isChapter
      ? (block.chapterTitle?.key ?? null)
      : null;
    if (chapterKey === null) continue;
    existingChapterKeys.add(chapterKey);
    const provenanceRaw =
      block.provenanceRaw ?? section.entries.get(block.key)?.fields ?? null;
    const entry = windowEntryFor(chapterKey, provenanceRaw, false);
    if (entry !== null) chapterWindows.push(entry);
  }
  return draftBlockKeys;
}

function keptDraftChapterKeyOf(block: ObservedBlock): string | null {
  if (block.plain === null) return null;
  const heading = headingOfPlainText(block.plain);
  if (heading === null || !isChapterHeading(heading)) return null;
  const title = parseChapterTitle(heading);
  const isDraft =
    title.kind === "draft" || (title.kind === "malformed" && title.isDraft);
  return isDraft ? title.key : null;
}

function postApplyChaptersOf(input: {
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
}): {
  readonly existingChapterKeys: ReadonlySet<string>;
  readonly chapterWindows: readonly ChapterWindowEntry[];
} {
  const existingChapterKeys = new Set<string>();
  const chapterWindows: ChapterWindowEntry[] = [];
  const draftBlockKeys = collectDraftChapters(
    input.draftBlocks,
    input.section,
    existingChapterKeys,
    chapterWindows,
  );
  for (const block of input.section.note.blocks) {
    if (draftBlockKeys.has(block.key)) continue;
    const key = keptDraftChapterKeyOf(block);
    if (key === null || existingChapterKeys.has(key)) continue;
    existingChapterKeys.add(key);
    const entry = windowEntryFor(
      key,
      input.section.entries.get(block.key)?.fields ?? null,
      true,
    );
    if (entry !== null) chapterWindows.push(entry);
  }
  return { existingChapterKeys, chapterWindows };
}

function noteLabelFromSection(section: SectionRead): string {
  const title = section.note.context.headerFields["title"];
  if (typeof title === "string" && title.trim().length > 0) {
    return title.trim();
  }
  return section.note.recordId;
}

function classifyOneGeneratedBlock(input: {
  readonly blockKind: "brief" | "coming-up";
  readonly built: BuiltGeneratedBlock;
  readonly section: SectionRead;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly formatFindingLine: FormatFindingLine;
  readonly keepExistingOnBirthdaysRefusal: boolean;
}): GeneratedBlockApplyState {
  const existingBlock =
    input.section.note.blocks.find(
      (candidate) => candidate.key === input.built.key,
    ) ?? null;
  if (existingBlock === null) {
    return {
      kind: "rebuild",
      block: input.built,
      existingBlock: null,
      changed: true,
    };
  }
  const existingEntry = input.section.entries.get(existingBlock.key) ?? null;
  if (existingEntry === null) {
    return {
      kind: "preserve-hand-edited",
      blockKey: existingBlock.key,
      existingBlock,
      finding: null,
    };
  }
  if (
    existingBlock.plain === null ||
    input.sealOf(existingBlock) !== existingEntry.seal
  ) {
    return {
      kind: "preserve-hand-edited",
      blockKey: existingBlock.key,
      existingBlock,
      finding: {
        path: input.section.note.location.label,
        check: "view",
        kind: "view-differs",
        detail: input.formatFindingLine({
          summary: `${input.built.heading} changed`,
          noteLabel: noteLabelFromSection(input.section),
          command: `brief refresh --record ${input.section.note.recordId} --rescue`,
        }),
      },
    };
  }
  if (input.keepExistingOnBirthdaysRefusal) {
    return {
      kind: "rebuild",
      block: input.built,
      existingBlock,
      changed: false,
    };
  }
  const readState =
    input.blockKind === "brief"
      ? parseBriefProvenance(existingEntry.fields).readState
      : parseComingUpProvenance(existingEntry.fields).readState;
  const equal =
    readState !== null &&
    generatedBlockMatch({
      existing: { plain: existingBlock.plain, fields: existingEntry.fields },
      rebuilt: { plain: input.built.plain, fields: input.built.fields },
      ignoreBirthdays: false,
    }).equal;
  return {
    kind: "rebuild",
    block: input.built,
    existingBlock,
    changed: !equal,
  };
}

export function planGeneratedBlocksForApply(input: {
  readonly recordId: RecordId;
  readonly briefHeading: string;
  readonly roundedNow: Date;
  readonly timeZone: string;
  readonly noteLevel: PrivacyLevel;
  readonly weeklyLogRows: readonly WeeklyLogRow[];
  readonly storeReadThrough: number;
  readonly eligibleItems: readonly GeneratedApplyScheduledItem[];
  readonly scheduledSources: ReadonlySet<string>;
  readonly cues: readonly ArchetypeCue[];
  readonly draftBlocks: readonly ParsedDraftBlock[];
  readonly section: SectionRead;
  readonly birthdays: GeneratedApplyBirthdaysAnswer;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly formatFindingLine: FormatFindingLine;
}): GeneratedBlocksApplyPlan {
  const timeZone = parseTimeZoneName(input.timeZone) ?? utcTimeZone;
  const readThrough = readThroughStateOf(
    input.weeklyLogRows,
    input.storeReadThrough,
  );
  const chapters = postApplyChaptersOf({
    draftBlocks: input.draftBlocks,
    section: input.section,
  });
  const built = buildGeneratedBlocks({
    recordId: input.recordId,
    briefHeading: input.briefHeading,
    now: input.roundedNow,
    timeZone,
    noteLevel: input.noteLevel,
    allRecordRows: input.weeklyLogRows,
    eligibleItems: input.eligibleItems,
    scheduledSources: input.scheduledSources,
    cues: input.cues,
    existingChapterKeys: chapters.existingChapterKeys,
    chapterWindows: chapters.chapterWindows,
    birthdays: input.birthdays.kind === "ok" ? input.birthdays.rows : [],
    readThrough,
  });
  const briefState = classifyOneGeneratedBlock({
    blockKind: "brief",
    built: {
      key: blockKeyFromHeading(built.brief.heading),
      heading: built.brief.heading,
      plain: built.brief.plain,
      fields: built.brief.fields,
    },
    section: input.section,
    sealOf: input.sealOf,
    formatFindingLine: input.formatFindingLine,
    keepExistingOnBirthdaysRefusal: false,
  });
  const comingUpState = classifyOneGeneratedBlock({
    blockKind: "coming-up",
    built: {
      key: blockKeyFromHeading(built.comingUp.heading),
      heading: built.comingUp.heading,
      plain: built.comingUp.plain,
      fields: built.comingUp.fields,
    },
    section: input.section,
    sealOf: input.sealOf,
    formatFindingLine: input.formatFindingLine,
    keepExistingOnBirthdaysRefusal: input.birthdays.kind === "refused",
  });
  const states: readonly GeneratedBlockApplyState[] = [
    briefState,
    comingUpState,
  ];
  const rebuiltAt = localMinuteOf(input.roundedNow, input.timeZone);
  const editEntries: SectionEditEntry[] = [];
  const fields: Record<BlockKey, string> = {};
  const headingsWritten: string[] = [];
  const preservedHandEditedKeys = new Set<BlockKey>();
  const findings: ViewFinding[] = [];
  let needsWrite = false;
  for (const state of states) {
    switch (state.kind) {
      case "preserve-hand-edited":
        editEntries.push({ kind: "keep", block: state.existingBlock });
        preservedHandEditedKeys.add(state.blockKey);
        if (state.finding !== null) findings.push(state.finding);
        break;
      case "rebuild":
        if (!state.changed && state.existingBlock !== null) {
          editEntries.push({ kind: "keep", block: state.existingBlock });
        } else {
          needsWrite = true;
          editEntries.push({
            kind: "put",
            block: {
              key: state.block.key,
              plain: state.block.plain,
              appearance: { kind: "generated", rebuiltAt },
            },
          });
          fields[state.block.key] = state.block.fields;
          headingsWritten.push(state.block.heading);
        }
        break;
      default: {
        const unhandled: never = state;
        void unhandled;
      }
    }
  }
  if (input.birthdays.kind === "refused") {
    findings.push({
      path: input.section.note.location.label,
      check: "view",
      kind: "birthdays-unavailable",
      detail: `Birthdays reader failed (${input.birthdays.reason}). Repair: fix the contacts birthdays reader and run brief refresh --record ${input.recordId}.`,
    });
  }
  return {
    states,
    editEntries,
    fields,
    headingsWritten,
    preservedHandEditedKeys,
    findings,
    needsWrite,
  };
}

export function withGeneratedBlocksPlan(
  editPlan: ChapterApplySectionPlan,
  generatedPlan: GeneratedBlocksApplyPlan,
): ChapterApplySectionPlan {
  return {
    ...editPlan,
    edit: [...generatedPlan.editEntries, ...editPlan.edit],
    fields: { ...generatedPlan.fields, ...editPlan.fields },
    headingsWritten: [
      ...generatedPlan.headingsWritten,
      ...editPlan.headingsWritten,
    ],
  };
}
