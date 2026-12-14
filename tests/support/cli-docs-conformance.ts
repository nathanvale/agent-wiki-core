import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020";
import { parseNoteEditChanges } from "agent-wiki-core/notes";
import { batchJsonSchemaFile } from "../../scripts/generate-batch-json-schema.ts";
import { erasureJsonSchemaFile } from "../../src/ingestion/erasure/rules.ts";
import { noteEditJsonSchemaFile } from "../../src/note/edit/parse/rules.ts";
import { compareCodeUnits } from "./files.ts";
import {
  parseJsonRecord,
  readList,
  readRecord,
  readString,
  readStringArray,
} from "./json.ts";
import { root } from "./wiki.ts";

type SurfaceOptionRecord = {
  readonly route: string;
  readonly name: string;
  readonly summary: string;
};

type FileOptionManifestEntry =
  | {
      readonly kind: "json";
      readonly schemaFile: string;
      readonly validDir: string;
      readonly invalidDir: string;
      readonly invalidCheck: "schema" | "note-edit-parser";
    }
  | {
      readonly kind: "non-json";
      readonly format: "plain-text" | "tsv";
      readonly reason: string;
    };

const fileOptionNamePattern = /(?:^--(?:batch|draft|erase)$|-file$)/i;
const fileOptionSummaryPattern = /\bpath\b.*\bfile\b/i;

export const fileOptionManifest: Readonly<
  Record<string, FileOptionManifestEntry>
> = {
  "ingestion-batch plan|--batch": {
    kind: "json",
    schemaFile: batchJsonSchemaFile,
    validDir: "examples/ingestion/valid",
    invalidDir: "examples/ingestion/invalid",
    invalidCheck: "schema",
  },
  "ingestion-batch push|--batch": {
    kind: "json",
    schemaFile: batchJsonSchemaFile,
    validDir: "examples/ingestion/valid",
    invalidDir: "examples/ingestion/invalid",
    invalidCheck: "schema",
  },
  "ingestion-batch push|--erase": {
    kind: "json",
    schemaFile: erasureJsonSchemaFile,
    validDir: "examples/ingestion/erasure/valid",
    invalidDir: "examples/ingestion/erasure/invalid",
    invalidCheck: "schema",
  },
  "note edit apply|--edit-file": {
    kind: "json",
    schemaFile: noteEditJsonSchemaFile,
    validDir: "examples/note-edit/valid",
    invalidDir: "examples/note-edit/invalid",
    invalidCheck: "note-edit-parser",
  },
  "note edit plan|--edit-file": {
    kind: "json",
    schemaFile: noteEditJsonSchemaFile,
    validDir: "examples/note-edit/valid",
    invalidDir: "examples/note-edit/invalid",
    invalidCheck: "note-edit-parser",
  },
  "chapter apply|--draft": {
    kind: "non-json",
    format: "plain-text",
    reason: "Plain-form relationship chapter draft audited before writing.",
  },
  "chapter plan|--draft": {
    kind: "non-json",
    format: "plain-text",
    reason: "Plain-form relationship chapter draft audited against the plan.",
  },
  "chapter reopen|--because-file": {
    kind: "non-json",
    format: "plain-text",
    reason: "Single-line plain UTF-8 reason explaining why a chapter reopens.",
  },
  "reflection add|--text-file": {
    kind: "non-json",
    format: "plain-text",
    reason: "Plain UTF-8 reflection words capped at 16 KiB.",
  },
  "weekly-log apply|--draft": {
    kind: "non-json",
    format: "tsv",
    reason:
      "Headerless TSV file of weekly log rows to audit, seal, and append.",
  },
  "weekly-log plan|--draft": {
    kind: "non-json",
    format: "tsv",
    reason: "Headerless TSV file of weekly log rows to audit before appending.",
  },
};

export function readRepoJson(relativePath: string): Record<string, unknown> {
  return parseJsonRecord(
    readFileSync(join(root, relativePath), "utf8"),
    relativePath,
  );
}

function listJsonFiles(relativeDir: string): readonly string[] {
  return readdirSync(join(root, relativeDir))
    .filter((entry) => entry.endsWith(".json"))
    .toSorted(compareCodeUnits);
}

