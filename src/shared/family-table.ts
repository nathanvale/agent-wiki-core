import { join } from "node:path";
import { familyTableFrom } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import { archetypeExtrasTableFrom } from "../note-contract/archetypes/rules.ts";
import type { ArchetypeExtrasTable } from "../note-contract/archetypes/rules.ts";
import { errorReason } from "./rumdl-config.ts";
import { readRootedTextOptional } from "./wiki-read.ts";

export const familyTableFileName = "family-table.json";
const archetypeTableFileName = "archetypes.json";

export function readFamilyTable(
  wikiRoot: string,
):
  | { readonly ok: true; readonly table: FamilyTable }
  | { readonly ok: false; readonly path: string; readonly detail: string } {
  const path = join(wikiRoot, familyTableFileName);
  const raw = readRootedTextOptional(wikiRoot, familyTableFileName);
  if (raw === null) {
    return { ok: false, path, detail: "File does not exist." };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      path,
      detail: `Invalid JSON: ${errorReason(error)}`,
    };
  }
  const validated = familyTableFrom(parsed);
  if (!validated.ok) {
    return { ok: false, path, detail: validated.detail };
  }
  return { ok: true, table: validated.table };
}

export function readArchetypeExtras(
  wikiRoot: string,
):
  | { readonly ok: true; readonly table: ArchetypeExtrasTable | null }
  | { readonly ok: false; readonly path: string; readonly detail: string } {
  const path = join(wikiRoot, archetypeTableFileName);
  const raw = readRootedTextOptional(wikiRoot, archetypeTableFileName);
  if (raw === null) return { ok: true, table: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      path,
      detail: `Invalid JSON: ${errorReason(error)}`,
    };
  }
  const checked = archetypeExtrasTableFrom(parsed);
  if (!checked.ok) {
    return { ok: false, path, detail: checked.detail };
  }
  return { ok: true, table: checked.value };
}
