import type { Family } from "../family-table/rules.ts";
import {
  type BlockKey,
  type PrivacyLevel,
  type SectionHeading,
  type SectionRead,
  blockKeyFromHeading,
} from "../note-surface/rules.ts";
import { composedArchetypeFor } from "../relationship/archetypes/composed/rules.ts";
import type {
  ArchetypeCue,
  ArchetypeTableRead,
} from "../relationship/archetypes/table/rules.ts";
import { generatedBlockMatch } from "../relationship/generated-blocks/match/rules.ts";
import { buildGeneratedBlocks } from "../relationship/generated-blocks/rules.ts";
import {
  parseBriefProvenance,
  parseComingUpProvenance,
} from "../relationship/section/provenance/rules.ts";
import type { ReadThroughState } from "../relationship/section/provenance/read-through/rules.ts";
import { parseRelationshipSection } from "../relationship/section/rules.ts";
import { comingUpHeading } from "../relationship/shape/coming-up/rules.ts";
import {
  type LogRowId,
  type WeeklyLogRow,
  logRowNumberOf,
} from "../relationship/weekly-log/rules.ts";
import type { WikiCalendar } from "../shared/calendar/rules.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  type StoreReadThroughSnapshot,
  readStoreSnapshotThrough,
} from "../shared/item-store/read-through.ts";
import {
  type LocalDay,
  type TimeZoneName,
  parseLocalDay,
} from "../shared/local-day/rules.ts";
import {
  type MatchedSectionEntries,
  sealOfBlock,
} from "../shared/section-seals.ts";
import {
  formatSectionFindingLine,
  noteLabelOf,
} from "./section-finding-line.ts";
import type { Finding } from "./rules.ts";

export type ViewCheckContext = {
  readonly timeZone: TimeZoneName;
  readonly snapshot: Extract<
    StoreReadThroughSnapshot,
    { readonly kind: "loaded" }
  >;
  readonly scheduledSources: ReadonlySet<string>;
  readonly allRows: readonly WeeklyLogRow[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
};

function isScheduledSourceDeclaration(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Reflect.get(value, "scheduled") === true
  );
}

export function readViewCheckContext(input: {
  readonly selection: ItemStoreSelection | null;
  readonly wikiRoot: string;
  readonly ingestionSources?: Readonly<Record<string, unknown>>;
  readonly calendar?: WikiCalendar;
  readonly weeklyLogRows?: readonly WeeklyLogRow[];
}): ViewCheckContext | null {
  if (
    input.selection === null ||
    input.ingestionSources === undefined ||
    input.calendar === undefined ||
    input.calendar.kind !== "declared"
  ) {
    return null;
  }
  const snapshot = readStoreSnapshotThrough({
    selection: input.selection,
    wikiRoot: input.wikiRoot,
  });
  if (snapshot.kind === "refused") return null;
  const scheduledSources = new Set<string>();
  for (const [name, declaration] of Object.entries(input.ingestionSources)) {
    if (isScheduledSourceDeclaration(declaration)) {
      scheduledSources.add(name);
    }
  }
  const allRows = input.weeklyLogRows ?? [];
  const rowsById = new Map<LogRowId, WeeklyLogRow>(
    allRows.map((row) => [row.id, row]),
  );
  return {
    timeZone: input.calendar.timeZone,
    snapshot,
    scheduledSources,
    allRows,
    rowsById,
  };
}

function generatedBlockKindOf(
  blockKey: BlockKey,
  briefKey: BlockKey,
  comingUpKey: BlockKey,
): "brief" | "coming-up" | null {
  if (blockKey === briefKey) return "brief";
  if (blockKey === comingUpKey) return "coming-up";
  return null;
}

function readStateOf(
  blockKind: "brief" | "coming-up",
  fields: string,
): ReadThroughState | null {
  const parsed =
    blockKind === "brief"
      ? parseBriefProvenance(fields)
      : parseComingUpProvenance(fields);
  return parsed.readState;
}

