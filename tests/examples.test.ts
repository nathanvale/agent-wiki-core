import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import type { Family, Variant } from "../src/family-table/rules.ts";
import { headerPattern } from "../src/shared/rules.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runCoreCli,
} from "./support/family-wiki.ts";
import { parseJson, readObject, readString } from "./support/json.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { root } from "./support/wiki.ts";

const cliTimeoutMilliseconds = 10_000;

const expectedExampleFamiliesOracle: readonly string[] = [
  "me",
  "organization",
  "person",
  "pet",
  "place",
  "product",
  "project",
  "reference",
  "system",
  "research",
];

const expectedResearchVariantsOracle: readonly string[] = [
  "engineering",
  "holiday",
  "product",
  "personal",
];

const baseHeaderFieldsOracle: readonly string[] = [
  "family",
  "title",
  "summary",
  "created",
  "tags",
];

function loadExampleFamilies(): readonly Family[] {
  const filePath = join(root, "examples/families.json");
  const parsed = parseJson(
    readFileSync(filePath, "utf8"),
    "examples/families.json",
  );
  const loaded = familyTableFrom(parsed);
  if (!loaded.ok) {
    throw new Error(`Invalid examples/families.json: ${loaded.detail}`);
  }
  return loaded.table.families;
}

function headerFieldNamesOf(templateText: string): readonly string[] {
  const match = headerPattern.exec(templateText);
  if (match === null) return [];
  const headerBlock = match[1] ?? "";
  return headerBlock
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => line.slice(0, line.indexOf(":")));
}

