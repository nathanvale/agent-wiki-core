import type { FamilyField } from "../family-table/rules.ts";
import { noteNameNotApplicableCount } from "../note-name/rules.ts";
import { readFamilyTable } from "../shared/family-table.ts";
import { readRecords } from "../shared/markdown-files.ts";
import { fieldsOf } from "../shared/values.ts";
import { wikiInput, wikiReadCommand } from "../shared/wiki-command.ts";
import { readRootedTextOptional } from "../shared/wiki-read.ts";
import { checkRecords } from "./rules.ts";
import type { FamilyCheckOptions } from "./rules.ts";

function parseExtraDescriptor(raw: unknown): FamilyField | null {
  const record = fieldsOf(raw);
  if (record === null || typeof record["name"] !== "string") return null;
  const valueType = record["valueType"];
  const validType =
    valueType === "text" || valueType === "list" || valueType === "date"
      ? valueType
      : undefined;
  return {
    name: record["name"],
    ...(validType === undefined ? {} : { valueType: validType }),
    ...(typeof record["required"] === "boolean"
      ? { required: record["required"] }
      : {}),
    ...(typeof record["maxLength"] === "number"
      ? { maxLength: record["maxLength"] }
      : {}),
    ...(typeof record["pattern"] === "string"
      ? { pattern: record["pattern"] }
      : {}),
    ...(typeof record["leadingDate"] === "boolean"
      ? { leadingDate: record["leadingDate"] }
      : {}),
  };
}

function readDeclaredExtras(
  wikiRoot: string,
): ReadonlyMap<string, FamilyField> {
  const raw = readRootedTextOptional(wikiRoot, "archetypes.json");
  if (raw === null) return new Map();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return new Map();
  }
  const root = fieldsOf(parsed);
  const archetypes = fieldsOf(root?.["archetypes"]);
  if (archetypes === null) return new Map();
  const extras = new Map<string, FamilyField>();
  for (const entry of Object.values(archetypes)) {
    const archetype = fieldsOf(entry);
    const list = archetype?.["extras"];
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const descriptor = parseExtraDescriptor(item);
      if (descriptor !== null && !extras.has(descriptor.name)) {
        extras.set(descriptor.name, descriptor);
      }
    }
  }
  return extras;
}

export function familyCheckFor<const Cli extends string>(
  cli: Cli,
  options: FamilyCheckOptions = {},
) {
  const identity: `${Cli}.family.check` = `${cli}.family.check`;
  return wikiReadCommand(
    {
      identity,
      route: ["family", "check"],
      summary:
        "Check every record in the wiki against the note contract and its family's heading rule.",
    },
    wikiInput,
    (wikiRoot) => {
      const loaded = readFamilyTable(wikiRoot);
      if (!loaded.ok) {
        return {
          kind: "refused",
          message: `${loaded.path}: ${loaded.detail}`,
        };
      }
      const records = readRecords(wikiRoot);
      const declaredExtras = readDeclaredExtras(wikiRoot);
      const findings = checkRecords(
        records,
        loaded.table,
        options,
        declaredExtras,
      );
      const noteNameNotApplicable = noteNameNotApplicableCount(
        records,
        loaded.table,
      );
      const noteNoun = records.length === 1 ? "note" : "notes";
      const findingNoun = findings.length === 1 ? "finding" : "findings";
      const notApplicableSuffix =
        noteNameNotApplicable === 0
          ? ""
          : ` (note-name not applicable: ${String(noteNameNotApplicable)})`;
      return {
        message: `Checked ${String(records.length)} ${noteNoun} with ${String(findings.length)} ${findingNoun}${notApplicableSuffix}.`,
        data: {
          notes: records.length,
          findings,
          noteNameNotApplicable,
        },
      };
    },
  );
}
