import { basename, dirname, resolve } from "node:path";
import { familyTableFrom } from "../family-table/rules.ts";
import type { Family, FamilyExample, Variant } from "../family-table/rules.ts";
import { sha256Bytes } from "../shared/note-hashes.ts";
import { errorCode, errorReason } from "../shared/rumdl-config.ts";
import { textOrder } from "../shared/text/rules.ts";
import {
  WikiReadRefusal,
  readInstalledPackageTextOptional,
} from "../shared/wiki-read.ts";
import { refusalLine } from "../shared/refusal-line.ts";

const maxCoreExamplesBytes = 4 * 1024 * 1024;

const coreExamplesPath = resolve(
  import.meta.dirname,
  "../../examples/families.json",
);

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalValue(item));
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const entries = Object.entries(value)
    .filter(([, field]) => field !== undefined)
    .toSorted(([left], [right]) => textOrder(left, right))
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

type VariantSelection =
  | { readonly ok: true; readonly variants: readonly Variant[] | undefined }
  | { readonly ok: false; readonly message: string };

export function selectVariants(
  example: Family,
  requested: readonly string[] | undefined,
): VariantSelection {
  if (requested === undefined || requested.length === 0) {
    return { ok: true, variants: example.variants };
  }
  if (example.variants === undefined) {
    const unknown = [...new Set(requested)];
    const label = unknown.length === 1 ? "variant" : "variants";
    return {
      ok: false,
      message: `Example "${example.family}" declares no variants (unknown ${label} "${unknown.join('", "')}").`,
    };
  }
  const availableNames = example.variants.map((variant) => variant.name);
  const availableSet = new Set(availableNames);
  const unknown = [
    ...new Set(requested.filter((name) => !availableSet.has(name))),
  ];
  if (unknown.length > 0) {
    const label = unknown.length === 1 ? "variant" : "variants";
    return {
      ok: false,
      message: `Unknown ${label} "${unknown.join('", "')}" for example "${example.family}". Valid variants: ${availableNames.join(", ")}.`,
    };
  }
  const chosenSet = new Set(requested);
  return {
    ok: true,
    variants: example.variants.filter((variant) => chosenSet.has(variant.name)),
  };
}

function isInstalledExampleChanged(
  recorded: FamilyExample,
  coreByName: ReadonlyMap<string, Family>,
): boolean {
  const coreExample = coreByName.get(recorded.name);
  if (coreExample === undefined) return true;
  const selected = selectVariants(coreExample, recorded.variants);
  if (!selected.ok) return true;
  const copied = copiedExampleEntry(coreExample, selected.variants);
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
  const resolvedPath = resolve(examplesPath);
  let text: string | null;
  try {
    text = readInstalledPackageTextOptional(
      dirname(resolvedPath),
      basename(resolvedPath),
      maxCoreExamplesBytes,
    );
  } catch (error) {
    if (error instanceof WikiReadRefusal) {
      return {
        ok: false,
        message: `${examplesPath}: ${error.message}`,
      };
    }
    const detail = errorCode(error) ?? errorReason(error);
    return {
      ok: false,
      message: refusalLine({
        problem: `${examplesPath}: ${detail}.`,
        repair: `ensure ${examplesPath} is a readable UTF-8 JSON file under ${String(maxCoreExamplesBytes)} bytes and run the command again.`,
      }),
    };
  }
  if (text === null) {
    return {
      ok: false,
      message: refusalLine({
        problem: `${examplesPath}: missing.`,
        repair: `restore ${examplesPath} as a readable UTF-8 JSON file under ${String(maxCoreExamplesBytes)} bytes and run the command again.`,
      }),
    };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return {
      ok: false,
      message: refusalLine({
        problem: `${examplesPath}: Invalid JSON: ${errorReason(error)}.`,
        repair: `fix the JSON syntax in ${examplesPath} and run the command again.`,
      }),
    };
  }
  const validated = familyTableFrom(parsed);
  if (!validated.ok) {
    return {
      ok: false,
      message: refusalLine({
        problem: `${examplesPath}: ${validated.detail}.`,
        repair: `fix the family table in ${examplesPath} and run the command again.`,
      }),
    };
  }
  return { ok: true, families: validated.table.families };
}
