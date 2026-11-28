import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { familyTableFrom } from "../family-table/rules.ts";
import type { Family } from "../family-table/rules.ts";
import { sha256Bytes } from "../shared/note-hashes.ts";
import { errorReason } from "../shared/rumdl-config.ts";

const coreExamplesPath = resolve(
  import.meta.dirname,
  "../../examples/families.json",
);

function compareCodepoints(left: string, right: string): number {
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalValue(item));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const entries = Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .toSorted(([left], [right]) => compareCodepoints(left, right))
    .map(([key, field]): readonly [string, unknown] => [
      key,
      canonicalValue(field),
    ]);
  return Object.fromEntries(entries);
}

export function exampleFingerprint(entry: Family): string {
  const withoutExample = Object.fromEntries(
    Object.entries(entry).filter(([key]) => key !== "example"),
  );
  const canonicalJson = JSON.stringify(canonicalValue(withoutExample));
  return `sha256:${sha256Bytes(Buffer.from(canonicalJson, "utf8"))}`;
}

export function loadCoreExamples(
  examplesPath = coreExamplesPath,
):
  | { readonly ok: true; readonly families: readonly Family[] }
  | { readonly ok: false; readonly message: string } {
  let raw: string;
  try {
    raw = readFileSync(examplesPath, "utf8");
  } catch (error) {
    return {
      ok: false,
      message: `${examplesPath}: ${errorReason(error)}`,
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      message: `${examplesPath}: Invalid JSON: ${errorReason(error)}`,
    };
  }
  const validated = familyTableFrom(parsed);
  if (!validated.ok) {
    return {
      ok: false,
      message: `${examplesPath}: ${validated.detail}`,
    };
  }
  return { ok: true, families: validated.table.families };
}
