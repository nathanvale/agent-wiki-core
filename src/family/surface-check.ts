import type { Family, FamilyTable } from "../family-table/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  NoteSurfaceFactory,
  ObservedBlock,
  RecordId,
  RecordListEntry,
  SectionHeading,
} from "../note-surface/rules.ts";
import {
  readAllSectionStoreState,
  resolveOptionalItemStore,
} from "../shared/item-store/blocks.ts";
import type {
  AllSectionStoreState,
  StoredBlockEntry,
  StoredPendingPublication,
} from "../shared/item-store/blocks.ts";
import { settleFor, entriesAfterSettle } from "../shared/section-settle.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import {
  matchLiveBlocksToEntries,
  sealOfBlock,
} from "../shared/section-seals.ts";
import type { MatchedBlockEntry } from "../shared/section-seals.ts";
import type { Finding } from "./rules.ts";
import { checkSurfaceRecordHeader } from "./surface-header-check.ts";

export type SurfaceCheckOptions = {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly ingestion?: { readonly families: readonly string[] };
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

type SurfaceCheckOutcome =
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
  | { readonly kind: "refused"; readonly message: string };

type RemoteSurfaceCheckOutcome =
  | {
      readonly kind: "ok";
      readonly notes: number;
      readonly findings: readonly Finding[];
    }
  | { readonly kind: "refused"; readonly message: string };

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

function sealFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
  missing: readonly StoredBlockEntry[],
): Finding[] {
  const findings: Finding[] = [];
  for (const pair of matched) {
    if (sealOfBlock(pair.block) === pair.entry.seal) continue;
    const heading = headingFromBlock(pair.block);
    const writtenDay = writtenTimeParts(pair.entry.writtenAt).day;
    const repair =
      pair.entry.plainText === null
        ? `Repair: put back what the command wrote, or remove the block and its markers by hand, then run \`${pair.entry.route}\` with the text you intend.`
        : "Repair: put back what the command wrote. Its approved text is kept in its block entry, and a command does not write it back.";
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-broken",
      detail: `Block "${heading}" in section "${note.section}" (written ${writtenDay}) no longer matches its seal, so its text is the owner's and \`${pair.entry.route}\` refuses to replace or leave it out. ${repair}`,
    });
  }
  for (const entry of missing) {
    const writtenDay = writtenTimeParts(entry.writtenAt).day;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-missing",
      detail: `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}) is missing from the section. ${entry.plainText === null ? `Repair: run \`${entry.route}\` with the text you intend.` : "Its approved text is kept in its block entry, and a command does not write it back."}`,
    });
  }
  return findings;
}

function surfaceFindingsForSection(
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

type StoreSectionIndex = {
  readonly entriesBySection: ReadonlyMap<string, readonly StoredBlockEntry[]>;
  readonly pendingBySection: ReadonlyMap<string, StoredPendingPublication>;
  readonly sectionsByRecord: ReadonlyMap<RecordId, ReadonlySet<SectionHeading>>;
};

function sectionKey(recordId: RecordId, section: SectionHeading): string {
  return `${recordId}\0${section}`;
}

function indexStoreState(state: AllSectionStoreState): StoreSectionIndex {
  const entriesBySection = new Map<string, StoredBlockEntry[]>();
  const pendingBySection = new Map<string, StoredPendingPublication>();
  const sectionsByRecord = new Map<RecordId, Set<SectionHeading>>();

  const trackSection = (recordId: RecordId, section: SectionHeading): void => {
    const sections = sectionsByRecord.get(recordId) ?? new Set();
    sections.add(section);
    sectionsByRecord.set(recordId, sections);
  };

  for (const entry of state.entries) {
    const key = sectionKey(entry.recordId, entry.section);
    const list = entriesBySection.get(key) ?? [];
    list.push(entry);
    entriesBySection.set(key, list);
    trackSection(entry.recordId, entry.section);
  }
  for (const pending of state.pendingPublications) {
    pendingBySection.set(
      sectionKey(pending.recordId, pending.section),
      pending,
    );
    trackSection(pending.recordId, pending.section);
  }
  return { entriesBySection, pendingBySection, sectionsByRecord };
}

function loadStoreIndex(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
):
  | { readonly kind: "ok"; readonly index: StoreSectionIndex }
  | { readonly kind: "refused"; readonly message: string } {
  const empty: StoreSectionIndex = {
    entriesBySection: new Map(),
    pendingBySection: new Map(),
    sectionsByRecord: new Map(),
  };
  if (options.ingestion === undefined) {
    return { kind: "ok", index: empty };
  }
  const resolved = resolveOptionalItemStore(
    cli,
    options.environment ?? {},
    wikiRoot,
    false,
  );
  if (resolved.kind === "refused") {
    return { kind: "refused", message: resolved.message };
  }
  if (resolved.kind === "none") {
    return { kind: "ok", index: empty };
  }
  const storeOutcome = readAllSectionStoreState(resolved.selection);
  if (storeOutcome.kind === "refused") {
    return { kind: "refused", message: storeOutcome.message };
  }
  if (storeOutcome.kind === "missing") {
    return { kind: "ok", index: empty };
  }
  return { kind: "ok", index: indexStoreState(storeOutcome.value) };
}

function sectionsForRecord(
  recordId: RecordId,
  index: StoreSectionIndex,
  commandOwnedSections: readonly SectionHeading[],
): readonly SectionHeading[] {
  const sections = new Set<SectionHeading>();
  for (const section of index.sectionsByRecord.get(recordId) ?? []) {
    sections.add(section);
  }
  for (const section of commandOwnedSections) {
    sections.add(section);
  }
  return [...sections];
}

async function checkRecordSections(
  surface: NoteSurface,
  recordId: RecordId,
  sections: readonly SectionHeading[],
  index: StoreSectionIndex,
  commandOwnedSet: ReadonlySet<SectionHeading>,
): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly firstNote: NoteRead | null;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const findings: Finding[] = [];
  let firstNote: NoteRead | null = null;
  for (const section of sections) {
    const readOutcome = await surface.read(recordId, section);
    if (readOutcome.kind === "refused") {
      return {
        kind: "refused",
        message: surfaceRefusalMessage(readOutcome.fault),
      };
    }
    firstNote ??= readOutcome.note;
    const key = sectionKey(recordId, section);
    const decision = await settleFor(
      surface,
      index.pendingBySection.get(key) ?? null,
    );
    const matched = matchLiveBlocksToEntries(
      readOutcome.note.blocks,
      entriesAfterSettle(index.entriesBySection.get(key) ?? [], decision),
    );
    findings.push(
      ...sealFindingsForSection(
        readOutcome.note,
        matched.matched,
        matched.missing,
      ),
    );
    if (commandOwnedSet.has(section)) {
      findings.push(
        ...surfaceFindingsForSection(readOutcome.note, matched.matched),
      );
    }
  }
  return { kind: "ok", findings, firstNote };
}

function findingForRefusedListEntry(
  entry: Extract<RecordListEntry, { readonly kind: "refused" }>,
):
  | { readonly kind: "finding"; readonly finding: Finding }
  | { readonly kind: "refused"; readonly message: string } {
  if (entry.recordId !== null && entry.fault.kind === "ambiguous-record") {
    return {
      kind: "finding",
      finding: {
        path: entry.recordId,
        check: "surface",
        kind: "record-shared",
        detail: entry.fault.repair,
      },
    };
  }
  return {
    kind: "refused",
    message: surfaceRefusalMessage(entry.fault),
  };
}

type SurfaceWalkConfig = {
  readonly surface: NoteSurface;
  readonly storeIndex: StoreSectionIndex;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly onRecord?: (
    entry: Extract<RecordListEntry, { readonly kind: "record" }>,
    firstNote: NoteRead | null,
  ) => Promise<
    | { readonly kind: "ok"; readonly findings: readonly Finding[] }
    | { readonly kind: "refused"; readonly message: string }
  >;
};

async function walkSurfaceRecords(
  config: SurfaceWalkConfig,
): Promise<RemoteSurfaceCheckOutcome> {
  const commandOwnedSet = new Set<SectionHeading>(config.commandOwnedSections);
  const findings: Finding[] = [];
  let notes = 0;

  for await (const entry of config.surface.list()) {
    if (entry.kind === "refused") {
      const outcome = findingForRefusedListEntry(entry);
      if (outcome.kind === "refused") {
        return outcome;
      }
      findings.push(outcome.finding);
      continue;
    }
    notes += 1;
    const sections = sectionsForRecord(
      entry.recordId,
      config.storeIndex,
      config.commandOwnedSections,
    );
    const sectionOutcome = await checkRecordSections(
      config.surface,
      entry.recordId,
      sections,
      config.storeIndex,
      commandOwnedSet,
    );
    if (sectionOutcome.kind === "refused") {
      return sectionOutcome;
    }
    findings.push(...sectionOutcome.findings);
    if (config.onRecord !== undefined) {
      const extraOutcome = await config.onRecord(
        entry,
        sectionOutcome.firstNote,
      );
      if (extraOutcome.kind === "refused") {
        return extraOutcome;
      }
      findings.push(...extraOutcome.findings);
    }
  }

  return { kind: "ok", notes, findings };
}

export async function surfaceCheckFindings(
  cli: string,
  wikiRoot: string,
  options: SurfaceCheckOptions,
): Promise<SurfaceCheckOutcome> {
  if (options.ingestion === undefined || options.noteSurface === undefined) {
    return { kind: "ok", findings: [] };
  }
  const store = loadStoreIndex(cli, wikiRoot, options);
  if (store.kind === "refused") {
    return store;
  }
  const commandOwnedSections = options.commandOwnedSections ?? [];
  if (
    store.index.sectionsByRecord.size === 0 &&
    commandOwnedSections.length === 0
  ) {
    return { kind: "ok", findings: [] };
  }
  const surface = options.noteSurface({
    wikiRoot,
    families: options.ingestion.families,
  });
  const outcome = await walkSurfaceRecords({
    surface,
    storeIndex: store.index,
    commandOwnedSections,
  });
  if (outcome.kind === "refused") {
    return outcome;
  }
  return { kind: "ok", findings: outcome.findings };
}

export async function surfaceRecordsCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  archetypeTable: ArchetypeExtrasTable | null,
  options: SurfaceCheckOptions,
): Promise<RemoteSurfaceCheckOutcome> {
  if (options.noteSurface === undefined) {
    return { kind: "ok", notes: 0, findings: [] };
  }
  const store = loadStoreIndex(cli, wikiRoot, options);
  if (store.kind === "refused") {
    return store;
  }
  const families =
    options.ingestion !== undefined
      ? options.ingestion.families
      : table.families.map((entry) => entry.family);
  const familiesByName = new Map<string, Family>(
    table.families.map((entry) => [entry.family, entry]),
  );
  const reservedFamilies = new Set<string>(
    Object.values(table.reservedFamilies),
  );
  const surface = options.noteSurface({ wikiRoot, families });
  return walkSurfaceRecords({
    surface,
    storeIndex: store.index,
    commandOwnedSections: options.commandOwnedSections ?? [],
    onRecord: (entry, firstNote) =>
      checkSurfaceRecordHeader({
        surface,
        entry,
        familiesByName,
        reservedFamilies,
        archetypeTable,
        firstNote,
      }),
  });
}