function collectOptionsFromCommand(input: {
  readonly route: string;
  readonly rawOptions: readonly unknown[];
  readonly optionMap: Map<string, SurfaceOptionRecord>;
}): void {
  for (const rawOption of input.rawOptions) {
    const option = readRecord(rawOption, "option");
    const name = readString(option["name"], "option.name");
    const summary = readString(option["summary"], "option.summary");
    const optionKey = `${input.route}|${name}`;
    if (!input.optionMap.has(optionKey)) {
      input.optionMap.set(optionKey, { route: input.route, name, summary });
    }
  }
}

function collectCommandsFromDiscovery(input: {
  readonly surface: Record<string, unknown>;
  readonly key: "discovery" | "fixtureDiscovery";
  readonly routeSet: Set<string>;
  readonly optionMap: Map<string, SurfaceOptionRecord>;
}): void {
  const discovery = readRecord(input.surface[input.key], input.key);
  const result = readRecord(discovery["result"], `${input.key}.result`);
  const data = readRecord(result["data"], `${input.key}.result.data`);
  const commands = readList(data["commands"], `${input.key}.commands`);
  for (const [index, entry] of commands.entries()) {
    const record = readRecord(entry, `${input.key}.commands[${String(index)}]`);
    const cmd = readRecord(record["command"], "command");
    const routeWords = readStringArray(cmd["route"], "command.route");
    if (routeWords.length === 0 || (routeWords[0] ?? "").startsWith("-")) {
      continue;
    }
    const route = routeWords.join(" ");
    if (route !== "status") input.routeSet.add(route);

    const commandInput = readRecord(record["input"], "input");
    collectOptionsFromCommand({
      route,
      rawOptions: readList(commandInput["options"], "input.options"),
      optionMap: input.optionMap,
    });
  }
}

export function readSurfaceCommands(): {
  readonly routes: readonly string[];
  readonly options: readonly SurfaceOptionRecord[];
} {
  const surface = readRepoJson("recorded-surface.json");
  const routeSet = new Set<string>();
  const optionMap = new Map<string, SurfaceOptionRecord>();

  collectCommandsFromDiscovery({
    surface,
    key: "discovery",
    routeSet,
    optionMap,
  });
  collectCommandsFromDiscovery({
    surface,
    key: "fixtureDiscovery",
    routeSet,
    optionMap,
  });

  return {
    routes: [...routeSet].toSorted(compareCodeUnits),
    options: [...optionMap.values()].toSorted((left, right) =>
      compareCodeUnits(
        `${left.route}|${left.name}`,
        `${right.route}|${right.name}`,
      ),
    ),
  };
}

export function readSkillCorpusText(): string {
  const referencesDir = join(root, "skills", "wiki", "references");
  const files = [
    join(root, "skills", "wiki", "SKILL.md"),
    ...readdirSync(referencesDir)
      .filter((entry) => entry.endsWith(".md"))
      .toSorted(compareCodeUnits)
      .map((entry) => join(referencesDir, entry)),
  ];
  return files.map((filePath) => readFileSync(filePath, "utf8")).join("\n");
}

export function readAllReferenceFiles(): Record<string, string> {
  const referencesDir = join(root, "skills", "wiki", "references");
  const result: Record<string, string> = {};
  for (const file of readdirSync(referencesDir)
    .filter((entry) => entry.endsWith(".md"))
    .toSorted(compareCodeUnits)) {
    result[file] = readFileSync(join(referencesDir, file), "utf8");
  }
  return result;
}

export function findUndocumentedRoutes(input: {
  readonly routes: readonly string[];
  readonly skillCorpus: string;
}): readonly string[] {
  return input.routes.filter((route) => {
    const escaped = route.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const backtickPattern = new RegExp(`\`${escaped}(?:\\s[^\`]*)?\``);
    return !backtickPattern.test(input.skillCorpus);
  });
}

export function isFileBackedOption(option: SurfaceOptionRecord): boolean {
  if (option.name === "--wiki") return false;
  return (
    fileOptionNamePattern.test(option.name) ||
    fileOptionSummaryPattern.test(option.summary)
  );
}

type FileOptionFixtureReaders = {
  readonly readJson: (relativePath: string) => Record<string, unknown>;
  readonly listJsonFiles: (relativeDir: string) => readonly string[];
};

