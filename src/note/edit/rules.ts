import { orderedFamilyHeadingNames } from "../../family-table/headings/rules.ts";
import {
  familyFieldNamesOf,
  familyTableFrom,
  type Family,
  type FamilyTable,
} from "../../family-table/rules.ts";
import { readHeaderTextFields } from "../../note-contract/header-text/rules.ts";
import type { RecordIdGrant } from "../../note-name/record-id-grant/rules.ts";
import type { SectionHeading } from "../../note-surface/rules.ts";
import { composedArchetypeFor } from "../../relationship/archetypes/composed/rules.ts";
import {
  parseArchetypeTable,
  type ArchetypeTable,
} from "../../relationship/archetypes/table/rules.ts";
import type { LocalDay } from "../../shared/local-day/rules.ts";
import { decodeUtf8 } from "../../shared/strict-text.ts";
import {
  applyHeaderEditPhase,
  completeNoteEditPlan,
  effectiveFamilyFor,
} from "./header/rules.ts";
import {
  ensureRepairText,
  parseNoteEditChanges,
  parseNoteFingerprint,
  sha256NoteFingerprint,
  type NoteEditChangesParseOutcome,
  type NoteEditHeaderChange,
  type NoteEditPlanInput,
  type NoteEditPlanOutcome,
  type NoteEditSectionChange,
  type SectionLineEdit,
} from "./parse/rules.ts";
import { isValidSingleEditLine } from "./section/line/rules.ts";
import { applySingleSectionEdit } from "./section/rules.ts";
import { refusalLine } from "../../shared/refusal-line.ts";

export { parseNoteEditChanges, parseNoteFingerprint };
export type {
  HeaderFieldKey,
  NoteEditChanges,
  NoteEditChangesParseOutcome,
  NoteEditHeaderChange,
  NoteEditHeaderWrite,
  NoteEditPlanInput,
  NoteEditPlanOutcome,
  NoteEditRefusalReason,
  NoteEditSectionChange,
  NoteFingerprint,
  SectionEditHeading,
  SectionLineEdit,
  SingleEditLine,
} from "./parse/rules.ts";

export function parseNoteEditFileText(
  text: string,
): NoteEditChangesParseOutcome {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return {
        ok: false,
        message: refusalLine({
          problem: "Note edit file is not valid JSON.",
          repair:
            "fix the JSON syntax in the edit file and run the command again.",
        }),
      };
    }
    throw error;
  }
  return parseNoteEditChanges(raw);
}

export function parseFamilyTableText(
  text: string,
):
  | { readonly ok: true; readonly table: FamilyTable }
  | { readonly ok: false; readonly message: string } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return {
        ok: false,
        message: refusalLine({
          problem: "family-table.json is not valid JSON.",
          repair:
            "fix the JSON syntax in family-table.json and run the command again.",
        }),
      };
    }
    throw error;
  }
  const outcome = familyTableFrom(raw);
  if (!outcome.ok) {
    return {
      ok: false,
      message: ensureRepairText(
        `Invalid family-table.json: ${outcome.detail}`,
        "fix family-table.json and run the command again.",
      ),
    };
  }
  return { ok: true, table: outcome.table };
}

function parseOptionalArchetypeTable(
  archetypeTableText: string | undefined,
  familyTable: FamilyTable,
):
  | { readonly ok: true; readonly table: ArchetypeTable | null }
  | { readonly ok: false; readonly message: string } {
  if (archetypeTableText === undefined) {
    return { ok: true, table: null };
  }
  const parsed = parseArchetypeTable({
    rawText: archetypeTableText,
    familyFieldNames: familyFieldNamesOf(familyTable),
  });
  if (parsed.kind !== "valid") {
    const detail =
      parsed.kind === "invalid"
        ? parsed.findings[0].detail
        : "archetypes.json is empty.";
    return {
      ok: false,
      message: ensureRepairText(
        `Invalid archetypes.json: ${detail}`,
        "fix archetypes.json and run the command again.",
      ),
    };
  }
  return { ok: true, table: parsed.table };
}

function checkSectionEditLines(
  edits: readonly SectionLineEdit[],
): Extract<NoteEditPlanOutcome, { readonly kind: "refused" }> | null {
  for (const edit of edits) {
    const candidateLines =
      edit.kind === "append"
        ? [edit.line]
        : edit.kind === "replace"
          ? [edit.matchLine, edit.nextLine]
          : [edit.matchLine];
    for (const line of candidateLines) {
      if (!isValidSingleEditLine(line)) {
        return {
          kind: "refused",
          reason: "line-invalid",
          message: refusalLine({
            problem: `Section line edit for "${edit.section}" contains a disallowed or malformed line.`,
            repair:
              "use a single non-empty line without headings, fences, setext underlines, block markers, or unclosed HTML comments.",
          }),
        };
      }
    }
  }
  return null;
}

