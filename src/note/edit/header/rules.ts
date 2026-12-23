import {
  placementOf,
  type Family,
  type FamilyTable,
} from "../../../family-table/rules.ts";
import { writeHeaderFieldText } from "../../../note-contract/header-text/rules.ts";
import { planHeaderFieldWrites } from "../../../note-contract/header-write/rules.ts";
import { writerRefusalReason } from "../../../note-contract/header-write/writer/rules.ts";
import type { RecordIdGrant } from "../../../note-name/record-id-grant/rules.ts";
import {
  replacedByFinding,
  type ReplacedByFindingReason,
} from "../../../note-name/replaced-by/rules.ts";
import type { ArchetypeTable } from "../../../relationship/archetypes/table/rules.ts";
import type { LocalDay } from "../../../shared/local-day/rules.ts";
import { dateProperty, nonBlank, type Note } from "../../../shared/rules.ts";
import {
  ensureRepairText,
  replacedByHeaderFieldKey,
  sha256NoteFingerprint,
  summarizeHeaderChanges,
  updatedHeaderFieldKey,
  type NoteEditChanges,
  type NoteEditHeaderChange,
  type NoteEditHeaderWrite,
  type NoteEditPlanOutcome,
  type NoteEditRoute,
  type NoteEditSectionChange,
  type NoteFingerprint,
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

function replacedByUnresolvedRepair(
  reason: ReplacedByFindingReason,
  route: NoteEditRoute,
): string {
  switch (reason) {
    case "missing":
      return `file the later note if it is not filed yet, set replaced_by to that filed note's file name, and run ${route} again.`;
    case "multiple":
      return `give the later filed note a unique file name (do not file it again), set replaced_by to that file name, and run ${route} again.`;
    case "self":
      return `set replaced_by to the later filed note's file name (do not file it again if it is already filed), and run ${route} again.`;
    case "missing-created":
      return `add a valid ISO created date (YYYY-MM-DD) to whichever note lacks one (do not file the later note again), then run ${route} again.`;
    case "earlier":
      return `set replaced_by to a filed note whose created date is on or after this note's created date (do not file an already-filed note again), and run ${route} again.`;
    default: {
      const unhandled: never = reason;
      return unhandled;
    }
  }
}

function isReplacedByOnlyEdit(changes: NoteEditChanges): boolean {
  return (
    changes.kind === "header-only" &&
    changes.headerWrites.length === 1 &&
    changes.headerWrites[0].name === replacedByHeaderFieldKey
  );
}

function checkReplacedByWrite(input: {
  readonly write: NoteEditHeaderWrite;
  readonly changes: NoteEditChanges;
  readonly filedRecords: readonly Note[] | undefined;
  readonly route: NoteEditRoute;
}):
  | { readonly kind: "allow" }
  | {
      readonly kind: "refused";
      readonly refusal: Extract<
        NoteEditPlanOutcome,
        { readonly kind: "refused" }
      >;
    }
  | { readonly kind: "immutable" } {
  if (input.filedRecords === undefined) return { kind: "immutable" };
  if (!isReplacedByOnlyEdit(input.changes)) {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        reason: "header-identity-immutable",
        message: refusalLine({
          problem:
            'Header field "replaced_by" cannot be combined with other header writes or section edits.',
          repair: `make the "replaced_by" change on its own without any other header writes or section line edits, and run ${input.route} again.`,
        }),
      },
    };
  }
  if (input.write.value === null) {
    return {
      kind: "refused",
      refusal: {
        kind: "refused",
        reason: "header-identity-immutable",
        message: refusalLine({
          problem:
            'Header field "replaced_by" cannot be cleared with null through note edit.',
          repair: `set "replaced_by" to the later filed note file name, or remove "replaced_by" from headerWrites, then run ${input.route} again.`,
        }),
      },
    };
  }
  return { kind: "allow" };
}

