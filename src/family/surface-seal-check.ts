import type { Family, FamilyTable } from "../family-table/rules.ts";
import type {
  BlockKey,
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  ObservedBlock,
  RecordId,
  SectionHeading,
} from "../note-surface/rules.ts";
import { selectRecordArchetypes } from "../relationship/archetypes/selection/rules.ts";
import { archetypeSectionsForNote } from "../relationship/archetypes/sections/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import { briefHeadingContextFor } from "../relationship/brief-headings/rules.ts";
import type { RelationshipRules } from "../relationship/rules.ts";
import { chapterKeyOf } from "../relationship/section/title/rules.ts";
import type { WeeklyLogRowRecords } from "../relationship/weekly-log/rules.ts";
import type {
  StoredBlockEntry,
  StoredPendingPublication,
} from "../shared/item-store/blocks.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  matchLiveBlocksToEntries,
  sealOfBlock,
} from "../shared/section-seals.ts";
import type { MatchedBlockEntry } from "../shared/section-seals.ts";
import { entriesAfterSettle, settleFor } from "../shared/section-settle.ts";
import {
  formatSectionFindingLine,
  noteLabelOf,
} from "./section-finding-line.ts";
import type { Finding } from "./rules.ts";

type SealFinding = {
  readonly path: string;
  readonly check: "seal";
  readonly kind: "seal-broken" | "seal-missing";
  readonly detail: string;
};

export type StoreSectionIndex = {
  readonly entriesBySection: ReadonlyMap<string, readonly StoredBlockEntry[]>;
  readonly pendingBySection: ReadonlyMap<string, StoredPendingPublication>;
  readonly sectionsByRecord: ReadonlyMap<RecordId, ReadonlySet<SectionHeading>>;
};

export function sectionKey(
  recordId: RecordId,
  section: SectionHeading,
): string {
  return `${recordId}\0${section}`;
}

const shortMonths = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;
const monthAlternation = shortMonths.join("|");
const obsidianGeneratedTitleNotePattern = new RegExp(
  `^rebuilt nightly, last (\\d{1,2} (?:${monthAlternation}) \\d{1,2}:\\d{2} (?:am|pm))$`,
);
const isoDateTimeWithOffsetPattern =
  /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})\b/;
const isoDateTimePattern = /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})\b/;
const isoDatePattern = /\b(\d{4}-\d{2}-\d{2})\b/;

function writtenTimeParts(
  writtenAt: string,
  timeZone = "UTC",
): {
  readonly day: string;
  readonly minute: string;
  readonly obsidianGenerated: string | null;
} {
  const parsed = Date.parse(writtenAt);
  if (Number.isNaN(parsed)) {
    return {
      day: writtenAt.slice(0, 10),
      minute: writtenAt.slice(0, 16),
      obsidianGenerated: null,
    };
  }
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  const values = new Map<string, string>();
  for (const part of formatter.formatToParts(new Date(parsed))) {
    values.set(part.type, part.value);
  }
  const year = values.get("year") ?? "0000";
  const monthText = values.get("month") ?? "01";
  const dayText = values.get("day") ?? "01";
  const hourText = values.get("hour") ?? "00";
  const minuteText = values.get("minute") ?? "00";
  const monthNumber = Number.parseInt(monthText, 10);
  const dayNumber = Number.parseInt(dayText, 10);
  const hourNumber = Number.parseInt(hourText, 10);
  const monthShort = shortMonths[monthNumber - 1] ?? null;
  const period = hourNumber >= 12 ? "pm" : "am";
  const hour12 = hourNumber % 12 === 0 ? 12 : hourNumber % 12;
  const obsidianGenerated =
    monthShort === null
      ? null
      : `rebuilt nightly, last ${String(dayNumber)} ${monthShort} ${String(hour12)}:${minuteText} ${period}`;
  return {
    day: `${year}-${monthText}-${dayText}`,
    minute: `${year}-${monthText}-${dayText}T${hourText}:${minuteText}`,
    obsidianGenerated,
  };
}

function effectiveCalloutKind(
  callout: string,
  titleNote: string | null,
): "command" | "generated" | null {
  if (callout === "command" || callout === "generated") return callout;
  if (
    callout === "info" &&
    titleNote !== null &&
    obsidianGeneratedTitleNotePattern.test(titleNote)
  ) {
    return "generated";
  }
  return null;
}

