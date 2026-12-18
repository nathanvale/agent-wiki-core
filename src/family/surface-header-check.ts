import type { Family } from "../family-table/rules.ts";
import { archetypeFieldArchetypes } from "../relationship/archetypes/selection/rules.ts";
import type { ArchetypeTableRead } from "../relationship/archetypes/table/rules.ts";
import { headerContractFindings } from "../note-contract/header/rules.ts";
import type {
  NoteRead,
  NoteSurface,
  PrivacyLevel,
  RecordListEntry,
} from "../note-surface/rules.ts";
import { surfaceRefusalMessage } from "../shared/note-surface.ts";
import { noteArchetypeFindings } from "./rules.ts";
import type { Finding } from "./rules.ts";
import { refusalLine } from "../shared/refusal-line.ts";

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
      detail: refusalLine({
        problem: `Header field "family" is not a text value and does not match listed family "${listedFamily}".`,
        repair: `Set header field "family" to "${listedFamily}", then run family check again.`,
      }),
    };
  }
  if (raw === listedFamily) return null;
  return {
    path: locationLabel,
    check: "base-fields",
    kind: "family-mismatch",
    detail: refusalLine({
      problem: `Header family "${raw}" does not match listed family "${listedFamily}".`,
      repair: `Set header field "family" to "${listedFamily}" or move the record to family "${raw}", then run family check again.`,
    }),
  };
}

function surfaceHeaderFindingsFor(
  note: NoteRead,
  family: Family,
  archetypeTable: ArchetypeTableRead,
  highestLevel?: PrivacyLevel,
): Finding[] {
  const archetypeCheck = noteArchetypeFindings({
    path: note.location.label,
    headerFields: note.context.headerFields,
    archetypeTable,
    ...(highestLevel === undefined ? {} : { highestLevel }),
    family,
  });
  return [
    ...headerContractFindings(
      {
        path: note.location.label,
        headerFields: note.context.headerFields,
      },
      family,
      archetypeCheck.fields,
      {
        checkKeyOrder: false,
        title: note.context.title,
        fieldArchetypes: archetypeFieldArchetypes(archetypeTable),
        skipArchetypeUndeclared: archetypeCheck.selectionRefused,
      },
    ).map((finding) => ({
      ...finding,
      check: "base-fields" as const,
    })),
    ...archetypeCheck.findings,
  ];
}

type SurfaceRecordHeaderCheckInput = {
  readonly surface: NoteSurface;
  readonly entry: Extract<RecordListEntry, { readonly kind: "record" }>;
  readonly familiesByName: ReadonlyMap<string, Family>;
  readonly reservedFamilies: ReadonlySet<string>;
  readonly archetypeTable: ArchetypeTableRead;
  readonly highestLevel?: PrivacyLevel;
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
          detail: refusalLine({
            problem: `Family "${input.entry.family}" is not declared in family-table.json.`,
            repair: `Declare family "${input.entry.family}" in family-table.json or assign the record to a declared family, then run family check again.`,
          }),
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
      ...surfaceHeaderFindingsFor(
        headerNote,
        family,
        input.archetypeTable,
        input.highestLevel,
      ),
    ],
  };
}
