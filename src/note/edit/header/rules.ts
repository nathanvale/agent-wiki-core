import type { FamilyTable } from "../../../family-table/rules.ts";
import { writeHeaderFieldText } from "../../../note-contract/header-text/rules.ts";
import { planHeaderFieldWrites } from "../../../note-contract/header-write/rules.ts";
import type { RecordIdGrant } from "../../../note-name/record-id-grant/rules.ts";
import type { ArchetypeTable } from "../../../relationship/archetypes/table/rules.ts";
import {
  ensureRepairText,
  summarizeHeaderChanges,
  type NoteEditHeaderChange,
  type NoteEditHeaderWrite,
  type NoteEditPlanOutcome,
} from "../parse/rules.ts";
import { refusalLine } from "../../../shared/refusal-line.ts";

const immutableIdentityFields: ReadonlySet<string> = new Set([
  "title",
  "record_id",
  "family",
  "variant",
  "replaced_by",
]);

function checkRepeatedHeaderWrites(
  writes: readonly NoteEditHeaderWrite[],
): Extract<NoteEditPlanOutcome, { readonly kind: "refused" }> | null {
  const seen = new Set<string>();
  for (const write of writes) {
    if (seen.has(write.name)) {
      return {
        kind: "refused",
        reason: "header-write-repeated",
        message: refusalLine({
          problem: `Header field "${write.name}" is written more than once in headerWrites.`,
          repair: `keep one "${write.name}" entry in headerWrites and run the command again.`,
        }),
      };
    }
    seen.add(write.name);
  }
  return null;
}

function isGrantedInitialRecordIdWrite(input: {
  readonly notePath: string;
  readonly baseFields: Readonly<Record<string, unknown>>;
  readonly writes: readonly NoteEditHeaderWrite[];
  readonly write: NoteEditHeaderWrite;
  readonly recordIdGrant: RecordIdGrant | null;
}): boolean {
  const grant = input.recordIdGrant;
  if (grant === null) return false;
  if (input.write.name !== "record_id") return false;
  if (input.notePath !== grant.notePath) return false;
  if (input.write.value !== grant.recordId) return false;
  if (Object.hasOwn(input.baseFields, "record_id")) return false;
  return input.writes.filter((item) => item.name === "record_id").length === 1;
}

function checkIdentityHeaderWrites(input: {
  readonly notePath: string;
  readonly baseFields: Readonly<Record<string, unknown>>;
  readonly writes: readonly NoteEditHeaderWrite[];
  readonly recordIdGrant: RecordIdGrant | null;
}): Extract<NoteEditPlanOutcome, { readonly kind: "refused" }> | null {
  for (const write of input.writes) {
    if (!immutableIdentityFields.has(write.name)) continue;
    if (
      isGrantedInitialRecordIdWrite({
        notePath: input.notePath,
        baseFields: input.baseFields,
        writes: input.writes,
        write,
        recordIdGrant: input.recordIdGrant,
      })
    ) {
      continue;
    }
    if (write.name === "title") {
      return {
        kind: "refused",
        reason: "header-identity-immutable",
        message: refusalLine({
          problem:
            'Header field "title" is an identity field and cannot be changed by note edit.',
          repair:
            'remove "title" from headerWrites; no route changes a note title yet, so the title stays as created.',
        }),
      };
    }
    return {
      kind: "refused",
      reason: "header-identity-immutable",
      message: refusalLine({
        problem: `Header field "${write.name}" is an identity field and cannot be changed by note edit.`,
        repair: `remove "${write.name}" from headerWrites; identity fields cannot be edited through note edit.`,
      }),
    };
  }
  return null;
}

export function applyHeaderEditPhase(input: {
  readonly notePath: string;
  readonly baseText: string;
  readonly baseFields: Readonly<Record<string, unknown>>;
  readonly headerWrites: readonly NoteEditHeaderWrite[];
  readonly familyTable: FamilyTable;
  readonly archetypeTable: ArchetypeTable | null;
  readonly recordIdGrant: RecordIdGrant | null;
}):
  | {
      readonly ok: true;
      readonly text: string;
      readonly fields: Readonly<Record<string, unknown>>;
      readonly headerChanges: readonly NoteEditHeaderChange[];
    }
  | {
      readonly ok: false;
      readonly refusal: Extract<
        NoteEditPlanOutcome,
        { readonly kind: "refused" }
      >;
    } {
  const repeatedRefusal = checkRepeatedHeaderWrites(input.headerWrites);
  if (repeatedRefusal !== null) return { ok: false, refusal: repeatedRefusal };
  const identityRefusal = checkIdentityHeaderWrites({
    notePath: input.notePath,
    baseFields: input.baseFields,
    writes: input.headerWrites,
    recordIdGrant: input.recordIdGrant,
  });
  if (identityRefusal !== null) return { ok: false, refusal: identityRefusal };
  const planned = planHeaderFieldWrites({
    notePath: input.notePath,
    baseHeaderFields: input.baseFields,
    writes: input.headerWrites,
    writer: { kind: "owner-confirmed" },
    table: input.familyTable,
    archetypeTable: input.archetypeTable,
  });
  if (!planned.ok) {
    const fallbackRepair =
      planned.refusal.rule === "writer"
        ? `remove "${planned.refusal.key}" from headerWrites and run the owning command for that field instead.`
        : "adjust the header field value to match family-table.json and run the command again.";
    return {
      ok: false,
      refusal: {
        kind: "refused",
        reason: "header-contract-refused",
        message: ensureRepairText(planned.refusal.repair, fallbackRepair),
      },
    };
  }
  const written = writeHeaderFieldText(
    input.baseText,
    input.headerWrites,
    planned.headerFields,
  );
  if (!written.ok) {
    return {
      ok: false,
      refusal: {
        kind: "refused",
        reason: "header-format-refused",
        message: ensureRepairText(
          written.repair,
          "put the header field in a supported YAML form and run the command again.",
        ),
      },
    };
  }
  return {
    ok: true,
    text: written.text,
    fields: planned.headerFields,
    headerChanges: summarizeHeaderChanges({
      writes: input.headerWrites,
      beforeFields: input.baseFields,
      afterFields: planned.headerFields,
    }),
  };
}
