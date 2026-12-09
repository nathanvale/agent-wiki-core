import { join } from "node:path";
import { familyTableFrom } from "../family-table/rules.ts";
import type { FamilyTable } from "../family-table/rules.ts";
import {
  type ArchetypeTableRead,
  archetypeTableFileName,
  archetypeTableLimitBytes,
  parseArchetypeTable,
} from "../relationship/archetypes/table/rules.ts";
import { errorReason } from "./rumdl-config.ts";
import { WikiReadRefusal, readRootedTextOptional } from "./wiki-read.ts";

export const familyTableFileName = "family-table.json";

export function familyFieldNamesOf(table: FamilyTable): ReadonlySet<string> {
  const names = new Set<string>();
  for (const family of table.families) {
    for (const field of family.familyFields) {
      names.add(field.name);
    }
  }
  return names;
}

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

export function readArchetypeTable(
  wikiRoot: string,
  options: {
    readonly familyFieldNames?: ReadonlySet<string>;
    readonly reservedHeadings?: ReadonlySet<string>;
  } = {},
): ArchetypeTableRead {
  let rawText: string | null;
  try {
    rawText = readRootedTextOptional(
      wikiRoot,
      archetypeTableFileName,
      archetypeTableLimitBytes,
    );
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      return {
        kind: "invalid",
        findings: [
          {
            path: archetypeTableFileName,
            kind: "shape",
            detail: error.message,
          },
        ],
      };
    }
    throw error;
  }
  return parseArchetypeTable({
    rawText,
    ...(options.familyFieldNames === undefined
      ? {}
      : { familyFieldNames: options.familyFieldNames }),
    ...(options.reservedHeadings === undefined
      ? {}
      : { reservedHeadings: options.reservedHeadings }),
  });
}
