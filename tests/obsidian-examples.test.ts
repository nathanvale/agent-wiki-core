import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { baseFields } from "../src/shared/rules.ts";
import {
  expectedAboutThisViewNamesOracle,
  expectedAppSettingsOracle,
  expectedCorePluginsOracle,
  expectedObsidianFilesOracle,
  expectedObsidianNoTrailingNewlineFilesOracle,
  expectedProjectsViewNamesOracle,
  expectedResearchViewNamesOracle,
  expectedSavedViewFilesOracle,
  expectedTemplatesSettingsOracle,
} from "./support/example-oracles.ts";
import { readCoreExamples } from "./support/examples.ts";
import { collectFilesRecursively, compareCodeUnits } from "./support/files.ts";
import { readStringArray } from "./support/json.ts";
import {
  allowedSavedViewTopLevelKeysOracle,
  asRecord,
  extractNoteFieldReferences,
  extractReferencedFormulaNames,
  invalidLayoutFindingsFor,
  parseSavedView,
  parseSavedViewText,
  readGlossaryStatusValues,
  readRawGroupOrderLines,
  removedFieldFindingsFor,
  savedViewsDir,
  undeclaredFieldFindingsFor,
  viewNamesOf,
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

describe("shipped saved views", () => {
  test("each saved view parses as YAML with known top-level keys, allowed layouts, declared fields, used formulas and markdown filter", () => {
    expect<readonly string[]>(
      readdirSync(savedViewsDir).sort(compareCodeUnits),
    ).toEqual(expectedSavedViewFilesOracle);
    const knownBaseFields = new Set<string>(Object.keys(baseFields));
    const exampleFamilies = readCoreExamples();

    for (const fileName of expectedSavedViewFilesOracle) {
      const view = parseSavedView(fileName);
      const topLevelKeys = Object.keys(view);
      expect(topLevelKeys.length).toBeGreaterThan(0);
      for (const key of topLevelKeys) {
        expect(allowedSavedViewTopLevelKeysOracle.has(key)).toBe(true);
      }

      expect(invalidLayoutFindingsFor(view, fileName)).toEqual([]);

      const referencedFields = extractNoteFieldReferences(view);
      expect(referencedFields.length).toBeGreaterThan(0);
      expect(
        undeclaredFieldFindingsFor(
          view,
          fileName,
          knownBaseFields,
          exampleFamilies,
        ),
      ).toEqual([]);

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

  test("saved-view layout rule accepts table and kanban and refuses every other layout", () => {
    for (const layout of ["table", "kanban"]) {
      const yaml = `views:\n  - type: ${layout}\n    name: Allowed\n`;
      expect(removedFieldFindingsFor("saved-views/probe.base", yaml)).toEqual(
        [],
      );
      expect(
        invalidLayoutFindingsFor(
          parseSavedViewText(yaml, "probe.base"),
          "probe.base",
        ),
      ).toEqual([]);
    }

    for (const layout of ["list", "cards", "board", "calendar", "grid"]) {
      const yaml = `views:\n  - type: ${layout}\n    name: Disallowed\n`;
      expect(
        removedFieldFindingsFor("saved-views/probe.base", yaml).length,
      ).toBeGreaterThan(0);
      expect(
        invalidLayoutFindingsFor(
          parseSavedViewText(yaml, "probe.base"),
          "probe.base",
        ),
      ).toEqual([`probe.base: view 1 has disallowed layout ${layout}`]);
    }
  });

  test("saved-view field rule accepts each example family's declared fields and refuses undeclared or other-family fields", () => {
    const knownBaseFields = new Set<string>(Object.keys(baseFields));
    const exampleFamilies = readCoreExamples();
    expect(exampleFamilies.length).toBeGreaterThan(0);

    for (const family of exampleFamilies) {
      const folderWithoutSlash = family.folder.replace(/\/$/, "");
      const ownFieldLines = family.familyFields.map(
        (field) => `  note.${field.name}:\n    displayName: ${field.name}`,
      );
      const validYaml = [
        "filters:",
        "  and:",
        `    - file.inFolder("${folderWithoutSlash}")`,
        '    - file.ext == "md"',
        "properties:",
        "  note.summary:",
        "    displayName: Summary",
        ...ownFieldLines,
        "views:",
        "  - type: table",
        "    name: Probe",
      ].join("\n");
      expect(
        undeclaredFieldFindingsFor(
          parseSavedViewText(validYaml, `${family.family}.base`),
          `${family.family}.base`,
          knownBaseFields,
          exampleFamilies,
        ),
      ).toEqual([]);

      const undeclaredYaml = [
        validYaml.replace(
          "properties:",
          "properties:\n  note.undeclared_field:\n    displayName: Undeclared",
        ),
      ].join("\n");
      expect(
        undeclaredFieldFindingsFor(
          parseSavedViewText(undeclaredYaml, `${family.family}.base`),
          `${family.family}.base`,
          knownBaseFields,
          exampleFamilies,
        ),
      ).toEqual([
        `${family.family}.base: reads undeclared field undeclared_field`,
      ]);

      const ownFieldNames = new Set(
        family.familyFields.map((field) => field.name),
      );
      if (!ownFieldNames.has("status")) {
        const crossFamilyYaml = validYaml.replace(
          "properties:",
          "properties:\n  note.status:\n    displayName: Status",
        );
        expect(
          undeclaredFieldFindingsFor(
            parseSavedViewText(crossFamilyYaml, `${family.family}.base`),
            `${family.family}.base`,
            knownBaseFields,
            exampleFamilies,
          ),
        ).toEqual([`${family.family}.base: reads undeclared field status`]);
      }
    }
  });

  test("saved views declare the expected table views, kanban board and subject-note link filter", () => {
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

    const projectsView = parseSavedView("projects.base");
    expect<readonly string[]>(
      viewNamesOf(projectsView, "projects.base"),
    ).toEqual(expectedProjectsViewNamesOracle);
    const projectsFilters = asRecord(projectsView["filters"]);
    expect(projectsFilters).not.toBeNull();
    if (projectsFilters !== null) {
      const andFilters = readStringArray(
        projectsFilters["and"],
        "examples/saved-views/projects.base.filters.and",
      );
      expect(andFilters).toEqual([
        'file.inFolder("wiki/projects")',
        'file.ext == "md"',
      ]);
    }
    const projectsViews = projectsView["views"];
    expect(Array.isArray(projectsViews)).toBe(true);
    if (Array.isArray(projectsViews)) {
      const board = asRecord(projectsViews[0]);
      expect(board?.["type"]).toBe("kanban");
      expect(board?.["groupBy"]).toEqual({
        property: "status",
        direction: "ASC",
      });
      expect(board?.["groupOrder"]).toEqual(readGlossaryStatusValues());
      expect(board?.["order"]).toEqual(["formula.Note", "summary", "updated"]);
    }
  });

  test("By variant groups by variant, sorts by created descending, and matches the research example's variant order followed by Obsidian's empty item", () => {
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
    expect(readRawGroupOrderLines("research.base", "By variant")).toEqual([
      ...expectedVariants.map((variant) => `      - ${variant.name}`),
      "      - ",
    ]);
  });
});
