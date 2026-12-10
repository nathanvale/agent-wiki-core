import type { Family } from "../family-table/rules.ts";
import type {
  BlockKey,
  NoteRead,
  NoteSurface,
  RecordId,
  SectionHeading,
  SectionRead,
} from "../note-surface/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import { briefHeadingContextFor } from "../relationship/brief-headings/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { matchLiveBlocksToEntries } from "../shared/section-seals.ts";
import { entriesAfterSettle, settleFor } from "../shared/section-settle.ts";
import type { Finding } from "./rules.ts";
import {
  type StoreSectionIndex,
  sealFindingsForSection,
  sectionKey,
  surfaceFindingsForSection,
} from "./surface-seal-check.ts";
import { type ViewCheckContext, viewFindingsForRecord } from "./view-check.ts";

export async function checkRecordSections(input: {
  readonly surface: NoteSurface;
  readonly recordId: RecordId;
  readonly familyName: string;
  readonly family: Family | null;
  readonly sections: readonly SectionHeading[];
  readonly index: StoreSectionIndex;
  readonly commandOwnedSet: ReadonlySet<SectionHeading>;
  readonly relationshipHeading: SectionHeading | undefined;
  readonly briefHeadings?: Readonly<Record<string, string>>;
  readonly archetypeTable?: ArchetypeTableRead;
  readonly viewContext: ViewCheckContext | null;
  readonly timeZone?: string;
}): Promise<
  | {
      readonly kind: "ok";
      readonly findings: readonly Finding[];
      readonly firstNote: NoteRead | null;
      readonly relationshipRead: SectionRead | null;
    }
  | { readonly kind: "refused"; readonly message: string }
> {
  const {
    surface,
    recordId,
    familyName,
    family,
    sections,
    index,
    commandOwnedSet,
    relationshipHeading,
    briefHeadings,
    archetypeTable,
    viewContext,
    timeZone,
  } = input;
  const findings: Finding[] = [];
  let firstNote: NoteRead | null = null;
  let relationshipRead: SectionRead | null = null;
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
    let skipGeneratedBlockKeys: ReadonlySet<BlockKey> | undefined;
    if (relationshipHeading !== undefined && section === relationshipHeading) {
      relationshipRead = {
        note: readOutcome.note,
        entries: matched.entriesByKey,
        leftNote: matched.leftNote,
        pending: null,
      };
      if (viewContext !== null) {
        const { activeHeading } = briefHeadingContextFor({
          familyName,
          briefHeadings,
        });
        const viewOutcome = viewFindingsForRecord({
          sectionRead: relationshipRead,
          sectionHeading: relationshipHeading,
          matched,
          briefHeading: activeHeading,
          family,
          archetypeTable,
          context: viewContext,
        });
        findings.push(...viewOutcome.findings);
        skipGeneratedBlockKeys = viewOutcome.handledGeneratedBlockKeys;
      }
    }
    findings.push(
      ...sealFindingsForSection(
        readOutcome.note,
        matched.matched,
        matched.missing,
        skipGeneratedBlockKeys === undefined
          ? undefined
          : { skipGeneratedBlockKeys },
      ),
    );
    if (commandOwnedSet.has(section)) {
      findings.push(
        ...surfaceFindingsForSection(
          readOutcome.note,
          matched.matched,
          timeZone,
        ),
      );
    }
  }
  return { kind: "ok", findings, firstNote, relationshipRead };
}
