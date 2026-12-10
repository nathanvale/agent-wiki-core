import type { Family } from "../family-table/rules.ts";
import {
  type BlockKey,
  type PrivacyLevel,
  type SectionHeading,
  type SectionRead,
  blockKeyFromHeading,
} from "../note-surface/rules.ts";
import { composedArchetypeFor } from "../relationship/archetypes/composed/rules.ts";
import { selectRecordArchetypes } from "../relationship/archetypes/selection/rules.ts";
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
import type { StoreArrival } from "../shared/generated-blocks/rules.ts";
import type { ItemStoreSelection } from "../shared/item-store/identity.ts";
import {
  type StoreReadThroughOutcome,
  readStoreItemsThrough,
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
import type { WeeklyLogReadState } from "./weekly-log-check.ts";

export type ViewCheckContext = {
  readonly timeZone: TimeZoneName;
  readonly selection: ItemStoreSelection;
  readonly wikiRoot: string;
  readonly storeReadsByArrival: Map<StoreArrival, StoreReadThroughOutcome>;
  readonly scheduledSources: ReadonlySet<string>;
  readonly allRows: readonly WeeklyLogRow[];
  readonly rowsById: ReadonlyMap<LogRowId, WeeklyLogRow>;
  readonly weeklyLogReadState: WeeklyLogReadState;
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
  readonly weeklyLogReadState?: WeeklyLogReadState;
}): ViewCheckContext | null {
  if (
    input.selection === null ||
    input.ingestionSources === undefined ||
    input.calendar === undefined ||
    input.calendar.kind !== "declared"
  ) {
    return null;
  }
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
    selection: input.selection,
    wikiRoot: input.wikiRoot,
    storeReadsByArrival: new Map<StoreArrival, StoreReadThroughOutcome>(),
    scheduledSources,
    allRows,
    rowsById,
    weeklyLogReadState: input.weeklyLogReadState ?? "ok",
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

type RowsThroughOutcome =
  | { readonly kind: "rows"; readonly rows: readonly WeeklyLogRow[] }
  | { readonly kind: "missing" }
  | { readonly kind: "skip" };

function rowsThroughStateOf(
  context: ViewCheckContext,
  state: ReadThroughState,
): RowsThroughOutcome {
  if (context.weeklyLogReadState === "unreadable") return { kind: "skip" };
  if (state.logRow.kind === "none") return { kind: "rows", rows: [] };
  if (!context.rowsById.has(state.logRow.id)) {
    return context.weeklyLogReadState === "invalid"
      ? { kind: "skip" }
      : { kind: "missing" };
  }
  const maxNumber = logRowNumberOf(state.logRow.id);
  return {
    kind: "rows",
    rows: context.allRows.filter((row) => logRowNumberOf(row.id) <= maxNumber),
  };
}

function storeItemsThrough(
  context: ViewCheckContext,
  maxArrival: StoreArrival,
): StoreReadThroughOutcome {
  const cached = context.storeReadsByArrival.get(maxArrival);
  if (cached !== undefined) return cached;
  const outcome = readStoreItemsThrough({
    selection: context.selection,
    wikiRoot: context.wikiRoot,
    maxArrival,
  });
  context.storeReadsByArrival.set(maxArrival, outcome);
  return outcome;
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

type ComposedArchetypeSettings = {
  readonly cues: readonly ArchetypeCue[];
  readonly noteLevel: PrivacyLevel;
};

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
  readonly archetypeSettings: ComposedArchetypeSettings | null;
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
  if (input.archetypeSettings === null) return null;
  const rowsOutcome = rowsThroughStateOf(context, state);
  if (rowsOutcome.kind === "skip") return null;
  if (rowsOutcome.kind === "missing") {
    return viewFindingFor(
      path,
      `${heading} cites a missing log row`,
      input.noteLabel,
      input.command,
    );
  }
  const storeRead = storeItemsThrough(context, state.store);
  if (storeRead.kind !== "ready") return null;
  const writtenDate = new Date(pair.entry.writtenAt);
  if (Number.isNaN(writtenDate.getTime())) {
    return viewFindingFor(
      path,
      `${heading} has an invalid write time`,
      input.noteLabel,
      input.command,
    );
  }
  const chapters = input.getChapters();
  const built = buildGeneratedBlocks({
    recordId: sectionRead.note.recordId,
    briefHeading,
    now: writtenDate,
    timeZone: context.timeZone,
    noteLevel: input.archetypeSettings.noteLevel,
    allRecordRows: rowsOutcome.rows,
    eligibleItems: storeRead.items,
    scheduledSources: context.scheduledSources,
    cues: input.archetypeSettings.cues,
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
}): ComposedArchetypeSettings | null {
  if (
    input.archetypeTable === undefined ||
    input.archetypeTable.kind === "invalid"
  ) {
    return null;
  }
  if (input.archetypeTable.kind === "absent") {
    const selection = selectRecordArchetypes({
      headerFields: input.sectionRead.note.context.headerFields,
      family: input.family,
      table: null,
      path: input.sectionRead.note.location.label,
    });
    return selection.kind === "none" ? { cues: [], noteLevel: "normal" } : null;
  }
  const composed = composedArchetypeFor({
    headerFields: input.sectionRead.note.context.headerFields,
    family: input.family,
    table: input.archetypeTable.table,
    path: input.sectionRead.note.location.label,
  });
  if (composed.kind !== "composed") return null;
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
  readonly archetypeSettings: ComposedArchetypeSettings | null;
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
      archetypeSettings: input.archetypeSettings,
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
  const command = `brief refresh --wiki <root> --record ${input.sectionRead.note.recordId} --rescue`;
  const handled = new Set<BlockKey>();
  const archetypeSettings = composedArchetypeSettings({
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
    archetypeSettings,
    handled,
  });
  return {
    findings: [...missingFindings, ...matchedFindings],
    handledGeneratedBlockKeys: handled,
  };
}
