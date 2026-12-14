import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { baseFields } from "../src/shared/rules.ts";
import {
  expectedObsidianFilesOracle,
  expectedSavedViewFilesOracle,
} from "./support/example-oracles.ts";
import { readCoreExamples } from "./support/examples.ts";
import { collectFilesRecursively, compareCodeUnits } from "./support/files.ts";
import { parseJsonRecord, readStringArray } from "./support/json.ts";
import { root } from "./support/wiki.ts";

const examplesDir = join(root, "examples");
const obsidianDir = join(examplesDir, "obsidian");
const savedViewsDir = join(examplesDir, "saved-views");

const allowedSavedViewTopLevelKeysOracle = new Set<string>([
  "filters",
  "formulas",
  "properties",
  "summaries",
  "views",
]);

const expectedAppSettingsOracle = {
  useMarkdownLinks: true,
  newLinkFormat: "relative",
  alwaysUpdateLinks: true,
  attachmentFolderPath: "./attachments",
  newFileLocation: "folder",
  newFileFolderPath: "wiki/inbox",
  userIgnoreFilters: [
    "node_modules/",
    "src/",
    "tests/",
    "scripts/",
    "config/",
    "coverage/",
    "dist/",
  ],
  propertiesInDocument: "visible",
};

const expectedCorePluginsOracle = {
  "file-explorer": true,
  "global-search": true,
  switcher: true,
  backlink: true,
  "outgoing-link": true,
  "tag-pane": true,
  properties: true,
  "page-preview": true,
  templates: true,
  bases: true,
  outline: true,
  "command-palette": true,
  bookmarks: true,
  "file-recovery": true,
  "daily-notes": false,
  sync: false,
  publish: false,
  graph: true,
  canvas: true,
  footnotes: false,
  "note-composer": true,
  "slash-command": false,
  "editor-status": true,
  "zk-prefixer": false,
  "random-note": false,
  "word-count": true,
  slides: false,
  "audio-recorder": false,
  workspaces: false,
  webviewer: false,
};

const expectedObsidianNoTrailingNewlineFilesOracle: readonly string[] = [
  "app.json",
  "core-plugins.json",
];

const expectedTemplatesSettingsOracle = {
  folder: "templates",
  dateFormat: "YYYY-MM-DD",
};

const expectedResearchViewNamesOracle: readonly string[] = [
  "Recorded this week",
  "Current answers",
  "Superseded",
  "Holiday research older than 30 days",
  "Product research older than a year",
  "Personal content",
  "By month",
  "By variant",
];

const expectedAboutThisViewNamesOracle: readonly string[] = [
  "Research about this note",
];

function sortedNamesIn(folder: string): string[] {
  return readdirSync(folder).sort(compareCodeUnits);
}

function readObsidianJson(fileName: string): Record<string, unknown> {
  const fullPath = join(obsidianDir, fileName);
  return parseJsonRecord(
    readFileSync(fullPath, "utf8"),
    `examples/obsidian/${fileName}`,
  );
}

function obsidianTypeForBaseField(field: string): string {
  if (field === "tags") return "tags";
  if (field === "aliases") return "aliases";
  if (field === "created") return "date";
  return "text";
}

function expectedPropertyTypes(): Record<string, string> {
  const types: Record<string, string> = {};
  for (const field of Object.keys(baseFields)) {
    types[field] = obsidianTypeForBaseField(field);
  }
  types["status"] = "text";
  types["updated"] = "date";
  return types;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  return Object.fromEntries(Object.entries(value));
}