function buildValidNote(example: Family, variant?: Variant): string {
  const label =
    variant === undefined
      ? example.family
      : `${example.family} ${variant.name}`;
  const headerLines = [
    "---",
    `family: ${example.family}`,
    `title: "Sample ${label}"`,
    `summary: "Sample note for the ${label} example."`,
    'created: "2026-11-28"',
    "tags: [example-wiki]",
  ];
  if (variant !== undefined) {
    headerLines.push(`variant: ${variant.name}`);
  }
  for (const field of example.familyFields) {
    const value = field.value.replaceAll("{{date}}", "2026-11-28");
    headerLines.push(`${field.name}: ${value}`);
  }
  headerLines.push("---", "", `# Sample ${label}`);

  const beforeVariantHeadings = example.headings.filter(
    (heading) => heading.afterVariants !== true,
  );
  const afterVariantHeadings = example.headings.filter(
    (heading) => heading.afterVariants === true,
  );
  const sectionNames = [
    ...beforeVariantHeadings.map((heading) => heading.name),
    ...(variant?.headings.map((heading) => heading.name) ?? []),
    ...afterVariantHeadings.map((heading) => heading.name),
  ];

  const lines = [...headerLines];
  for (const sectionName of sectionNames) {
    lines.push(
      "",
      `## ${sectionName}`,
      "",
      `Sample content for ${sectionName}.`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function buildFixtureTable(example: Family): Record<string, unknown> {
  return {
    baseTag: "example-wiki",
    discoveryTags: ["general", "planning"],
    tagLimit: 2,
    summaryMaxLength: 200,
    unfiledFolder: "wiki/inbox/",
    familyFreeFolders: ["wiki/inbox/"],
    families: [example],
  };
}

function renderTemplatesFor(
  table: Record<string, unknown>,
): Record<string, string> {
  const renderWiki = familyWikiFixture({ table });
  const renderRun = runCoreCli(
    ["family", "render", "--wiki", renderWiki],
    cliTimeoutMilliseconds,
  );
  expect(renderRun.exitCode).toBe(0);
  expect(renderRun.envelope.result.commandIdentity).toBe(
    "agent-wiki-core.family.render",
  );
  expect(renderRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  expect(renderRun.envelope.result.data).not.toBeNull();
  const data = renderRun.envelope.result.data ?? {};
  const rawTemplates = readObject(
    data["familyTemplates"],
    "familyTemplates",
    (record) => record,
  );
  const templates: Record<string, string> = {};
  for (const [templatePath, content] of Object.entries(rawTemplates)) {
    templates[templatePath] = readString(
      content,
      `familyTemplates[${templatePath}]`,
    );
  }
  return templates;
}

describe("shipped example families", () => {
  test("ships the ten reviewed families and the research family's four variants", () => {
    const examples = loadExampleFamilies();
    expect<readonly string[]>(examples.map((entry) => entry.family)).toEqual(
      expectedExampleFamiliesOracle,
    );

    const research = examples.find((entry) => entry.family === "research");
    expect(research).toBeDefined();
    expect<readonly string[] | undefined>(
      research?.variants?.map((variant) => variant.name),
    ).toEqual(expectedResearchVariantsOracle);

    const otherFamiliesWithVariants = examples
      .filter((entry) => entry.family !== "research")
      .filter((entry) => entry.variants !== undefined);
    expect(otherFamiliesWithVariants).toEqual([]);
  });

  test("renders base-field headers with no type and passes family check, family drift and note check for every family and variant", () => {
    const examples = loadExampleFamilies();
    expect(examples.length).toBe(expectedExampleFamiliesOracle.length);

    for (const example of examples) {
      const table = buildFixtureTable(example);
      const renderedTemplates = renderTemplatesFor(table);

      const expectedTemplatePaths =
        example.variants === undefined
          ? [`templates/${example.family}.md`]
          : example.variants.map(
              (variant) => `templates/${example.family}-${variant.name}.md`,
            );
      expect(Object.keys(renderedTemplates)).toEqual(expectedTemplatePaths);

      const expectedHeaderFields = [
        ...baseHeaderFieldsOracle,
        ...(example.variants === undefined ? [] : ["variant"]),
        ...example.familyFields.map((field) => field.name),
      ];
      for (const templateText of Object.values(renderedTemplates)) {
        const fields = headerFieldNamesOf(templateText);
        expect(fields).toEqual(expectedHeaderFields);
        expect(fields).not.toContain("type");
      }

      const notes: Record<string, string> = {};
      if (example.variants === undefined) {
        notes[`${example.folder}sample-${example.family}.md`] =
          buildValidNote(example);
      } else {
        for (const variant of example.variants) {
          notes[
            `${example.folder}sample-${example.family}-${variant.name}.md`
          ] = buildValidNote(example, variant);
        }
      }

      const wiki = familyWikiFixture({
        table,
        templates: renderedTemplates,
        notes,
      });

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki], cliTimeoutMilliseconds),
      );
      expect(familyCheck.exitCode).toBe(0);
      expect(familyCheck.commandIdentity).toBe("agent-wiki-core.family.check");
      expect(familyCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyCheck.notes).toBe(Object.keys(notes).length);
      expect(familyCheck.findings).toEqual([]);

      const familyDrift = runCoreCli(
        ["family", "drift", "--wiki", wiki],
        cliTimeoutMilliseconds,
      );
      expect(familyDrift.exitCode).toBe(0);
      expect(familyDrift.envelope.result.commandIdentity).toBe(
        "agent-wiki-core.family.drift",
      );
      expect(familyDrift.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyDrift.envelope.result.data).toEqual({ findings: [] });

      const noteCheck = runNoteCheck(
        ["--wiki", wiki],
        {},
        root,
        cliTimeoutMilliseconds,
      );
      expect(noteCheck.exitCode).toBe(0);
      expect(noteCheck.envelope.result.commandIdentity).toBe(
        "agent-wiki-core.note.check",
      );
      expect(noteCheck.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(noteCheck.envelope.result.data).toMatchObject({
        filesChecked:
          Object.keys(renderedTemplates).length + Object.keys(notes).length,
        findingCount: 0,
        findings: [],
      });
    }
  });
});
