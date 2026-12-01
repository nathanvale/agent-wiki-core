import type { FamilyTable } from "../family-table/rules.ts";
import type {
  NoteRead,
  NoteSurfaceFactory,
  ObservedBlock,
  PendingPublication,
  RecordId,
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
import { routeFromCommandIdentity } from "../shared/pending-publication-codec.ts";
import { settleSectionRead } from "../shared/pending-publication.ts";
import { sealForPlainBlock } from "../shared/section-seals.ts";
import type { MatchedBlockEntry } from "../shared/section-seals.ts";
import type { Finding } from "./rules.ts";

export type SurfaceCheckOptions = {
  readonly environment?: Readonly<Record<string, string | undefined>>;
  readonly ingestion?: unknown;
  readonly noteSurface?: NoteSurfaceFactory;
  readonly commandOwnedSections?: readonly SectionHeading[];
};

export type SurfaceCheckOutcome =
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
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
    if (
      pair.block.plain !== null &&
      sealForPlainBlock(pair.block.plain) === pair.entry.seal
    )
      continue;
    const heading = headingFromBlock(pair.block);
    const writtenDay = writtenTimeParts(pair.entry.writtenAt).day;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-broken",
      detail: `Block "${heading}" in section "${note.section}" (written ${writtenDay}) no longer matches its seal. Repair: run \`${pair.entry.route}\` with the text you intend.`,
    });
  }
  for (const entry of missing) {
    const writtenDay = writtenTimeParts(entry.writtenAt).day;
    findings.push({
      path: note.location.label,
      check: "seal",
      kind: "seal-missing",
      detail: `Block "${entry.blockKey}" in section "${note.section}" (written ${writtenDay}) is missing from the section. Repair: run \`${entry.route}\` with the text you intend.`,
    });
  }
  return findings;
}

function surfaceFindingsForSection(
  note: NoteRead,
  matched: readonly MatchedBlockEntry[],
  pending: PendingPublication | null,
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
  if (pending !== null && pending.state === "part-written") {
    const route = routeFromCommandIdentity(pending.commandIdentity);
    findings.push({
      path: note.location.label,
      check: "surface",
      kind: "pending-publication",
      detail: `Section "${note.section}" has a part-written pending publication from \`${route}\`. Repair: ${pending.repair}`,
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
  surface: ReturnType<NoteSurfaceFactory>,
  recordId: RecordId,
  storeIndex: StoreSectionIndex,
  commandOwnedSections: readonly SectionHeading[],
  commandOwnedSet: ReadonlySet<SectionHeading>,
): Promise<SurfaceCheckOutcome> {
  const sections = sectionsForRecord(
    recordId,
    storeIndex,
    commandOwnedSections,
  );
  const findings: Finding[] = [];
  for (const section of sections) {
    const readOutcome = await surface.read(recordId, section);
    if (readOutcome.kind === "refused") {
      return {
        kind: "refused",
        message: `${readOutcome.fault.kind}: ${readOutcome.fault.repair}`,
      };
    }
    const key = sectionKey(recordId, section);
    const storedEntries = storeIndex.entriesBySection.get(key) ?? [];
    const storedPending = storeIndex.pendingBySection.get(key) ?? null;
    const settled = settleSectionRead(
      readOutcome.note,
      storedEntries,
      storedPending,
      surface.profile.publication,
    );
    findings.push(
      ...sealFindingsForSection(
        readOutcome.note,
        settled.matched,
        settled.missing,
      ),
    );
    if (commandOwnedSet.has(section)) {
      findings.push(
        ...surfaceFindingsForSection(
          readOutcome.note,
          settled.matched,
          settled.pending,
        ),
      );
    }
  }
  return { kind: "ok", findings };
}

export async function surfaceCheckFindings(
  cli: string,
  wikiRoot: string,
  table: FamilyTable,
  options: SurfaceCheckOptions,
): Promise<SurfaceCheckOutcome> {
  if (options.noteSurface === undefined) {
    return { kind: "ok", findings: [] };
  }
  const store = loadStoreIndex(cli, wikiRoot, options);
  if (store.kind === "refused") {
    return store;
  }
  const commandOwnedSections = options.commandOwnedSections ?? [];
  const commandOwnedSet = new Set<SectionHeading>(commandOwnedSections);
  const surface = options.noteSurface({
    wikiRoot,
    families: table.families.map((entry) => entry.family),
  });
  const findings: Finding[] = [];

  for await (const entry of surface.list()) {
    if (entry.kind === "refused") {
      return {
        kind: "refused",
        message: `${entry.fault.kind}: ${entry.fault.repair}`,
      };
    }
    const checked = await checkRecordSections(
      surface,
      entry.recordId,
      store.index,
      commandOwnedSections,
      commandOwnedSet,
    );
    if (checked.kind === "refused") {
      return checked;
    }
    findings.push(...checked.findings);
  }

  return { kind: "ok", findings };
}
