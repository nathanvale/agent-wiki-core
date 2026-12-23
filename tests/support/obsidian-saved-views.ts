import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Family } from "../../src/family-table/rules.ts";
import { compareCodeUnits } from "./files.ts";
import { readStringArray } from "./json.ts";
import { root } from "./wiki.ts";

export const savedViewsDir = join(root, "examples", "saved-views");

export const allowedSavedViewTopLevelKeysOracle: ReadonlySet<string> = new Set([
  "filters",
  "formulas",
  "properties",
  "summaries",
  "views",
]);

const allowedSavedViewLayoutsOracle: ReadonlySet<string> = new Set([
  "table",
  "kanban",
]);

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

export function parseSavedViewText(
  text: string,
  label: string,
): Record<string, unknown> {
  const parsed: unknown = Bun.YAML.parse(text);
  const record = asRecord(parsed);
  if (record === null) {
    throw new Error(`Expected YAML mapping in ${label}`);
  }
  return record;
}

export function parseSavedView(fileName: string): Record<string, unknown> {
  const fullPath = join(savedViewsDir, fileName);
  return parseSavedViewText(
    readFileSync(fullPath, "utf8"),
    `examples/saved-views/${fileName}`,
  );
}

function collectStringsAndKeys(value: unknown, bucket: string[]): void {
  if (typeof value === "string") {
    bucket.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      collectStringsAndKeys(item, bucket);
    }
    return;
  }
  const record = asRecord(value);
  if (record !== null) {
    for (const [key, nested] of Object.entries(record)) {
      bucket.push(key);
      collectStringsAndKeys(nested, bucket);
    }
  }
}

export function extractNoteFieldReferences(
  view: Record<string, unknown>,
): string[] {
  const tokens: string[] = [];
  collectStringsAndKeys(view, tokens);
  const referenced = new Set<string>();
  for (const token of tokens) {
    for (const match of token.matchAll(/\bnote\.([A-Za-z_][A-Za-z0-9_]*)\b/g)) {
      const field = match[1];
      if (field !== undefined) referenced.add(field);
    }
    for (const match of token.matchAll(
      /\bfile\.hasProperty\(\s*"([A-Za-z_][A-Za-z0-9_]*)"\s*\)/g,
    )) {
      const field = match[1];
      if (field !== undefined) referenced.add(field);
    }
  }
  return [...referenced].sort(compareCodeUnits);
}

export function extractReferencedFormulaNames(
  view: Record<string, unknown>,
): Set<string> {
  const tokens: string[] = [];
  collectStringsAndKeys(view["properties"], tokens);
  collectStringsAndKeys(view["views"], tokens);
  collectStringsAndKeys(view["summaries"], tokens);
  collectStringsAndKeys(view["filters"], tokens);
  const referenced = new Set<string>();
  for (const token of tokens) {
    for (const match of token.matchAll(
      /\bformula\.([A-Za-z_][A-Za-z0-9_]*)\b/g,
    )) {
      const name = match[1];
      if (name !== undefined) referenced.add(name);
    }
  }
  return referenced;
}

export function viewNamesOf(
  view: Record<string, unknown>,
  fileName: string,
): string[] {
  const rawViews = view["views"];
  if (!Array.isArray(rawViews)) {
    throw new Error(`Expected views array in examples/saved-views/${fileName}`);
  }
  const names: string[] = [];
  for (const entry of rawViews) {
    const record = asRecord(entry);
    if (record === null || typeof record["name"] !== "string") {
      throw new Error(
        `Expected view with string name in examples/saved-views/${fileName}`,
      );
    }
    names.push(record["name"]);
  }
  return names;
}

export const replacedByFilterLineOracle = '!file.hasProperty("replaced_by")';

export function olderThanViewNamesOf(
  view: Record<string, unknown>,
  fileName: string,
): string[] {
  return viewNamesOf(view, fileName).filter((name) =>
    name.toLowerCase().includes("older than"),
  );
}

function andFiltersOf(record: Record<string, unknown> | null): string[] {
  const rawFilters = asRecord(record?.["filters"]);
  const rawAnd = rawFilters?.["and"];
  if (!Array.isArray(rawAnd)) return [];
  const filters: string[] = [];
  for (const item of rawAnd) {
    if (typeof item === "string") filters.push(item);
  }
  return filters;
}

export function missingReplacedByFilterFindingsFor(
  view: Record<string, unknown>,
  label: string,
): string[] {
  const rawViews = view["views"];
  if (!Array.isArray(rawViews)) {
    return [`${label}: missing views array`];
  }
  const findings: string[] = [];
  for (const entry of rawViews) {
    const record = asRecord(entry);
    const name = record?.["name"];
    if (
      typeof name !== "string" ||
      !name.toLowerCase().includes("older than")
    ) {
      continue;
    }
    if (!andFiltersOf(record).includes(replacedByFilterLineOracle)) {
      findings.push(
        `${label}: view "${name}" is missing ${replacedByFilterLineOracle} in filters.and`,
      );
    }
  }
  return findings;
}

function normalizeFolder(folder: string): string {
  return folder.endsWith("/") ? folder : `${folder}/`;
}

