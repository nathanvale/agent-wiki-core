import { expect } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import type {
  NoteRead,
  NoteSurface,
  SectionEditEntry,
} from "agent-wiki-core/notes";
import { personNote } from "./ingestion-wiki.ts";
import { parseJsonRecord, readList, readRecord } from "./json.ts";

function readFamilyTableList(value: unknown, path: string): unknown[] {
  try {
    return readList(value, path);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new Error(
      `Cannot update family-table.json (${detail}). Repair: ensure "${path}" is a JSON array in family-table.json and run the test helper again.`,
      { cause: error },
    );
  }
}

export function addObsidianScalarFields(tablePath: string): void {
  const rawTable = parseJsonRecord(
    readFileSync(tablePath, "utf8"),
    "family-table.json",
  );
  const families = readFamilyTableList(rawTable["families"], "families");
  const updatedFamilies = families.map((entry: unknown, index: number) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      return entry;
    }
    const record = readRecord(entry, `families[${String(index)}]`);
    const rawFields = record["familyFields"];
    const existingFields =
      rawFields === undefined
        ? []
        : readFamilyTableList(
            rawFields,
            `families[${String(index)}].familyFields`,
          );
    if (record["family"] !== "person") return entry;
    const existingNames = new Set(
      existingFields.flatMap((field, fieldIndex) =>
        typeof field === "object" && field !== null && !Array.isArray(field)
          ? [
              readRecord(
                field,
                `families[${String(index)}].familyFields[${String(fieldIndex)}]`,
              )["name"],
            ]
          : [],
      ),
    );
    const extraFields = [
      { name: "area", required: false },
      { name: "active_project_limit", required: false },
    ].filter((field) => !existingNames.has(field.name));
    return {
      ...record,
      familyFields: [...existingFields, ...extraFields],
    };
  });
  writeFileSync(
    tablePath,
    JSON.stringify({ ...rawTable, families: updatedFamilies }, null, 2),
  );
}

export function noteWithSection(
  recordId: string,
  sectionHeading: string,
  sectionBody: string,
  title = "Ada Example",
): string {
  const base = personNote(recordId, title).trimEnd();
  if (sectionBody === "") {
    return `${base}\n\n## ${sectionHeading}\n`;
  }
  return `${base}\n\n## ${sectionHeading}\n\n${sectionBody}\n`;
}

export function noteWithRawBody(
  body: string,
  eol: "\n" | "\r\n" = "\n",
): string {
  return [
    "---",
    "family: person",
    "title: Ada Example",
    "summary: Example person note.",
    "created: 2026-01-01",
    "tags: [wiki]",
    "record_id: person_ada_example",
    "---",
    "",
    body,
    "",
  ].join(eol);
}

export async function publishEdit(
  surface: NoteSurface,
  base: NoteRead,
  edit: readonly SectionEditEntry[],
  intentKey: string,
) {
  const prepared = surface.prepare({
    base,
    edit,
    headerFields: [],
    privacy: "normal",
    intentKey,
    commandIdentity: "fixture-wiki.fixture-block.put",
  });
  expect(prepared.kind).toBe("ok");
  if (prepared.kind !== "ok") {
    throw new Error(`prepare refused: ${prepared.fault.kind}`);
  }
  const preflight = await surface.preflight(prepared.prepared);
  expect(preflight.kind).toBe("ok");
  const published = await surface.publish(prepared.prepared, {
    operationId: `op-${intentKey}`,
    commandIdentity: "fixture-wiki.fixture-block.put",
    signal: new AbortController().signal,
    resume: null,
    checkpoint: () => Promise.resolve(),
  });
  return { prepared: prepared.prepared, published };
}

export function forwardedSurface(real: NoteSurface): NoteSurface {
  return {
    get profile() {
      return real.profile;
    },
    list: (options) => real.list(options),
    read: (recordId, section, options) => real.read(recordId, section, options),
    prepare: (input) => real.prepare(input),
    preflight: (prepared, signal) => real.preflight(prepared, signal),
    publish: (prepared, run) => real.publish(prepared, run),
    landed: (savedName) => real.landed(savedName),
    removeSavedFile: (savedName) => real.removeSavedFile(savedName),
  };
}
