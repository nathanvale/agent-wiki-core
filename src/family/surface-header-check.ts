import type { Family, FamilyField } from "../family-table/rules.ts";
import {
  archetypeFieldsFor,
  composedPrivacyLevelFor,
  noteNamesArchetypes,
} from "../relationship/archetypes/composed/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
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

function headerFamilyMismatchFinding(
  locationLabel: string,
  listedFamily: string,
  headerFields: Readonly<Record<string, unknown>>,
): Finding | null {
  if (!Object.hasOwn(headerFields, "family")) return null;
  const raw = headerFields["family"];
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    return {
      path: locationLabel,
      check: "base-fields",
      kind: "family-mismatch",
      detail: `Header field "family" is not a text value and does not match listed family "${listedFamily}". Repair: Set header field "family" to "${listedFamily}", then run family check again.`,
    };
  }
  if (raw === listedFamily) return null;
  return {
    path: locationLabel,
    check: "base-fields",
    kind: "family-mismatch",
    detail: `Header family "${raw}" does not match listed family "${listedFamily}". Repair: Set header field "family" to "${listedFamily}" or move the record to family "${raw}", then run family check again.`,
  };
}

function surfaceHeaderFindingsFor(
  note: NoteRead,
  family: Family,
  archetypeTable: ArchetypeTableRead,
): Finding[] {
  const archetypeFindings: Finding[] = [];
  let declaredFields: ReadonlyMap<string, FamilyField> = new Map();
  if (archetypeTable.kind === "invalid") {
    if (noteNamesArchetypes(note.context.headerFields)) {
      archetypeFindings.push({
        path: note.location.label,
        check: "archetype",
        kind: "archetype-table-invalid",
        detail:
          "Archetype table archetypes.json is invalid and must be fixed first. Repair: fix the findings at archetypes.json and run family check again.",
      });
    }
  } else if (archetypeTable.kind === "valid") {
    if (
      composedPrivacyLevelFor(
        note.context.headerFields,
        archetypeTable.table,
      ) === "strictest"
    ) {
      archetypeFindings.push({
        path: note.location.label,
        check: "archetype",
        kind: "archetype-strictest",
        detail:
          'Composed privacy level is "strictest", which is not allowed in this wiki. Repair: remove the strictest archetype or move the note to locked storage.',
      });
    }
    const resolved = archetypeFieldsFor(
      note.context.headerFields,
      archetypeTable.table,
    );
    if (resolved.ok) {
      declaredFields = resolved.fields;
    } else {
      archetypeFindings.push({
        path: note.location.label,
        check: "archetype",
        kind: "field-conflict",
        detail: `Conflicting archetype field definition for "${resolved.conflictingNames[0]}".`,
      });
    }
  }
  return [
    ...headerContractFindings(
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
    })),
    ...archetypeFindings,
  ];
}

type SurfaceRecordHeaderCheckInput = {
  readonly surface: NoteSurface;
  readonly entry: Extract<RecordListEntry, { readonly kind: "record" }>;
  readonly familiesByName: ReadonlyMap<string, Family>;
  readonly reservedFamilies: ReadonlySet<string>;
  readonly archetypeTable: ArchetypeTableRead;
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
  const mismatchFinding = headerFamilyMismatchFinding(
    input.entry.location.label,
    input.entry.family,
    headerNote.context.headerFields,
  );
  return {
    kind: "ok",
    findings: [
      ...(mismatchFinding === null ? [] : [mismatchFinding]),
      ...surfaceHeaderFindingsFor(headerNote, family, input.archetypeTable),
    ],
  };
}
