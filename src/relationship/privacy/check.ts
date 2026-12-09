import type {
  NoteRead,
  PrivacyLevel,
  RecordId,
} from "../../note-surface/rules.ts";
import {
  familyFieldNamesOf,
  readArchetypeTable,
  readFamilyTable,
} from "../../shared/family-table.ts";
import type { ArchetypeTable } from "../archetypes/table/rules.ts";
import { composedArchetypeForPlan } from "../archetypes/composed/rules.ts";
import type { RelationshipSettings } from "../settings/rules.ts";
import { wikiHighestLevelOf } from "./rules.ts";

export function notePrivacyLevelForWiki(input: {
  readonly wikiRoot: string;
  readonly recordId: RecordId;
  readonly note: NoteRead;
  readonly relationship: RelationshipSettings;
}):
  | {
      readonly ok: true;
      readonly noteLevel: PrivacyLevel;
      readonly archetypeTable: ArchetypeTable | null;
    }
  | { readonly ok: false; readonly message: string } {
  const familyTableOutcome = readFamilyTable(input.wikiRoot);
  const archetypeOutcome = readArchetypeTable(
    input.wikiRoot,
    familyTableOutcome.ok
      ? { familyFieldNames: familyFieldNamesOf(familyTableOutcome.table) }
      : {},
  );
  if (archetypeOutcome.kind === "invalid") {
    return {
      ok: false,
      message: `Archetype table archetypes.json is invalid (${archetypeOutcome.findings[0].detail}). Repair: fix archetypes.json and run family check before retrying.`,
    };
  }
  const archetypeTable =
    archetypeOutcome.kind === "valid" ? archetypeOutcome.table : null;
  const composed = composedArchetypeForPlan({
    headerFields: input.note.context.headerFields,
    table: archetypeTable,
    path: input.note.location.label,
    recordId: input.recordId,
    highestLevel: wikiHighestLevelOf(input.relationship),
  });
  return composed.ok
    ? { ok: true, noteLevel: composed.noteLevel, archetypeTable }
    : { ok: false, message: composed.message };
}
