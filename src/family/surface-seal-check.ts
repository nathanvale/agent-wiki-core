import type { Family, FamilyTable } from "../family-table/rules.ts";
import type {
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
import type { Finding } from "./rules.ts";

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

const isoDateTimeWithOffsetPattern =
  /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})\b/;
const isoDateTimePattern = /\b(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})\b/;
const isoDatePattern = /\b(\d{4}-\d{2}-\d{2})\b/;

function writtenTimeParts(writtenAt: string): {
  readonly day: string;
  readonly minute: string;
} {
  const parsed = Date.parse(writtenAt);
  const iso = Number.isNaN(parsed) ? writtenAt : new Date(parsed).toISOString();
  return {
    day: iso.slice(0, 10),
    minute: iso.slice(0, 16),
  };
}

function titleNoteMatchesWrittenAt(
  callout: "command" | "generated",
  titleNote: string | null,
  writtenAt: string,
): boolean {
  if (titleNote === null) return false;
  const expected = writtenTimeParts(writtenAt);
  const withOffset = isoDateTimeWithOffsetPattern.exec(titleNote);
  if (withOffset !== null) {
    const parsed = Date.parse(withOffset[0]);
    if (Number.isNaN(parsed)) return false;
    return new Date(parsed).toISOString().slice(0, 16) === expected.minute;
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
  return firstLine === "" ? block.key : firstLine;
}

function brokenSealDetail(note: NoteRead, pair: MatchedBlockEntry): string {
  const heading = headingFromBlock(pair.block);
  const writtenDay = writtenTimeParts(pair.entry.writtenAt).day;
  if (pair.entry.route === "chapter apply") {
    if (pair.entry.plainText !== null) {
      const chapterKey =
        chapterKeyOf(pair.entry.blockKey) ?? pair.entry.blockKey;
      return `Block "${heading}" in section "${note.section}" (written ${writtenDay}): chapter ${chapterKey} changed after approval. Repair: run \`chapter apply --repair\` to restore the approved chapter.`;
    }
    return `Block "${heading}" in section "${note.section}" (written ${writtenDay}) no longer matches its seal. Repair: run \`chapter apply --draft <path>\` with a draft that holds the text you intend.`;
  }
  const repair =
    pair.entry.plainText === null
      ? `Repair: put back what the command wrote, or remove the block and its markers by hand, then run \`${pair.entry.route}\` with the text you intend.`
      : "Repair: put back what the command wrote. Its approved text is kept in its block entry, and a command does not write it back.";
  return `Block "${heading}" in section "${note.section}" (written ${writtenDay}) no longer matches its seal, so its text is the owner's and \`${pair.entry.route}\` refuses to replace or leave it out. ${repair}`;
}

function missingSealDetail(note: NoteRead, entry: StoredBlockEntry): string {
  const writtenDay = writtenTimeParts(entry.writtenAt).day;
  if (entry.route === "chapter apply") {
    if (entry.plainText !== null) {
      const chapterKey = chapterKeyOf(entry.blockKey) ?? entry.blockKey;
      return `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}): chapter ${chapterKey} is missing after approval. Repair: run \`chapter apply --repair\` to restore the approved chapter.`;
    }
    return `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}) is missing from the section. Repair: run \`chapter apply --draft <path>\` with a draft that holds the text you intend.`;
  }
  const repair =
    entry.plainText === null
      ? `Repair: run \`${entry.route}\` with the text you intend.`
      : "Repair: put back what the command wrote. Its approved text is kept in its block entry, and a command does not write it back.";
  return `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}) is missing from the section. ${repair}`;
}

export function sealFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
  missing: readonly StoredBlockEntry[],
): Finding[] {
  const findings: Finding[] = [];
  for (const pair of matched) {
    if (sealOfBlock(pair.block) === pair.entry.seal) continue;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-broken",
      detail: brokenSealDetail(note, pair),
    });
  }
  for (const entry of missing) {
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
    if (appearance.callout !== "command" && appearance.callout !== "generated")
      continue;
    if (
      titleNoteMatchesWrittenAt(
        appearance.callout,
        appearance.titleNote,
        pair.entry.writtenAt,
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
