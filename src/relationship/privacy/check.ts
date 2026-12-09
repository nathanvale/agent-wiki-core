import type { Family, FamilyTable } from "../../family-table/rules.ts";
import type {
  NoteRead,
  PrivacyLevel,
  RecordId,
} from "../../note-surface/rules.ts";
import {
  type ComposedArchetype,
  composedArchetypeForPlan,
} from "../archetypes/composed/rules.ts";
import { effectiveFamilyOf } from "../archetypes/selection/rules.ts";
import type { ArchetypeTable } from "../archetypes/table/rules.ts";
import { briefHeadingContextFor } from "../brief-headings/rules.ts";
import { readPlanTables } from "../plan-store.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { wikiHighestLevelOf } from "./rules.ts";

export function notePrivacyLevelForWiki(input: {
  readonly wikiRoot: string;
  readonly recordId: RecordId;
  readonly note: NoteRead;
  readonly relationship: RelationshipSettings;
  readonly listedFamily?: string | null;
  readonly familyTable?: FamilyTable | null;
  readonly archetypeTable?: ArchetypeTable | null;
}):
  | {
      readonly ok: true;
      readonly noteLevel: PrivacyLevel;
      readonly familyTable: FamilyTable | null;
      readonly effectiveFamily: Family | null;
      readonly archetypeTable: ArchetypeTable | null;
      readonly composedArchetype: ComposedArchetype | null;
    }
  | { readonly ok: false; readonly message: string } {
  let familyTable: FamilyTable | null;
  let archetypeTable: ArchetypeTable | null;
  if (input.familyTable !== undefined && input.archetypeTable !== undefined) {
    familyTable = input.familyTable;
    archetypeTable = input.archetypeTable;
  } else {
    const { reservedHeadings } = briefHeadingContextFor({
      briefHeadings: input.relationship.briefHeadings,
    });
    const tables = readPlanTables(input.wikiRoot, { reservedHeadings });
    if (!tables.ok) return tables;
    familyTable =
      input.familyTable === undefined ? tables.familyTable : input.familyTable;
    archetypeTable =
      input.archetypeTable === undefined
        ? tables.archetypeTable
        : input.archetypeTable;
  }
  const listedFamily =
    input.listedFamily === null || input.listedFamily === undefined
      ? undefined
      : input.listedFamily;
  const resolvedFamily = effectiveFamilyOf(familyTable, {
    path: input.note.location.label,
    headerFields: input.note.context.headerFields,
    ...(listedFamily === undefined ? {} : { listedFamily }),
  });
  if (resolvedFamily.kind === "unknown-family") {
    return { ok: false, message: resolvedFamily.detail };
  }
  const effectiveFamily = resolvedFamily.family;
  const composed = composedArchetypeForPlan({
    headerFields: input.note.context.headerFields,
    family: effectiveFamily,
    table: archetypeTable,
    path: input.note.location.label,
    recordId: input.recordId,
    highestLevel: wikiHighestLevelOf(input.relationship),
  });
  return composed.ok
    ? {
        ok: true,
        noteLevel: composed.noteLevel,
        familyTable,
        effectiveFamily,
        archetypeTable,
        composedArchetype: composed.composedArchetype,
      }
    : { ok: false, message: composed.message };
}