const defaultFixtureReaders: FileOptionFixtureReaders = {
  readJson: readRepoJson,
  listJsonFiles,
};

function isInvalidFixtureRejected(input: {
  readonly invalidCheck: Extract<
    FileOptionManifestEntry,
    { readonly kind: "json" }
  >["invalidCheck"];
  readonly doc: Record<string, unknown>;
  readonly validate: ReturnType<Ajv2020["compile"]>;
}): boolean {
  switch (input.invalidCheck) {
    case "schema":
      return !input.validate(input.doc);
    case "note-edit-parser":
      return !parseNoteEditChanges(input.doc).ok;
    default: {
      const unhandled: never = input.invalidCheck;
      return unhandled;
    }
  }
}

function auditJsonOptionFixtures(input: {
  readonly key: string;
  readonly entry: Extract<FileOptionManifestEntry, { readonly kind: "json" }>;
  readonly compiledSchemas: Map<string, ReturnType<Ajv2020["compile"]>>;
  readonly readers: FileOptionFixtureReaders;
}): readonly string[] {
  const failures: string[] = [];
  let validate = input.compiledSchemas.get(input.entry.schemaFile);
  if (validate === undefined) {
    validate = new Ajv2020({ strict: true }).compile(
      input.readers.readJson(input.entry.schemaFile),
    );
    input.compiledSchemas.set(input.entry.schemaFile, validate);
  }

  const validFiles = input.readers.listJsonFiles(input.entry.validDir);
  if (validFiles.length === 0) {
    failures.push(
      `${input.key}: no valid JSON fixtures in ${input.entry.validDir}`,
    );
  }
  for (const fileName of validFiles) {
    const doc = input.readers.readJson(`${input.entry.validDir}/${fileName}`);
    if (!validate(doc)) {
      failures.push(
        `${input.key}: valid fixture ${input.entry.validDir}/${fileName} failed ${input.entry.schemaFile}`,
      );
    }
  }

  const invalidFiles = input.readers.listJsonFiles(input.entry.invalidDir);
  if (invalidFiles.length === 0) {
    failures.push(
      `${input.key}: no invalid JSON fixtures in ${input.entry.invalidDir}`,
    );
  }
  for (const fileName of invalidFiles) {
    const doc = input.readers.readJson(`${input.entry.invalidDir}/${fileName}`);
    const rejected = isInvalidFixtureRejected({
      invalidCheck: input.entry.invalidCheck,
      doc,
      validate,
    });
    if (!rejected) {
      failures.push(
        `${input.key}: invalid fixture ${input.entry.invalidDir}/${fileName} was not rejected`,
      );
    }
  }
  return failures;
}

export function auditFileOptions(input: {
  readonly options: readonly SurfaceOptionRecord[];
  readonly manifest: Readonly<Record<string, FileOptionManifestEntry>>;
  readonly readers?: FileOptionFixtureReaders;
}): readonly string[] {
  const failures: string[] = [];
  const scanned = input.options.filter(isFileBackedOption);
  const scannedKeys = new Set<string>();
  const compiledSchemas = new Map<string, ReturnType<Ajv2020["compile"]>>();
  const readers = input.readers ?? defaultFixtureReaders;

  for (const option of scanned) {
    const key = `${option.route}|${option.name}`;
    scannedKeys.add(key);
    const entry = input.manifest[key];
    if (entry === undefined) {
      failures.push(`unclassified file-backed option: ${key}`);
      continue;
    }
    if (/\bJSON\b/i.test(option.summary) && entry.kind !== "json") {
      failures.push(
        `option summary mentions JSON but manifest kind is ${entry.kind}: ${key}`,
      );
      continue;
    }
    switch (entry.kind) {
      case "json":
        failures.push(
          ...auditJsonOptionFixtures({
            key,
            entry,
            compiledSchemas,
            readers,
          }),
        );
        break;
      case "non-json":
        break;
      default: {
        const unhandled: never = entry;
        failures.push(`unexpected manifest kind: ${String(unhandled)}`);
        break;
      }
    }
  }

  for (const manifestKey of Object.keys(input.manifest)) {
    if (!scannedKeys.has(manifestKey)) {
      failures.push(`stale file-option manifest entry: ${manifestKey}`);
    }
  }

  return failures;
}
