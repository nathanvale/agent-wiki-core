import type { FamilyTable } from "../family-table/rules.ts";
import {
  requiresTitleNoteCheck,
  titleNoteMatchesWrittenAt,
  writtenTimeParts,
} from "../note-surface/presentation/rules.ts";
import type {
  NoteRead,
  NoteSurfaceFactory,
  ObservedBlock,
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
} from "../shared/item-store/blocks.ts";
import {
  matchLiveBlocksToEntries,
  sealForPlainBlock,
} from "../shared/section-seals.ts";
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
): Finding[] {
  const findings: Finding[] = note.findings.map((finding) => ({
    path: note.location.label,
    check: "surface",
    kind: finding.kind,
    detail: finding.detail,
  }));
  for (const pair of matched) {
    const appearance = pair.block.appearance;
    if (!requiresTitleNoteCheck(appearance)) continue;
    if (titleNoteMatchesWrittenAt(appearance, pair.entry.writtenAt)) continue;
    const titleNoteLabel =
      appearance.kind === "callout"
        ? (appearance.titleNote ?? "(missing)")
        : "(missing)";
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
  readonly sectionsByRecord: ReadonlyMap<RecordId, ReadonlySet<SectionHeading>>;
};

function sectionKey(recordId: RecordId, section: SectionHeading): string {
  return `${recordId}\0${section}`;
}

function indexStoreState(state: AllSectionStoreState): StoreSectionIndex {
  const entriesBySection = new Map<string, StoredBlockEntry[]>();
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
    trackSection(pending.recordId, pending.section);
  }
  return { entriesBySection, sectionsByRecord };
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
    const sections = sectionsForRecord(
      entry.recordId,
      store.index,
      commandOwnedSections,
    );
    for (const section of sections) {
      const readOutcome = await surface.read(entry.recordId, section);
      if (readOutcome.kind === "refused") {
        return {
          kind: "refused",
          message: `${readOutcome.fault.kind}: ${readOutcome.fault.repair}`,
        };
      }
      const storedEntries =
        store.index.entriesBySection.get(sectionKey(entry.recordId, section)) ??
        [];
      const matched = matchLiveBlocksToEntries(
        readOutcome.note.blocks,
        storedEntries,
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
  }

  return { kind: "ok", findings };
}
