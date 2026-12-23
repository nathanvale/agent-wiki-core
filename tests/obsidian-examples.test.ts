import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { baseFields } from "../src/shared/rules.ts";
import {
  expectedAboutThisViewNamesOracle,
  expectedProjectsViewNamesOracle,
  expectedResearchVariantsOracle,
  expectedResearchViewNamesOracle,
  expectedSavedViewFilesOracle,
} from "./support/example-oracles.ts";
import { readCoreExamples } from "./support/examples.ts";
import { compareCodeUnits } from "./support/files.ts";
import { readStringArray } from "./support/json.ts";
import {
  allowedSavedViewTopLevelKeysOracle,
  asRecord,
  extractNoteFieldReferences,
  extractReferencedFormulaNames,
  invalidLayoutFindingsFor,
  missingReplacedByFilterFindingsFor,
  olderThanViewNamesOf,
  parseSavedView,
  parseSavedViewText,
  readGlossaryStatusValues,
  readRawGroupOrderLines,
  removedFieldFindingsFor,
  replacedByFilterLineOracle,
  savedViewsDir,
  undeclaredFieldFindingsFor,
  viewNamesOf,
} from "./support/obsidian-saved-views.ts";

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

  test("every older-than view in research.base excludes replaced research in its and filter", () => {
    const researchView = parseSavedView("research.base");
    expect(olderThanViewNamesOf(researchView, "research.base")).toEqual([
      "Holiday research older than 30 days",
      "Product research older than a year",
    ]);
    expect(
      missingReplacedByFilterFindingsFor(researchView, "research.base"),
    ).toEqual([]);
  });

  test("older-than filter rule accepts replaced_by in filters.and and refuses omission or filters.or across generated research variants and ages", () => {
    const ages: readonly (readonly [string, string])[] = [
      ["30 days", "30d"],
      ["90 days", "90d"],
      ["a year", "1y"],
    ];
    for (const variant of expectedResearchVariantsOracle) {
      for (const [ageLabel, ageDuration] of ages) {
        const viewName = `${variant} research older than ${ageLabel}`;
        const validYaml = [
          "views:",
          "  - type: table",
          `    name: ${viewName}`,
          "    filters:",
          "      and:",
          `        - note.variant == "${variant}"`,
          `        - date(note.created) < today() - "${ageDuration}"`,
          `        - '${replacedByFilterLineOracle}'`,
        ].join("\n");
        expect(
          missingReplacedByFilterFindingsFor(
            parseSavedViewText(validYaml, "probe.base"),
            "probe.base",
          ),
        ).toEqual([]);

        const missingFilterYaml = [
          "views:",
          "  - type: table",
          `    name: ${viewName}`,
          "    filters:",
          "      and:",
          `        - note.variant == "${variant}"`,
          `        - date(note.created) < today() - "${ageDuration}"`,
        ].join("\n");
        expect(
          missingReplacedByFilterFindingsFor(
            parseSavedViewText(missingFilterYaml, "probe.base"),
            "probe.base",
          ),
        ).toEqual([
          `probe.base: view "${viewName}" is missing ${replacedByFilterLineOracle} in filters.and`,
        ]);

        const orFilterYaml = [
          "views:",
          "  - type: table",
          `    name: ${viewName}`,
          "    filters:",
          "      or:",
          `        - note.variant == "${variant}"`,
          `        - '${replacedByFilterLineOracle}'`,
        ].join("\n");
        expect(
          missingReplacedByFilterFindingsFor(
            parseSavedViewText(orFilterYaml, "probe.base"),
            "probe.base",
          ),
        ).toEqual([
          `probe.base: view "${viewName}" is missing ${replacedByFilterLineOracle} in filters.and`,
        ]);
      }
    }
  });
});
