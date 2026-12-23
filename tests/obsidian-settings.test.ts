import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { baseFields } from "../src/shared/rules.ts";
import {
  expectedAppSettingsOracle,
  expectedCorePluginsOracle,
  expectedObsidianFilesOracle,
  expectedObsidianNoTrailingNewlineFilesOracle,
  expectedSavedViewFilesOracle,
  expectedTemplatesSettingsOracle,
} from "./support/example-oracles.ts";
import { collectFilesRecursively, compareCodeUnits } from "./support/files.ts";
import { readStringArray } from "./support/json.ts";
import {
  asRecord,
  removedFieldFindingsFor,
} from "./support/obsidian-saved-views.ts";
import {
  expectedAppearanceSettingsOracle,
  expectedObsidianPropertyTypes,
  expectedSnippetFoldersFrom,
  hideNonWikiFoldersSnippetFindingsFor,
  obsidianExamplesDir,
  readObsidianExampleJson,
  snippetRuleFor,
} from "./support/obsidian-snippets.ts";
import { root } from "./support/wiki.ts";

const examplesDir = join(root, "examples");

describe("shipped Obsidian settings", () => {
  test("ships the Obsidian settings files and CSS snippet with the expected keys and values", () => {
    expect<readonly string[]>(
      collectFilesRecursively(obsidianExamplesDir),
    ).toEqual(expectedObsidianFilesOracle);
    expect(readObsidianExampleJson("app.json")).toEqual(
      expectedAppSettingsOracle,
    );
    expect(readObsidianExampleJson("appearance.json")).toEqual(
      expectedAppearanceSettingsOracle,
    );
    expect(readObsidianExampleJson("core-plugins.json")).toEqual(
      expectedCorePluginsOracle,
    );
    expect(readObsidianExampleJson("templates.json")).toEqual(
      expectedTemplatesSettingsOracle,
    );
  });

  test("app.json, appearance.json and core-plugins.json match Obsidian's written bytes and end without a trailing newline", () => {
    const pinnedFiles: readonly (readonly [string, unknown])[] = [
      ["app.json", expectedAppSettingsOracle],
      ["appearance.json", expectedAppearanceSettingsOracle],
      ["core-plugins.json", expectedCorePluginsOracle],
    ];
    for (const [fileName, oracle] of pinnedFiles) {
      const raw = readFileSync(join(obsidianExamplesDir, fileName), "utf8");
      expect(raw).toBe(JSON.stringify(oracle, null, 2));
    }
    expect(
      Buffer.byteLength(
        readFileSync(join(obsidianExamplesDir, "appearance.json"), "utf8"),
        "utf8",
      ),
    ).toBe(83);
    for (const fileName of expectedObsidianNoTrailingNewlineFilesOracle) {
      const raw = readFileSync(join(obsidianExamplesDir, fileName), "utf8");
      expect(raw.endsWith("\n")).toBe(false);
      expect(raw.endsWith("}")).toBe(true);
    }
  });

  test("hide-non-wiki-folders.css matches app.json userIgnoreFilters with exact slash-free root data-path rules and refuses drift or non-exact selectors", () => {
    const appSettings = readObsidianExampleJson("app.json");
    const userIgnoreFilters = readStringArray(
      appSettings["userIgnoreFilters"],
      "examples/obsidian/app.json.userIgnoreFilters",
    );
    const rawSnippet = readFileSync(
      join(obsidianExamplesDir, "snippets/hide-non-wiki-folders.css"),
      "utf8",
    );
    expect(
      hideNonWikiFoldersSnippetFindingsFor(rawSnippet, userIgnoreFilters),
    ).toEqual([]);

    const expectedFolders = expectedSnippetFoldersFrom(userIgnoreFilters);
    expect(expectedFolders.length).toBeGreaterThan(1);

    for (const omittedFolder of expectedFolders) {
      const snippetMissingOne = expectedFolders
        .filter((folder) => folder !== omittedFolder)
        .map((folder) => snippetRuleFor(folder))
        .join("\n");
      expect(
        hideNonWikiFoldersSnippetFindingsFor(
          snippetMissingOne,
          userIgnoreFilters,
        ),
      ).toEqual([`missing folder in snippet: ${omittedFolder}`]);
    }

    const swappedFolders = [
      expectedFolders[1] ?? "",
      expectedFolders[0] ?? "",
      ...expectedFolders.slice(2),
    ];
    expect(
      hideNonWikiFoldersSnippetFindingsFor(
        swappedFolders.map((folder) => snippetRuleFor(folder)).join("\n"),
        userIgnoreFilters,
      ),
    ).toEqual([
      `folder order differs from userIgnoreFilters: expected [${expectedFolders.join(", ")}], got [${swappedFolders.join(", ")}]`,
    ]);

    for (const folder of expectedFolders) {
      const withNestedFolder = [
        ...expectedFolders.map((item) => snippetRuleFor(item)),
        snippetRuleFor(`wiki/${folder}`),
      ].join("\n");
      expect(
        hideNonWikiFoldersSnippetFindingsFor(
          withNestedFolder,
          userIgnoreFilters,
        ),
      ).toEqual([
        `rule ${String(expectedFolders.length + 1)}: data-path "wiki/${folder}" must be a root folder with no "/"`,
      ]);
    }

    for (const operator of ["^=", "*=", "$=", "~=", "|="]) {
      const nonExactRule = `.nav-folder:has(> .nav-folder-title[data-path${operator}"src"]) { display: none; }`;
      const brokenSnippet = expectedFolders
        .map((folder) =>
          folder === "src" ? nonExactRule : snippetRuleFor(folder),
        )
        .join("\n");
      expect(
        hideNonWikiFoldersSnippetFindingsFor(brokenSnippet, userIgnoreFilters),
      ).toEqual([
        'rule 2: expected exact root-folder rule .nav-folder:has(> .nav-folder-title[data-path="<folder>"]) { display: none; }',
        "missing folder in snippet: src",
      ]);
    }
  });

  test("types.json names exactly baseFields plus status and updated with Obsidian types", () => {
    const parsed = readObsidianExampleJson("types.json");
    expect(Object.keys(parsed)).toEqual(["types"]);
    const rawTypes = asRecord(parsed["types"]);
    expect(rawTypes).not.toBeNull();
    if (rawTypes === null) return;

    const expected = expectedObsidianPropertyTypes();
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