type AllowedHeadingsOutcome =
  | { readonly ok: true; readonly headings: readonly string[] }
  | { readonly ok: false; readonly message: string };

function archetypeSectionHeadingsFor(
  headerFields: Readonly<Record<string, unknown>>,
  family: Family,
  archetypeTable: ArchetypeTable,
  notePath: string,
): AllowedHeadingsOutcome {
  const composed = composedArchetypeFor({
    headerFields,
    family,
    table: archetypeTable,
    path: notePath,
  });
  if (composed.kind === "refused") {
    return {
      ok: false,
      message: ensureRepairText(
        composed.findings[0].detail,
        "fix the note's archetypes header field and run the command again.",
      ),
    };
  }
  return {
    ok: true,
    headings: composed.composed.sections.map((section) => section.title.trim()),
  };
}

function composedAllowedHeadings(input: {
  readonly notePath: string;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly familyTable: FamilyTable;
  readonly archetypeTable: ArchetypeTable | null;
}): AllowedHeadingsOutcome {
  const family = effectiveFamilyFor({
    notePath: input.notePath,
    headerFields: input.headerFields,
    familyTable: input.familyTable,
  });
  if (family === null) return { ok: true, headings: [] };
  const rawVariant = input.headerFields["variant"];
  const variant =
    typeof rawVariant === "string" && family.variants !== undefined
      ? family.variants.find((entry) => entry.name === rawVariant)
      : undefined;
  const orderedFamilyHeadings = orderedFamilyHeadingNames(family, variant);
  const archetypeOutcome: AllowedHeadingsOutcome =
    input.archetypeTable === null
      ? { ok: true, headings: [] }
      : archetypeSectionHeadingsFor(
          input.headerFields,
          family,
          input.archetypeTable,
          input.notePath,
        );
  if (!archetypeOutcome.ok) return archetypeOutcome;
  const seen = new Set<string>();
  const combined: string[] = [];
  for (const heading of [
    ...orderedFamilyHeadings,
    ...archetypeOutcome.headings,
  ]) {
    const key = heading.trim().toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      combined.push(heading);
    }
  }
  return { ok: true, headings: combined };
}

function decodeStrictUtf8(bytes: Uint8Array): string | null {
  const decoded = decodeUtf8(bytes);
  return decoded.kind === "ok" ? decoded.text : null;
}

function applySectionEditPhase(input: {
  readonly notePath: string;
  readonly startText: string;
  readonly closingHeaderLine: number;
  readonly headerFields: Readonly<Record<string, unknown>>;
  readonly familyTable: FamilyTable;
  readonly archetypeTable: ArchetypeTable | null;
  readonly commandOwnedSections: readonly SectionHeading[];
  readonly edits: readonly SectionLineEdit[];
}):
  | {
      readonly ok: true;
      readonly text: string;
      readonly sectionChanges: readonly NoteEditSectionChange[];
    }
  | {
      readonly ok: false;
      readonly refusal: Extract<
        NoteEditPlanOutcome,
        { readonly kind: "refused" }
      >;
    } {
  const invalidLine = checkSectionEditLines(input.edits);
  if (invalidLine !== null) return { ok: false, refusal: invalidLine };
  const commandOwnedKeys = new Set(
    input.commandOwnedSections.map((heading) => heading.trim().toLowerCase()),
  );
  const allowedOutcome = composedAllowedHeadings({
    notePath: input.notePath,
    headerFields: input.headerFields,
    familyTable: input.familyTable,
    archetypeTable: input.archetypeTable,
  });
  if (!allowedOutcome.ok) {
    return {
      ok: false,
      refusal: {
        kind: "refused",
        reason: "section-undeclared",
        message: allowedOutcome.message,
      },
    };
  }
  const allowedHeadings = allowedOutcome.headings;
  let currentText = input.startText;
  const sectionChanges: NoteEditSectionChange[] = [];
  for (const edit of input.edits) {
    const outcome = applySingleSectionEdit({
      text: currentText,
      closingHeaderLine: input.closingHeaderLine,
      commandOwnedKeys,
      allowedHeadings,
      edit,
    });
    if (!outcome.ok) {
      return {
        ok: false,
        refusal: {
          kind: "refused",
          reason: outcome.reason,
          message: outcome.message,
        },
      };
    }
    currentText = outcome.text;
    if (edit.kind === "append") {
      sectionChanges.push({
        kind: "append",
        section: edit.section,
        line: edit.line,
        createdSection: outcome.createdSection,
      });
    } else if (edit.kind === "replace") {
      sectionChanges.push({
        kind: "replace",
        section: edit.section,
        beforeLine: edit.matchLine,
        afterLine: edit.nextLine,
      });
    } else {
      sectionChanges.push({
        kind: "remove",
        section: edit.section,
        removedLine: edit.matchLine,
      });
    }
  }
  return { ok: true, text: currentText, sectionChanges };
}