function parseSavedView(fileName: string): Record<string, unknown> {
  const fullPath = join(savedViewsDir, fileName);
  const parsed: unknown = Bun.YAML.parse(readFileSync(fullPath, "utf8"));
  const record = asRecord(parsed);
  if (record === null) {
    throw new Error(
      `Expected YAML mapping in examples/saved-views/${fileName}`,
    );
  }
  return record;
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

function extractNoteFieldReferences(view: Record<string, unknown>): string[] {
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

function extractReferencedFormulaNames(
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

function viewNamesOf(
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

function removedFieldFindingsFor(relativeFile: string, text: string): string[] {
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
    if (isSavedView && /^\s*-\s+type:\s+table\s*$/.test(line)) continue;
    findings.push(`${relativeFile}:${index + 1}: unexpected type: declaration`);
  }
  return findings;
}

describe("shipped Obsidian settings", () => {
  test("ships the four Obsidian settings files with the expected keys and values", () => {
    expect<readonly string[]>(sortedNamesIn(obsidianDir)).toEqual(
      expectedObsidianFilesOracle,
    );
    expect(readObsidianJson("app.json")).toEqual(expectedAppSettingsOracle);
    expect(readObsidianJson("core-plugins.json")).toEqual(
      expectedCorePluginsOracle,
    );
    expect(readObsidianJson("templates.json")).toEqual(
      expectedTemplatesSettingsOracle,
    );
  });

  test("app.json and core-plugins.json match Obsidian's written bytes and end without a trailing newline", () => {
    const rawApp = readFileSync(join(obsidianDir, "app.json"), "utf8");
    const rawCorePlugins = readFileSync(
      join(obsidianDir, "core-plugins.json"),
      "utf8",
    );

    expect(rawApp).toBe(JSON.stringify(expectedAppSettingsOracle, null, 2));
    expect(rawCorePlugins).toBe(
      JSON.stringify(expectedCorePluginsOracle, null, 2),
    );
    for (const fileName of expectedObsidianNoTrailingNewlineFilesOracle) {
      const raw = readFileSync(join(obsidianDir, fileName), "utf8");
      expect(raw.endsWith("\n")).toBe(false);
      expect(raw.endsWith("}")).toBe(true);
    }
  });

  test("types.json names exactly baseFields plus status and updated with Obsidian types", () => {
    const parsed = readObsidianJson("types.json");
    expect(Object.keys(parsed)).toEqual(["types"]);
    const rawTypes = asRecord(parsed["types"]);
    expect(rawTypes).not.toBeNull();
    if (rawTypes === null) return;

    const expected = expectedPropertyTypes();
    expect(Object.keys(baseFields).length).toBeGreaterThan(0);
    expect(Object.keys(rawTypes).sort(compareCodeUnits)).toEqual(
      Object.keys(expected).sort(compareCodeUnits),
    );
    expect(rawTypes).toEqual(expected);
  });

  test("the ingestion examples folder skips only the type key rule", () => {
    expect(
      removedFieldFindingsFor(
        "ingestion/batch-v1.schema.json",
        '{ "type": "object", "note": "note.type", "x": "research_type" }',
      ),
    ).toEqual([
      "ingestion/batch-v1.schema.json: contains research_type",
      "ingestion/batch-v1.schema.json: contains removed type field",
    ]);
    expect(
      removedFieldFindingsFor(
        "ingestion/batch-v1.schema.json",
        '{ "type": "object" }',
      ),
    ).toEqual([]);
    expect(
      removedFieldFindingsFor(
        "saved-views/research.base.json",
        '{ "type": "object" }',
      ),
    ).toEqual(["saved-views/research.base.json: contains removed type field"]);
  });

  test("note-edit/edit-file.schema.json skips only the type key rule", () => {
    expect(
      removedFieldFindingsFor(
        "note-edit/edit-file.schema.json",
        '{ "type": "object", "note": "note.type", "x": "research_type" }',
      ),
    ).toEqual([
      "note-edit/edit-file.schema.json: contains research_type",
      "note-edit/edit-file.schema.json: contains removed type field",
    ]);
    expect(
      removedFieldFindingsFor(
        "note-edit/edit-file.schema.json",
        '{ "type": "object" }',
      ),
    ).toEqual([]);
    expect(
      removedFieldFindingsFor(
        "note-edit/valid/header-only.json",
        '{ "type": "object" }',
      ),
    ).toEqual([
      "note-edit/valid/header-only.json: contains removed type field",
    ]);
  });

  test("no file under examples/ names removed header fields", () => {
    const files = collectFilesRecursively(examplesDir);
    expect(files).toContain("families.json");
    for (const fileName of expectedObsidianFilesOracle) {
      expect(files).toContain(`obsidian/${fileName}`);
    }
    for (const fileName of expectedSavedViewFilesOracle) {
      expect(files).toContain(`saved-views/${fileName}`);
    }

    const forbiddenFindings = files.flatMap((relativeFile) =>
      removedFieldFindingsFor(
        relativeFile,
        readFileSync(join(examplesDir, relativeFile), "utf8"),
      ),
    );
    expect(forbiddenFindings).toEqual([]);
  });
});

describe("shipped saved views", () => {
  test("each saved view parses as YAML with known top-level keys, base fields only, used formulas and markdown filter", () => {
    expect<readonly string[]>(sortedNamesIn(savedViewsDir)).toEqual(
      expectedSavedViewFilesOracle,
    );
    const knownBaseFields = new Set<string>(Object.keys(baseFields));

    for (const fileName of expectedSavedViewFilesOracle) {
      const view = parseSavedView(fileName);
      const topLevelKeys = Object.keys(view);
      expect(topLevelKeys.length).toBeGreaterThan(0);
      for (const key of topLevelKeys) {
        expect(allowedSavedViewTopLevelKeysOracle.has(key)).toBe(true);
      }

      const referencedFields = extractNoteFieldReferences(view);
      expect(referencedFields.length).toBeGreaterThan(0);
      for (const field of referencedFields) {
        expect(knownBaseFields.has(field)).toBe(true);
      }

      const rawFormulas = asRecord(view["formulas"]);
      expect(rawFormulas).not.toBeNull();
      if (rawFormulas !== null) {
        const definedFormulas = Object.keys(rawFormulas);
        expect(definedFormulas.length).toBeGreaterThan(0);
        const usedFormulas = extractReferencedFormulaNames(view);
        for (const formulaName of definedFormulas) {
          expect(usedFormulas.has(formulaName)).toBe(true);
        }
      }

      const rawFilters = asRecord(view["filters"]);
      expect(rawFilters).not.toBeNull();
      if (rawFilters !== null) {
        const andFilters = readStringArray(
          rawFilters["and"],
          `examples/saved-views/${fileName}.filters.and`,
        );
        expect(andFilters).toContain('file.ext == "md"');
      }
    }
  });

  test("saved views declare the expected table views and subject-note link filter", () => {
    const researchView = parseSavedView("research.base");
    expect<readonly string[]>(
      viewNamesOf(researchView, "research.base"),
    ).toEqual(expectedResearchViewNamesOracle);
    const researchViews = researchView["views"];
    expect(Array.isArray(researchViews)).toBe(true);
    if (Array.isArray(researchViews)) {
      const recordedThisWeek = researchViews
        .map((entry) => asRecord(entry))
        .find((entry) => entry?.["name"] === "Recorded this week");
      expect(recordedThisWeek?.["groupBy"]).toEqual({
        property: "variant",
        direction: "ASC",
      });
    }

    const aboutThisView = parseSavedView("research-about-this.base");
    expect<readonly string[]>(
      viewNamesOf(aboutThisView, "research-about-this.base"),
    ).toEqual(expectedAboutThisViewNamesOracle);
    const rawFilters = asRecord(aboutThisView["filters"]);
    expect(rawFilters).not.toBeNull();
    if (rawFilters !== null) {
      const andFilters = readStringArray(
        rawFilters["and"],
        "examples/saved-views/research-about-this.base.filters.and",
      );
      expect(andFilters).toContain("file.hasLink(this.file)");
    }
  });

  test("By variant groups by variant, sorts by created descending, and matches the research example's variant order followed by null", () => {
    const researchExample = readCoreExamples().find(
      (entry) => entry.family === "research",
    );
    expect(researchExample?.variants).toBeDefined();
    const expectedVariants = researchExample?.variants ?? [];
    expect(expectedVariants.length).toBeGreaterThan(0);
    const expectedGroupOrder: readonly (string | null)[] = [
      ...expectedVariants.map((variant) => variant.name),
      null,
    ];

    const researchView = parseSavedView("research.base");
    const researchViews = researchView["views"];
    expect(Array.isArray(researchViews)).toBe(true);
    if (!Array.isArray(researchViews)) return;

    const byVariant = researchViews
      .map((entry) => asRecord(entry))
      .find((entry) => entry?.["name"] === "By variant");
    expect(byVariant).toBeDefined();
    expect(byVariant?.["groupBy"]).toEqual({
      property: "variant",
      direction: "ASC",
    });
    expect(byVariant?.["sort"]).toEqual([
      {
        property: "created",
        direction: "DESC",
      },
    ]);
    expect(byVariant?.["groupOrder"]).toEqual(expectedGroupOrder);
  });
});