function checkIdentityHeaderWrites(input: {
  readonly notePath: string;
  readonly baseFields: Readonly<Record<string, unknown>>;
  readonly changes: NoteEditChanges;
  readonly writes: readonly NoteEditHeaderWrite[];
  readonly recordIdGrant: RecordIdGrant | null;
  readonly filedRecords: readonly Note[] | undefined;
  readonly route: NoteEditRoute;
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
    if (write.name === replacedByHeaderFieldKey) {
      const outcome = checkReplacedByWrite({
        write,
        changes: input.changes,
        filedRecords: input.filedRecords,
        route: input.route,
      });
      if (outcome.kind === "allow") continue;
      if (outcome.kind === "refused") return outcome.refusal;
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

function checkReplacedByNote(input: {
  readonly notePath: string;
  readonly fields: Readonly<Record<string, unknown>>;
  readonly filedRecords: readonly Note[];
  readonly familyTable: FamilyTable;
  readonly route: NoteEditRoute;
}): Extract<NoteEditPlanOutcome, { readonly kind: "refused" }> | null {
  const finding = replacedByFinding({
    source: {
      path: input.notePath,
      family: nonBlank(input.fields["family"]),
      created: dateProperty(input.fields["created"]),
      replacedBy: nonBlank(input.fields["replaced_by"]),
    },
    records: input.filedRecords,
    table: input.familyTable,
  });
  if (finding === null) return null;
  return {
    kind: "refused",
    reason: "header-contract-refused",
    message: refusalLine({
      problem: finding.detail,
      repair: replacedByUnresolvedRepair(finding.reason, input.route),
    }),
  };
}

export function applyHeaderEditPhase(input: {
  readonly notePath: string;
  readonly baseText: string;
  readonly baseFields: Readonly<Record<string, unknown>>;
  readonly changes: NoteEditChanges;
  readonly headerWrites: readonly NoteEditHeaderWrite[];
  readonly familyTable: FamilyTable;
  readonly archetypeTable: ArchetypeTable | null;
  readonly recordIdGrant: RecordIdGrant | null;
  readonly filedRecords?: readonly Note[] | undefined;
  readonly route?: NoteEditRoute | undefined;
  readonly quotedFields?: ReadonlySet<string>;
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
  const route: NoteEditRoute = input.route ?? "note edit plan";
  const repeatedRefusal = checkRepeatedHeaderWrites(input.headerWrites);
  if (repeatedRefusal !== null) return { ok: false, refusal: repeatedRefusal };
  const identityRefusal = checkIdentityHeaderWrites({
    notePath: input.notePath,
    baseFields: input.baseFields,
    changes: input.changes,
    writes: input.headerWrites,
    recordIdGrant: input.recordIdGrant,
    filedRecords: input.filedRecords,
    route,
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
    input.quotedFields === undefined
      ? undefined
      : { quotedFields: input.quotedFields },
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
  if (input.filedRecords !== undefined && isReplacedByOnlyEdit(input.changes)) {
    const replacedByRefusal = checkReplacedByNote({
      notePath: input.notePath,
      fields: planned.headerFields,
      filedRecords: input.filedRecords,
      familyTable: input.familyTable,
      route,
    });
    if (replacedByRefusal !== null) {
      return { ok: false, refusal: replacedByRefusal };
    }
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

const updatedQuotedFields: ReadonlySet<string> = new Set([
  updatedHeaderFieldKey,
]);

export function effectiveFamilyFor(input: {
  readonly notePath: string;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly familyTable: FamilyTable;
}): Family | null {
  const rawFamily = input.headerFields["family"];
  const familyName =
    typeof rawFamily === "string" && rawFamily !== "" ? rawFamily : null;
  return placementOf(
    { path: input.notePath, family: familyName },
    input.familyTable,
  ).effectiveFamily;
}

function callerWritesUpdated(changes: NoteEditChanges): boolean {
  if (changes.kind === "section-only") return false;
  return changes.headerWrites.some(
    (write) => write.name === updatedHeaderFieldKey,
  );
}

function familyDeclaresWritableUpdated(input: {
  readonly notePath: string;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly familyTable: FamilyTable;
}): boolean {
  const family = effectiveFamilyFor(input);
  if (family === null) return false;
  const field = family.familyFields.find(
    (entry) => entry.name === updatedHeaderFieldKey,
  );
  if (field === undefined) return false;
  return (
    writerRefusalReason({
      descriptor: field,
      writer: { kind: "owner-confirmed" },
    }) === null
  );
}

export function completeNoteEditPlan(input: {
  readonly notePath: string;
  readonly changes: NoteEditChanges;
  readonly updatedDay: LocalDay | null;
  readonly baseFingerprint: NoteFingerprint;
  readonly currentText: string;
  readonly currentFields: Readonly<Record<string, unknown>>;
  readonly headerChanges: readonly NoteEditHeaderChange[];
  readonly sectionChanges: readonly NoteEditSectionChange[];
  readonly familyTable: FamilyTable;
  readonly archetypeTable: ArchetypeTable | null;
}): NoteEditPlanOutcome {
  let text = input.currentText;
  let headerChanges = input.headerChanges;
  let afterBytes = new TextEncoder().encode(text);
  let afterFingerprint = sha256NoteFingerprint(afterBytes);
  if (afterFingerprint === input.baseFingerprint) {
    return {
      kind: "unchanged",
      baseFingerprint: input.baseFingerprint,
      afterFingerprint,
    };
  }
  if (
    input.updatedDay !== null &&
    !isReplacedByOnlyEdit(input.changes) &&
    !callerWritesUpdated(input.changes) &&
    familyDeclaresWritableUpdated({
      notePath: input.notePath,
      headerFields: input.currentFields,
      familyTable: input.familyTable,
    })
  ) {
    const updatedPhase = applyHeaderEditPhase({
      notePath: input.notePath,
      baseText: text,
      baseFields: input.currentFields,
      changes: input.changes,
      headerWrites: [{ name: updatedHeaderFieldKey, value: input.updatedDay }],
      familyTable: input.familyTable,
      archetypeTable: input.archetypeTable,
      recordIdGrant: null,
      quotedFields: updatedQuotedFields,
    });
    if (updatedPhase.ok && updatedPhase.text !== text) {
      text = updatedPhase.text;
      headerChanges = [...headerChanges, ...updatedPhase.headerChanges];
      afterBytes = new TextEncoder().encode(text);
      afterFingerprint = sha256NoteFingerprint(afterBytes);
    }
  }
  return {
    kind: "ready",
    baseFingerprint: input.baseFingerprint,
    afterFingerprint,
    afterBytes,
    afterText: text,
    headerChanges,
    sectionChanges: input.sectionChanges,
  };
}