type NoteEditPlanMode =
  | { readonly kind: "note-edit"; readonly day: LocalDay }
  | { readonly kind: "record-id"; readonly grant: RecordIdGrant };

export function planNoteEdit(input: NoteEditPlanInput): NoteEditPlanOutcome {
  return planNoteEditCore(input, { kind: "note-edit", day: input.day });
}

export function planNoteEditWith(
  input: Omit<NoteEditPlanInput, "day">,
  recordIdGrant: RecordIdGrant,
): NoteEditPlanOutcome {
  return planNoteEditCore(input, { kind: "record-id", grant: recordIdGrant });
}

type PlanSources =
  | {
      readonly ok: false;
      readonly refusal: Extract<
        NoteEditPlanOutcome,
        { readonly kind: "refused" }
      >;
    }
  | {
      readonly ok: true;
      readonly baseText: string;
      readonly familyTable: FamilyTable;
      readonly archetypeTable: ArchetypeTable | null;
    };

function readPlanSources(input: Omit<NoteEditPlanInput, "day">): PlanSources {
  const baseText = decodeStrictUtf8(input.noteBytes);
  if (baseText === null) {
    return {
      ok: false,
      refusal: {
        kind: "refused",
        reason: "note-utf8-invalid",
        message: refusalLine({
          problem: "The note contains invalid UTF-8 byte sequences.",
          repair: "save the note as valid UTF-8 and run the command again.",
        }),
      },
    };
  }
  const parsedFamily = parseFamilyTableText(input.familyTableText);
  if (!parsedFamily.ok) {
    return {
      ok: false,
      refusal: {
        kind: "refused",
        reason: "family-table-invalid",
        message: parsedFamily.message,
      },
    };
  }
  const parsedArchetypes = parseOptionalArchetypeTable(
    input.archetypeTableText,
    parsedFamily.table,
  );
  if (!parsedArchetypes.ok) {
    return {
      ok: false,
      refusal: {
        kind: "refused",
        reason: "archetype-table-invalid",
        message: parsedArchetypes.message,
      },
    };
  }
  return {
    ok: true,
    baseText,
    familyTable: parsedFamily.table,
    archetypeTable: parsedArchetypes.table,
  };
}

function planNoteEditCore(
  input: Omit<NoteEditPlanInput, "day">,
  mode: NoteEditPlanMode,
): NoteEditPlanOutcome {
  const baseFingerprint = sha256NoteFingerprint(input.noteBytes);
  const read = readPlanSources(input);
  if (!read.ok) return read.refusal;
  const { baseText, familyTable, archetypeTable } = read;
  const headerRead = readHeaderTextFields(baseText);
  if (!headerRead.ok) {
    return {
      kind: "refused",
      reason: "header-parse-invalid",
      message: ensureRepairText(
        headerRead.repair,
        "fix the note header fields between --- lines and run the command again.",
      ),
    };
  }

  let currentText = baseText;
  let currentFields = headerRead.fields;
  let closingHeaderLine = headerRead.closingLine;
  let headerChanges: readonly NoteEditHeaderChange[] = [];

  const recordIdGrant = mode.kind === "record-id" ? mode.grant : null;

  if (
    input.changes.kind === "header-only" ||
    input.changes.kind === "header-and-section"
  ) {
    const headerPhase = applyHeaderEditPhase({
      notePath: input.notePath,
      baseText: currentText,
      baseFields: currentFields,
      changes: input.changes,
      headerWrites: input.changes.headerWrites,
      familyTable,
      archetypeTable,
      recordIdGrant,
      filedRecords: input.filedRecords,
      route: input.route,
    });
    if (!headerPhase.ok) return headerPhase.refusal;
    currentText = headerPhase.text;
    currentFields = headerPhase.fields;
    headerChanges = headerPhase.headerChanges;
    const updatedHeader = readHeaderTextFields(currentText);
    if (updatedHeader.ok) {
      closingHeaderLine = updatedHeader.closingLine;
    }
  }

  let sectionChanges: readonly NoteEditSectionChange[] = [];
  if (
    input.changes.kind === "section-only" ||
    input.changes.kind === "header-and-section"
  ) {
    const sectionPhase = applySectionEditPhase({
      notePath: input.notePath,
      startText: currentText,
      closingHeaderLine,
      headerFields: currentFields,
      familyTable: familyTable,
      archetypeTable: archetypeTable,
      commandOwnedSections: input.commandOwnedSections,
      edits: input.changes.sectionLineEdits,
    });
    if (!sectionPhase.ok) return sectionPhase.refusal;
    currentText = sectionPhase.text;
    sectionChanges = sectionPhase.sectionChanges;
  }

  return completeNoteEditPlan({
    notePath: input.notePath,
    changes: input.changes,
    updatedDay: mode.kind === "note-edit" ? mode.day : null,
    baseFingerprint,
    currentText,
    currentFields,
    headerChanges,
    sectionChanges,
    familyTable: familyTable,
    archetypeTable: archetypeTable,
  });
}