function extractChaptersFromSection(
  sectionRead: SectionRead,
  sectionHeading: SectionHeading,
  briefHeading: string,
): {
  readonly existingChapterKeys: ReadonlySet<string>;
  readonly chapterWindows: readonly {
    readonly key: string;
    readonly firstLocalDate: LocalDay;
    readonly lastLocalDate: LocalDay;
  }[];
} {
  const parsed = parseRelationshipSection(sectionRead, sectionHeading, {
    briefHeading,
  });
  const existingChapterKeys = new Set<string>();
  const chapterWindows: {
    readonly key: string;
    readonly firstLocalDate: LocalDay;
    readonly lastLocalDate: LocalDay;
  }[] = [];
  for (const block of parsed.blocks) {
    if (block.kind !== "chapter" || block.title.key === null) continue;
    existingChapterKeys.add(block.title.key);
    const window = block.provenance?.window ?? null;
    if (window !== null) {
      const first = parseLocalDay(window.firstLocalDate);
      const last = parseLocalDay(window.lastLocalDate);
      if (first !== null && last !== null) {
        chapterWindows.push({
          key: block.title.key,
          firstLocalDate: first,
          lastLocalDate: last,
        });
      }
    }
  }
  return { existingChapterKeys, chapterWindows };
}

function rowsThroughStateOf(
  context: ViewCheckContext,
  state: ReadThroughState,
): readonly WeeklyLogRow[] | null {
  if (state.logRow.kind === "none") return [];
  if (!context.rowsById.has(state.logRow.id)) return null;
  const maxNumber = logRowNumberOf(state.logRow.id);
  return context.allRows.filter((row) => logRowNumberOf(row.id) <= maxNumber);
}

function viewFindingFor(
  path: string,
  summary: string,
  noteLabel: string,
  command: string,
): Finding {
  return {
    path,
    check: "view",
    kind: "view-differs",
    detail: formatSectionFindingLine({ summary, noteLabel, command }),
  };
}

function evaluateMatchedGeneratedBlock(input: {
  readonly pair: MatchedSectionEntries["matched"][number];
  readonly blockKind: "brief" | "coming-up";
  readonly state: ReadThroughState;
  readonly sectionRead: SectionRead;
  readonly sectionHeading: SectionHeading;
  readonly briefHeading: string;
  readonly noteLabel: string;
  readonly command: string;
  readonly context: ViewCheckContext;
  readonly cues: readonly ArchetypeCue[];
  readonly noteLevel: PrivacyLevel;
  readonly getChapters: () => ReturnType<typeof extractChaptersFromSection>;
}): Finding | null {
  const { pair, blockKind, state, sectionRead, briefHeading, context } = input;
  const heading = blockKind === "brief" ? briefHeading : comingUpHeading;
  const path = sectionRead.note.location.label;
  if (
    pair.block.plain === null ||
    sealOfBlock(pair.block) !== pair.entry.seal
  ) {
    return viewFindingFor(
      path,
      `${heading} changed`,
      input.noteLabel,
      input.command,
    );
  }
  const rowsThrough = rowsThroughStateOf(context, state);
  if (rowsThrough === null) {
    return viewFindingFor(
      path,
      `${heading} cites a missing log row`,
      input.noteLabel,
      input.command,
    );
  }
  const storeRead = context.snapshot.itemsThrough(state.store);
  if (storeRead.kind !== "ready") return null;
  const chapters = input.getChapters();
  const built = buildGeneratedBlocks({
    recordId: sectionRead.note.recordId,
    briefHeading,
    now: new Date(pair.entry.writtenAt),
    timeZone: context.timeZone,
    noteLevel: input.noteLevel,
    allRecordRows: rowsThrough,
    eligibleItems: storeRead.items,
    scheduledSources: context.scheduledSources,
    cues: input.cues,
    existingChapterKeys: chapters.existingChapterKeys,
    chapterWindows: chapters.chapterWindows,
    readThrough: state,
  });
  const rebuilt = blockKind === "brief" ? built.brief : built.comingUp;
  const match = generatedBlockMatch({
    existing: { plain: pair.block.plain, fields: pair.entry.fields },
    rebuilt,
    ignoreBirthdays: true,
  });
  return match.equal
    ? null
    : viewFindingFor(
        path,
        `${heading} differs from its sources`,
        input.noteLabel,
        input.command,
      );
}

function composedArchetypeSettings(input: {
  readonly sectionRead: SectionRead;
  readonly family: Family | null;
  readonly archetypeTable: ArchetypeTableRead | undefined;
}): {
  readonly cues: readonly ArchetypeCue[];
  readonly noteLevel: PrivacyLevel;
} {
  if (input.archetypeTable?.kind !== "valid") {
    return { cues: [], noteLevel: "normal" };
  }
  const composed = composedArchetypeFor({
    headerFields: input.sectionRead.note.context.headerFields,
    family: input.family,
    table: input.archetypeTable.table,
    path: input.sectionRead.note.location.label,
  });
  if (composed.kind !== "composed") {
    return { cues: [], noteLevel: "normal" };
  }
  return {
    cues: composed.composed.cues,
    noteLevel: composed.composed.privacyLevel,
  };
}