function titleNoteMatchesWrittenAt(
  callout: "command" | "generated",
  titleNote: string | null,
  writtenAt: string,
  timeZone = "UTC",
): boolean {
  if (titleNote === null) return false;
  const expected = writtenTimeParts(writtenAt, timeZone);
  if (
    callout === "generated" &&
    expected.obsidianGenerated !== null &&
    titleNote === expected.obsidianGenerated
  ) {
    return true;
  }
  const withOffset = isoDateTimeWithOffsetPattern.exec(titleNote);
  if (withOffset !== null) {
    const parsed = Date.parse(withOffset[0]);
    if (Number.isNaN(parsed)) return false;
    return (
      writtenTimeParts(new Date(parsed).toISOString(), timeZone).minute ===
      expected.minute
    );
  }
  const dateTime = isoDateTimePattern.exec(titleNote);
  if (
    dateTime !== null &&
    dateTime[1] !== undefined &&
    dateTime[2] !== undefined
  ) {
    return `${dateTime[1]}T${dateTime[2]}` === expected.minute;
  }
  if (callout === "generated") return false;
  const dateOnly = isoDatePattern.exec(titleNote);
  if (dateOnly !== null && dateOnly[1] !== undefined) {
    return dateOnly[1] === expected.day;
  }
  return false;
}

function headingFromBlock(block: ObservedBlock): string {
  if (block.plain === null) return block.key;
  const firstLine = block.plain.split("\n")[0]?.trim() ?? "";
  if (firstLine.startsWith("### ")) return firstLine.slice(4).trim();
  return firstLine === "" ? block.key : firstLine;
}

function brokenSealDetail(note: NoteRead, pair: MatchedBlockEntry): string {
  const heading = headingFromBlock(pair.block);
  const noteLabel = noteLabelOf(note);
  if (pair.entry.route === "chapter apply") {
    if (pair.entry.plainText !== null) {
      const chapterKey =
        chapterKeyOf(pair.entry.blockKey) ?? pair.entry.blockKey;
      return formatSectionFindingLine({
        summary: `Chapter ${chapterKey} changed after approval`,
        noteLabel,
        command: "chapter apply --repair",
      });
    }
    return formatSectionFindingLine({
      summary: `${heading} changed`,
      noteLabel,
      command: "chapter apply --draft <path>",
    });
  }
  return formatSectionFindingLine({
    summary: `${heading} changed`,
    noteLabel,
    command: pair.entry.route,
  });
}

function missingSealDetail(note: NoteRead, entry: StoredBlockEntry): string {
  const noteLabel = noteLabelOf(note);
  if (entry.route === "chapter apply") {
    if (entry.plainText !== null) {
      const chapterKey = chapterKeyOf(entry.blockKey) ?? entry.blockKey;
      return formatSectionFindingLine({
        summary: `Chapter ${chapterKey} is missing after approval`,
        noteLabel,
        command: "chapter apply --repair",
      });
    }
    return formatSectionFindingLine({
      summary: `${entry.blockKey} is missing`,
      noteLabel,
      command: "chapter apply --draft <path>",
    });
  }
  return formatSectionFindingLine({
    summary: `${entry.blockKey} is missing`,
    noteLabel,
    command: entry.route,
  });
}

export function sealFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
  missing: readonly StoredBlockEntry[],
  options?: { readonly skipGeneratedBlockKeys?: ReadonlySet<BlockKey> },
): readonly SealFinding[] {
  const skip = options?.skipGeneratedBlockKeys;
  const findings: SealFinding[] = [];
  for (const pair of matched) {
    if (skip?.has(pair.entry.blockKey) === true) continue;
    if (sealOfBlock(pair.block) === pair.entry.seal) continue;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-broken",
      detail: brokenSealDetail(note, pair),
    });
  }
  for (const entry of missing) {
    if (skip?.has(entry.blockKey) === true) continue;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-missing",
      detail: missingSealDetail(note, entry),
    });
  }
  return findings;
}

export function surfaceFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
  timeZone = "UTC",
): Finding[] {
  const findings: Finding[] = note.findings.map((finding) => ({
    path: note.location.label,
    check: "surface",
    kind: finding.kind,
    detail: finding.detail,
  }));
  for (const pair of matched) {
    const appearance = pair.block.appearance;
    if (appearance.kind !== "callout") continue;
    const calloutKind = effectiveCalloutKind(
      appearance.callout,
      appearance.titleNote,
    );
    if (calloutKind === null) continue;
    if (
      titleNoteMatchesWrittenAt(
        calloutKind,
        appearance.titleNote,
        pair.entry.writtenAt,
        timeZone,
      )
    )
      continue;
    const titleNoteLabel = appearance.titleNote ?? "(missing)";
    findings.push({
      path: note.location.label,
      check: "surface",
      kind: "presentation",
      detail: `Block "${pair.block.key}" in section "${note.section}" has title note "${titleNoteLabel}" but its block entry was written at ${pair.entry.writtenAt}. Repair: run \`${pair.entry.route}\` with the text you intend.`,
    });
  }
  return findings;
}

