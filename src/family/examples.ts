import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { familyTableFrom } from "../family-table/rules.ts";
import type { Family, FamilyExample, Variant } from "../family-table/rules.ts";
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

export function copiedExampleEntry(
  example: Family,
  variants: readonly Variant[] | undefined,
): Family {
  return {
    family: example.family,
    folder: example.folder,
    familyFields: example.familyFields,
    headings: example.headings,
    ...(variants === undefined ? {} : { variants }),
    ...(example.noteNames === undefined
      ? {}
      : { noteNames: example.noteNames }),
  };
}

export function exampleFingerprint(entry: Family): string {
  const withoutExample = Object.fromEntries(
    Object.entries(entry).filter(([key]) => key !== "example"),
  );
  const canonicalJson = JSON.stringify(canonicalValue(withoutExample));
  return `sha256:${sha256Bytes(Buffer.from(canonicalJson, "utf8"))}`;
}

function isInstalledExampleChanged(
  recorded: FamilyExample,
  coreByName: ReadonlyMap<string, Family>,
): boolean {
  const coreExample = coreByName.get(recorded.name);
  if (coreExample === undefined) return true;
  if (recorded.variants === undefined) {
    const copied = copiedExampleEntry(coreExample, coreExample.variants);
    return exampleFingerprint(copied) !== recorded.fingerprint;
  }
  if (coreExample.variants === undefined) return true;
  const availableNames = new Set(
    coreExample.variants.map((variant) => variant.name),
  );
  if (recorded.variants.some((name) => !availableNames.has(name))) {
    return true;
  }
  const recordedSet = new Set(recorded.variants);
  const selectedVariants = coreExample.variants.filter((variant) =>
    recordedSet.has(variant.name),
  );
  const copied = copiedExampleEntry(coreExample, selectedVariants);
  return exampleFingerprint(copied) !== recorded.fingerprint;
}

export function changedExampleNames(
  tableFamilies: readonly Family[],
  coreExamples: readonly Family[],
): string[] {
  const coreByName = new Map<string, Family>(
    coreExamples.map((example) => [example.family, example]),
  );
  const changed: string[] = [];
  const seen = new Set<string>();
  for (const family of tableFamilies) {
    if (family.example === undefined) continue;
    if (seen.has(family.example.name)) continue;
    if (isInstalledExampleChanged(family.example, coreByName)) {
      seen.add(family.example.name);
      changed.push(family.example.name);
    }
  }
  return changed;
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