function collectMissingGeneratedFindings(input: {
  readonly missing: MatchedSectionEntries["missing"];
  readonly briefKey: BlockKey;
  readonly comingUpKey: BlockKey;
  readonly briefHeading: string;
  readonly path: string;
  readonly noteLabel: string;
  readonly command: string;
  readonly handled: Set<BlockKey>;
}): readonly Finding[] {
  const findings: Finding[] = [];
  for (const entry of input.missing) {
    const blockKind = generatedBlockKindOf(
      entry.blockKey,
      input.briefKey,
      input.comingUpKey,
    );
    if (blockKind === null || readStateOf(blockKind, entry.fields) === null) {
      continue;
    }
    input.handled.add(entry.blockKey);
    const heading =
      blockKind === "brief" ? input.briefHeading : comingUpHeading;
    findings.push(
      viewFindingFor(
        input.path,
        `${heading} is missing`,
        input.noteLabel,
        input.command,
      ),
    );
  }
  return findings;
}

function collectMatchedGeneratedFindings(input: {
  readonly matched: MatchedSectionEntries["matched"];
  readonly briefKey: BlockKey;
  readonly comingUpKey: BlockKey;
  readonly sectionRead: SectionRead;
  readonly sectionHeading: SectionHeading;
  readonly briefHeading: string;
  readonly noteLabel: string;
  readonly command: string;
  readonly context: ViewCheckContext;
  readonly cues: readonly ArchetypeCue[];
  readonly noteLevel: PrivacyLevel;
  readonly handled: Set<BlockKey>;
}): readonly Finding[] {
  let chapters: ReturnType<typeof extractChaptersFromSection> | null = null;
  const getChapters = (): ReturnType<typeof extractChaptersFromSection> => {
    chapters ??= extractChaptersFromSection(
      input.sectionRead,
      input.sectionHeading,
      input.briefHeading,
    );
    return chapters;
  };
  const findings: Finding[] = [];
  for (const pair of input.matched) {
    const blockKind = generatedBlockKindOf(
      pair.entry.blockKey,
      input.briefKey,
      input.comingUpKey,
    );
    if (blockKind === null) continue;
    const state = readStateOf(blockKind, pair.entry.fields);
    if (state === null) continue;
    input.handled.add(pair.entry.blockKey);
    const finding = evaluateMatchedGeneratedBlock({
      pair,
      blockKind,
      state,
      sectionRead: input.sectionRead,
      sectionHeading: input.sectionHeading,
      briefHeading: input.briefHeading,
      noteLabel: input.noteLabel,
      command: input.command,
      context: input.context,
      cues: input.cues,
      noteLevel: input.noteLevel,
      getChapters,
    });
    if (finding !== null) findings.push(finding);
  }
  return findings;
}

export function viewFindingsForRecord(input: {
  readonly sectionRead: SectionRead;
  readonly sectionHeading: SectionHeading;
  readonly matched: MatchedSectionEntries;
  readonly briefHeading: string;
  readonly family: Family | null;
  readonly archetypeTable: ArchetypeTableRead | undefined;
  readonly context: ViewCheckContext;
}): {
  readonly findings: readonly Finding[];
  readonly handledGeneratedBlockKeys: ReadonlySet<BlockKey>;
} {
  const briefKey = blockKeyFromHeading(input.briefHeading);
  const comingUpKey = blockKeyFromHeading(comingUpHeading);
  const noteLabel = noteLabelOf(input.sectionRead.note);
  const command = `brief refresh --record ${input.sectionRead.note.recordId} --rescue`;
  const handled = new Set<BlockKey>();
  const { cues, noteLevel } = composedArchetypeSettings({
    sectionRead: input.sectionRead,
    family: input.family,
    archetypeTable: input.archetypeTable,
  });
  const missingFindings = collectMissingGeneratedFindings({
    missing: input.matched.missing,
    briefKey,
    comingUpKey,
    briefHeading: input.briefHeading,
    path: input.sectionRead.note.location.label,
    noteLabel,
    command,
    handled,
  });
  const matchedFindings = collectMatchedGeneratedFindings({
    matched: input.matched.matched,
    briefKey,
    comingUpKey,
    sectionRead: input.sectionRead,
    sectionHeading: input.sectionHeading,
    briefHeading: input.briefHeading,
    noteLabel,
    command,
    context: input.context,
    cues,
    noteLevel,
    handled,
  });
  return {
    findings: [...missingFindings, ...matchedFindings],
    handledGeneratedBlockKeys: handled,
  };
}
