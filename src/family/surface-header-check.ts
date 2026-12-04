import type { Family } from "../family-table/rules.ts";
import { declaredExtrasFor } from "../note-contract/archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import { headerContractFindings } from "../note-contract/header/rules.ts";
import type { NoteRead, NoteSurface, RecordId } from "../note-surface/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import type { Finding } from "./rules.ts";

type SurfaceHeaderCheckOutcome =
  | { readonly kind: "ok"; readonly findings: readonly Finding[] }
  | { readonly kind: "refused"; readonly message: string };

function surfaceHeaderFindingsFor(
  note: NoteRead,
  family: Family,
  archetypeTable: ArchetypeExtrasTable | null,
): Finding[] {
  const declaredFields =
    archetypeTable === null
      ? new Map()
      : declaredExtrasFor(note.context.headerFields, archetypeTable);
  return headerContractFindings(
    {
      path: note.location.label,
      headerFields: note.context.headerFields,
    },
    family,
    declaredFields,
    { checkKeyOrder: false, title: note.context.title },
  ).map((finding) => ({
    ...finding,
    check: "base-fields" as const,
  }));
}

export async function checkSurfaceRecordHeader(
  surface: NoteSurface,
  recordId: RecordId,
  family: Family | null,
  archetypeTable: ArchetypeExtrasTable | null,
  firstNote: NoteRead | null,
): Promise<SurfaceHeaderCheckOutcome> {
  if (family === null) return { kind: "ok", findings: [] };
  let headerNote = firstNote;
  if (headerNote === null) {
    const readOutcome = await surface.read(recordId, "");
    if (readOutcome.kind === "refused") {
      return {
        kind: "refused",
        message: surfaceRefusalMessage(readOutcome.fault),
      };
    }
    headerNote = readOutcome.note;
  }
  return {
    kind: "ok",
    findings: surfaceHeaderFindingsFor(headerNote, family, archetypeTable),
  };
}
