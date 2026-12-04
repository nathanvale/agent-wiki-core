import type { Family } from "../family-table/rules.ts";
import { declaredExtrasFor } from "../note-contract/archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import { headerContractFindings } from "../note-contract/header/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  RecordListEntry,
} from "../note-surface/rules.ts";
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

type SurfaceRecordHeaderCheckInput = {
  readonly surface: NoteSurface;
  readonly entry: Extract<RecordListEntry, { readonly kind: "record" }>;
  readonly familiesByName: ReadonlyMap<string, Family>;
  readonly reservedFamilies: ReadonlySet<string>;
  readonly archetypeTable: ArchetypeExtrasTable | null;
  readonly firstNote: NoteRead | null;
};

export async function checkSurfaceRecordHeader(
  input: SurfaceRecordHeaderCheckInput,
): Promise<SurfaceHeaderCheckOutcome> {
  const family = input.familiesByName.get(input.entry.family);
  if (family === undefined) {
    if (input.reservedFamilies.has(input.entry.family)) {
      return { kind: "ok", findings: [] };
    }
    return {
      kind: "ok",
      findings: [
        {
          path: input.entry.location.label,
          check: "base-fields",
          kind: "family-not-defined",
          detail: `Family "${input.entry.family}" is not declared in family-table.json. Repair: Declare family "${input.entry.family}" in family-table.json or assign the record to a declared family, then run family check again.`,
        },
      ],
    };
  }
  let headerNote = input.firstNote;
  if (headerNote === null) {
    const readOutcome = await input.surface.read(input.entry.recordId, "");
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
    findings: surfaceHeaderFindingsFor(
      headerNote,
      family,
      input.archetypeTable,
    ),
  };
}