export function relationshipRuntimeOptionsOf(input: {
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly logRowRecords: WeeklyLogRowRecords | undefined;
  readonly archetypeTable: ArchetypeTableRead | undefined;
  readonly family: Family | null;
  readonly briefHeading?: string;
}) {
  const { headerFields, logRowRecords, archetypeTable, family, briefHeading } =
    input;
  const archetypeSections = archetypeSectionsForNote(
    headerFields,
    archetypeTable,
    family,
  );
  const selectionWhenInvalid =
    archetypeTable?.kind === "invalid"
      ? selectRecordArchetypes({ headerFields, family, table: null })
      : null;
  const archetypeTableInvalid =
    selectionWhenInvalid?.kind === "malformed" &&
    selectionWhenInvalid.findings.some(
      (finding) => finding.check === "archetype",
    );
  return {
    ...(logRowRecords === undefined ? {} : { logRowRecords }),
    ...(archetypeSections.length === 0 ? {} : { archetypeSections }),
    ...(archetypeTableInvalid ? { archetypeTableInvalid: true } : {}),
    ...(briefHeading === undefined ? {} : { briefHeading }),
  };
}

export async function walkRelationshipOnlyFamilies(input: {
  readonly noteSurface: NoteSurfaceFactory;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly families: readonly string[];
  readonly sectionHeading: SectionHeading;
  readonly rules: RelationshipRules;
  readonly storeIndex: StoreSectionIndex;
  readonly logRowRecords?: WeeklyLogRowRecords;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly briefHeadings?: Readonly<Record<string, string>>;
}): Promise<
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
  | { readonly kind: "refused"; readonly message: string }
> {
  if (input.families.length === 0) return { kind: "ok", findings: [] };
  const allowedFamilies = new Set(input.families);
  const familiesByName = new Map<string, Family>(
    input.table.families.map((entry) => [entry.family, entry]),
  );
  const surface = input.noteSurface({
    wikiRoot: input.wikiRoot,
    families: input.families,
  });
  const findings: Finding[] = [];
  for await (const entry of surface.list()) {
    if (entry.kind === "refused") {
      if (entry.recordId !== null && entry.fault.kind === "ambiguous-record") {
        continue;
      }
      return { kind: "refused", message: surfaceRefusalMessage(entry.fault) };
    }
    if (!allowedFamilies.has(entry.family)) continue;
    const readOutcome = await surface.read(
      entry.recordId,
      input.sectionHeading,
    );
    if (readOutcome.kind === "refused") {
      return {
        kind: "refused",
        message: surfaceRefusalMessage(readOutcome.fault),
      };
    }
    const key = sectionKey(entry.recordId, input.sectionHeading);
    const decision = await settleFor(
      surface,
      input.storeIndex.pendingBySection.get(key) ?? null,
    );
    const matched = matchLiveBlocksToEntries(
      readOutcome.note.blocks,
      entriesAfterSettle(
        input.storeIndex.entriesBySection.get(key) ?? [],
        decision,
      ),
    );
    const { activeHeading } = briefHeadingContextFor({
      briefHeadings: input.briefHeadings,
      familyName: entry.family,
    });
    const runtimeOptions = relationshipRuntimeOptionsOf({
      headerFields: readOutcome.note.context.headerFields,
      logRowRecords: input.logRowRecords,
      archetypeTable: input.archetypeTable,
      family: familiesByName.get(entry.family) ?? null,
      briefHeading: activeHeading,
    });
    findings.push(
      ...input
        .rules(
          {
            note: readOutcome.note,
            entries: matched.entriesByKey,
            leftNote: matched.leftNote,
            pending: null,
          },
          runtimeOptions,
        )
        .map((finding) => ({ ...finding, check: "relationship" as const })),
    );
  }
  return { kind: "ok", findings };
}

export function familyNoteSurface(input: {
  readonly noteSurface: NoteSurfaceFactory;
  readonly wikiRoot: string;
  readonly table: FamilyTable;
  readonly enabledFamilies?: readonly string[];
}): NoteSurface {
  const families =
    input.enabledFamilies ?? input.table.families.map((entry) => entry.family);
  return input.noteSurface({ wikiRoot: input.wikiRoot, families });
}