function listedFoldersOf(
  view: Record<string, unknown>,
  label: string,
): string[] {
  const rawFilters = asRecord(view["filters"]);
  if (rawFilters === null) return [];
  const andFilters = readStringArray(rawFilters["and"], `${label}.filters.and`);
  const folders: string[] = [];
  for (const filter of andFilters) {
    for (const match of filter.matchAll(
      /\bfile\.inFolder\(\s*"([^"]+)"\s*\)/g,
    )) {
      const folder = match[1];
      if (folder !== undefined) folders.push(normalizeFolder(folder));
    }
  }
  return folders;
}

export function undeclaredFieldFindingsFor(
  view: Record<string, unknown>,
  label: string,
  knownBaseFields: ReadonlySet<string>,
  exampleFamilies: readonly Family[],
): string[] {
  const folders = listedFoldersOf(view, label);
  const allowedFields = new Set<string>(knownBaseFields);
  const matchedFamilies: Family[] = [];
  for (const folder of folders) {
    const matched = exampleFamilies.find(
      (family) => normalizeFolder(family.folder) === folder,
    );
    if (matched !== undefined) matchedFamilies.push(matched);
  }

  if (matchedFamilies.length === 1) {
    const family = matchedFamilies[0];
    if (family !== undefined) {
      for (const field of family.familyFields) {
        allowedFields.add(field.name);
      }
    }
  }

  const findings: string[] = [];
  for (const field of extractNoteFieldReferences(view)) {
    if (!allowedFields.has(field)) {
      findings.push(`${label}: reads undeclared field ${field}`);
    }
  }
  return findings;
}

export function invalidLayoutFindingsFor(
  view: Record<string, unknown>,
  label: string,
): string[] {
  const rawViews = view["views"];
  if (!Array.isArray(rawViews)) {
    return [`${label}: missing views array`];
  }
  const findings: string[] = [];
  for (const [index, entry] of rawViews.entries()) {
    const record = asRecord(entry);
    const layout = record?.["type"];
    if (
      typeof layout !== "string" ||
      !allowedSavedViewLayoutsOracle.has(layout)
    ) {
      findings.push(
        `${label}: view ${String(index + 1)} has disallowed layout ${String(layout)}`,
      );
    }
  }
  return findings;
}

const typeKeyAllowedExampleFiles: ReadonlySet<string> = new Set([
  "agent-guard/claude-settings.json",
  "archetypes/archetype-table.schema.json",
  "note-edit/edit-file.schema.json",
]);

const typeKeyAllowedExampleFolders: readonly string[] = ["ingestion/"];

function allowsTypeKey(relativeFile: string): boolean {
  return (
    typeKeyAllowedExampleFiles.has(relativeFile) ||
    typeKeyAllowedExampleFolders.some((folder) =>
      relativeFile.startsWith(folder),
    )
  );
}

export function removedFieldFindingsFor(
  relativeFile: string,
  text: string,
): string[] {
  const findings: string[] = [];
  if (text.includes("research_type")) {
    findings.push(`${relativeFile}: contains research_type`);
  }
  if (text.includes("contact_sources")) {
    findings.push(`${relativeFile}: contains contact_sources`);
  }
  if (
    (!allowsTypeKey(relativeFile) && text.includes('"type":')) ||
    text.includes("note.type")
  ) {
    findings.push(`${relativeFile}: contains removed type field`);
  }
  const isSavedView = relativeFile.endsWith(".base");
  for (const [index, line] of text.split(/\r?\n/).entries()) {
    if (!/\btype:/.test(line)) continue;
    if (isSavedView && /^\s*-\s+type:\s+(?:table|kanban)\s*$/.test(line)) {
      continue;
    }
    findings.push(`${relativeFile}:${index + 1}: unexpected type: declaration`);
  }
  return findings;
}

export function readGlossaryStatusValues(): readonly string[] {
  const glossary = readFileSync(join(root, "GLOSSARY.md"), "utf8");
  const entryMatch = /\*\*Status\*\*:\n([\s\S]*?)(?:\n\n|\n_Avoid_:)/.exec(
    glossary,
  );
  const definition = entryMatch?.[1]?.replace(/\s+/g, " ").trim();
  if (definition === undefined) {
    throw new Error("Missing **Status** entry in GLOSSARY.md");
  }
  const clauseMatch = /Where a record is in its life:\s*([^.]+)\./.exec(
    definition,
  );
  const clause = clauseMatch?.[1];
  if (clause === undefined) {
    throw new Error("Could not read Status values from GLOSSARY.md");
  }
  return clause
    .split(",")
    .map((part) => /^([a-z]+)/.exec(part.trim())?.[1] ?? "")
    .filter((value) => value !== "");
}

export function readRawGroupOrderLines(
  fileName: string,
  viewName: string,
): readonly string[] {
  const lines = readFileSync(join(savedViewsDir, fileName), "utf8").split("\n");
  const viewIndex = lines.findIndex(
    (line) => line.trim() === `name: ${viewName}`,
  );
  if (viewIndex === -1) {
    throw new Error(
      `Missing view ${viewName} in examples/saved-views/${fileName}`,
    );
  }
  const rest = lines.slice(viewIndex + 1);
  const groupOrderOffset = rest.findIndex(
    (line) => line.trim() === "groupOrder:",
  );
  if (groupOrderOffset === -1) {
    throw new Error(
      `Missing groupOrder under ${viewName} in examples/saved-views/${fileName}`,
    );
  }
  const items: string[] = [];
  for (const line of rest.slice(groupOrderOffset + 1)) {
    if (!/^\s+-\s/.test(line) && !/^\s+-$/.test(line)) break;
    items.push(line);
  }
  return items;
}
