import {
  type BlockKey,
  type ObservedBlock,
  type PlainBlock,
  type PrivacyLevel,
  type RecordId,
  type SectionEditEntry,
  type SectionRead,
  blockKeyFromHeading,
} from "../../../note-surface/rules.ts";
import {
  type StoreArrival,
  parseStoreArrival,
} from "../../../shared/generated-blocks/rules.ts";
import {
  type TimeZoneName,
  parseTimeZoneName,
} from "../../../shared/local-day/rules.ts";
import type { ArchetypeCue } from "../../archetypes/table/rules.ts";
import { isGeneratedBlockHeading } from "../../draft-audit/generated/rules.ts";
import type { ParsedDraftBlock } from "../../draft-audit/parse/rules.ts";
import { generatedBlockMatch } from "../../generated-blocks/match/rules.ts";
import {
  type BirthdaysReadOutcome,
  buildGeneratedBlocks,
} from "../../generated-blocks/rules.ts";
import type { ReadThroughState } from "../../section/provenance/read-through/rules.ts";
import { generatedBlockReadStateOf } from "../../section/provenance/read-state/rules.ts";
import { withoutUnmarkedBlocks } from "../../section/unmarked/rules.ts";
import { comingUpHeading } from "../../shape/coming-up/rules.ts";
import { type WeeklyLogRow, logRowNumberOf } from "../../weekly-log/rules.ts";
import type { ChapterApplySectionPlan } from "../rules.ts";
import { chapterLinksOf } from "./chapter-links/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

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

export type GeneratedBlockApplyState =
  | {
      readonly kind: "rebuild";
      readonly blockKind: "brief" | "coming-up";
      readonly block: BuiltGeneratedBlock;
      readonly existingBlock: ObservedBlock | null;
      readonly changed: boolean;
    }
  | {
      readonly kind: "preserve-hand-edited";
      readonly blockKey: BlockKey;
      readonly block: BuiltGeneratedBlock;
      readonly existingBlock: ObservedBlock;
      readonly finding: ViewFinding | null;
    }
  | {
      readonly kind: "preserve-unmarked";
      readonly blockKey: BlockKey;
    }
  | {
      readonly kind: "leave-missing-before-unmarked";
      readonly blockKey: BlockKey;
    };

export type GeneratedBlocksApplyPlan = {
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
    if (rowNumber !== null && rowNumber > latestNumber) {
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
  const keys = generatedBlockKeysOf(briefHeading);
  const blocks = section.note.blocks.filter((block) => !keys.has(block.key));
  return withoutUnmarkedBlocks(
    { ...section, note: { ...section.note, blocks } },
    keys,
  ).section;
}

export function generatedBlockKeysOf(
  briefHeading: string,
): ReadonlySet<BlockKey> {
  return new Set([
    blockKeyFromHeading(briefHeading),
    blockKeyFromHeading(comingUpHeading),
  ]);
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
  readonly unmarkedKeys: ReadonlySet<BlockKey>;
  readonly precedesUnmarkedBlock: boolean;
}): GeneratedBlockApplyState {
  const existingBlock =
    input.section.note.blocks.find(
      (candidate) => candidate.key === input.built.key,
    ) ?? null;
  if (existingBlock === null && input.unmarkedKeys.has(input.built.key)) {
    return { kind: "preserve-unmarked", blockKey: input.built.key };
  }
  if (existingBlock === null && input.precedesUnmarkedBlock) {
    return { kind: "leave-missing-before-unmarked", blockKey: input.built.key };
  }
  if (existingBlock === null) {
    return {
      kind: "rebuild",
      blockKind: input.blockKind,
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
      block: input.built,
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
      block: input.built,
      existingBlock,
      finding: {
        path: input.section.note.location.label,
        check: "view",
        kind: "view-differs",
        detail: input.formatFindingLine({
          summary: `${input.built.heading} changed`,
          noteLabel: noteLabelFromSection(input.section),
          command: `brief refresh --wiki <root> --record ${input.section.note.recordId} --rescue`,
        }),
      },
    };
  }
  if (input.keepExistingOnBirthdaysRefusal) {
    return {
      kind: "rebuild",
      blockKind: input.blockKind,
      block: input.built,
      existingBlock,
      changed: false,
    };
  }
  const readState = generatedBlockReadStateOf(
    input.blockKind,
    existingEntry.fields,
  );
  const equal =
    readState !== null &&
    generatedBlockMatch({
      existing: { plain: existingBlock.plain, fields: existingEntry.fields },
      rebuilt: { plain: input.built.plain, fields: input.built.fields },
      ignoreBirthdays: false,
    }).equal;
  return {
    kind: "rebuild",
    blockKind: input.blockKind,
    block: input.built,
    existingBlock,
    changed: !equal,
  };
}

export type GeneratedBlockStatesInput = {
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
  readonly birthdays: BirthdaysReadOutcome;
  readonly sealOf: (block: ObservedBlock) => string | null;
  readonly formatFindingLine: FormatFindingLine;
};

export function generatedBlockStatesFor(input: GeneratedBlockStatesInput): {
  readonly states: readonly GeneratedBlockApplyState[];
  readonly rebuiltAt: string;
} {
  const timeZone = parseTimeZoneName(input.timeZone) ?? utcTimeZone;
  const readThrough = readThroughStateOf(
    input.weeklyLogRows,
    input.storeReadThrough,
  );
  const chapters = chapterLinksOf({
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
  const unmarkedKeys = withoutUnmarkedBlocks(
    input.section,
    generatedBlockKeysOf(input.briefHeading),
  ).matchedKeys;
  const comingUpKey = blockKeyFromHeading(built.comingUp.heading);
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
    unmarkedKeys,
    precedesUnmarkedBlock: unmarkedKeys.has(comingUpKey),
  });
  const comingUpState = classifyOneGeneratedBlock({
    blockKind: "coming-up",
    built: {
      key: comingUpKey,
      heading: built.comingUp.heading,
      plain: built.comingUp.plain,
      fields: built.comingUp.fields,
    },
    section: input.section,
    sealOf: input.sealOf,
    formatFindingLine: input.formatFindingLine,
    keepExistingOnBirthdaysRefusal: input.birthdays.kind === "refused",
    unmarkedKeys,
    precedesUnmarkedBlock: false,
  });
  const states: readonly GeneratedBlockApplyState[] = [
    briefState,
    comingUpState,
  ];
  return {
    states,
    rebuiltAt: localMinuteOf(input.roundedNow, input.timeZone),
  };
}

export function planGeneratedBlocksForApply(
  input: GeneratedBlockStatesInput,
): GeneratedBlocksApplyPlan {
  const { states, rebuiltAt } = generatedBlockStatesFor(input);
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
      case "preserve-unmarked":
      case "leave-missing-before-unmarked":
        preservedHandEditedKeys.add(state.blockKey);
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
      detail: refusalLine({
        problem: `${input.birthdays.reason} Coming up was left without fresh birthday rows.`,
        repair: `fix the contacts birthdays reader, then run brief refresh --wiki <root> --record ${input.recordId}.`,
      }),
    });
  }
  return {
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
