import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { headerPattern } from "../src/shared/rules.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runCoreCli,
} from "./support/family-wiki.ts";
import { parseJsonRecord, readObject, readString } from "./support/json.ts";
import { runNoteCheck } from "./support/note-check.ts";
import { root } from "./support/wiki.ts";

type ExampleFamilyField = {
  readonly name: string;
  readonly value: string;
};

type ExampleHeading = {
  readonly name: string;
  readonly hint?: string;
  readonly optional: boolean;
  readonly afterVariants?: boolean;
};

type ExampleVariantHeading = {
  readonly name: string;
  readonly hint?: string;
};

type ExampleVariant = {
  readonly name: string;
  readonly headings: readonly ExampleVariantHeading[];
};

type ExampleFamily = {
  readonly family: string;
  readonly folder: string;
  readonly familyFields: readonly ExampleFamilyField[];
  readonly headings: readonly ExampleHeading[];
  readonly variants?: readonly ExampleVariant[];
};

const cliTimeoutMilliseconds = 10_000;

const expectedExampleFamilies: readonly string[] = [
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

const expectedResearchVariants: readonly string[] = [
  "engineering",
  "holiday",
  "product",
  "personal",
];

const expectedBaseHeaderFields: readonly string[] = [
  "family",
  "title",
  "summary",
  "created",
  "tags",
];

function readExampleField(value: unknown, path: string): ExampleFamilyField {
  const record = readObject(value, path, (entry, entryPath) => ({
    name: readString(entry["name"], `${entryPath}.name`),
    value: readString(entry["value"], `${entryPath}.value`),
  }));
  return { name: record.name, value: record.value };
}

function readExampleHeading(value: unknown, path: string): ExampleHeading {
  const record = readObject(value, path, (entry, entryPath) => {
    const optional = entry["optional"];
    if (typeof optional !== "boolean") {
      throw new Error(`Expected boolean at ${entryPath}.optional`);
    }
    const hint = entry["hint"];
    if (hint !== undefined && typeof hint !== "string") {
      throw new Error(`Expected string at ${entryPath}.hint`);
    }
    const afterVariants = entry["afterVariants"];
    if (afterVariants !== undefined && typeof afterVariants !== "boolean") {
      throw new Error(`Expected boolean at ${entryPath}.afterVariants`);
    }
    return {
      name: readString(entry["name"], `${entryPath}.name`),
      optional,
      ...(hint === undefined ? {} : { hint }),
      ...(afterVariants === undefined ? {} : { afterVariants }),
    };
  });
  return {
    name: record.name,
    optional: record.optional,
    ...(record.hint === undefined ? {} : { hint: record.hint }),
    ...(record.afterVariants === undefined
      ? {}
      : { afterVariants: record.afterVariants }),
  };
}

function readExampleVariantHeading(
  value: unknown,
  path: string,
): ExampleVariantHeading {
  const record = readObject(value, path, (entry, entryPath) => {
    const hint = entry["hint"];
    if (hint !== undefined && typeof hint !== "string") {
      throw new Error(`Expected string at ${entryPath}.hint`);
    }
    return {
      name: readString(entry["name"], `${entryPath}.name`),
      ...(hint === undefined ? {} : { hint }),
    };
  });
  return {
    name: record.name,
    ...(record.hint === undefined ? {} : { hint: record.hint }),
  };
}

function readExampleVariant(value: unknown, path: string): ExampleVariant {
  const record = readObject(value, path, (entry, entryPath) => {
    const rawHeadings = entry["headings"];
    if (!Array.isArray(rawHeadings)) {
      throw new Error(`Expected array at ${entryPath}.headings`);
    }
    return {
      name: readString(entry["name"], `${entryPath}.name`),
      headings: rawHeadings.map((item, index) =>
        readExampleVariantHeading(item, `${entryPath}.headings[${index}]`),
      ),
    };
  });
  return { name: record.name, headings: record.headings };
}

function readExampleFamily(value: unknown, path: string): ExampleFamily {
  const record = readObject(value, path, (entry, entryPath) => {
    const rawFields = entry["familyFields"];
    if (!Array.isArray(rawFields)) {
      throw new Error(`Expected array at ${entryPath}.familyFields`);
    }
    const rawHeadings = entry["headings"];
    if (!Array.isArray(rawHeadings)) {
      throw new Error(`Expected array at ${entryPath}.headings`);
    }
    const rawVariants = entry["variants"];
    if (rawVariants !== undefined && !Array.isArray(rawVariants)) {
      throw new Error(`Expected array at ${entryPath}.variants`);
    }
    return {
      family: readString(entry["family"], `${entryPath}.family`),
      folder: readString(entry["folder"], `${entryPath}.folder`),
      familyFields: rawFields.map((item, index) =>
        readExampleField(item, `${entryPath}.familyFields[${index}]`),
      ),
      headings: rawHeadings.map((item, index) =>
        readExampleHeading(item, `${entryPath}.headings[${index}]`),
      ),
      ...(rawVariants === undefined
        ? {}
        : {
            variants: rawVariants.map((item, index) =>
              readExampleVariant(item, `${entryPath}.variants[${index}]`),
            ),
          }),
    };
  });
  return {
    family: record.family,
    folder: record.folder,
    familyFields: record.familyFields,
    headings: record.headings,
    ...(record.variants === undefined ? {} : { variants: record.variants }),
  };
}

function loadExampleFamilies(): readonly ExampleFamily[] {
  const filePath = join(root, "examples/families.json");
  const parsed = parseJsonRecord(
    readFileSync(filePath, "utf8"),
    "examples/families.json",
  );
  const rawFamilies = parsed["families"];
  if (!Array.isArray(rawFamilies)) {
    throw new Error("Expected array at examples/families.json#families");
  }
  return rawFamilies.map((item, index) =>
    readExampleFamily(item, `examples/families.json#families[${index}]`),
  );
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

function buildValidNote(
  example: ExampleFamily,
  variant?: ExampleVariant,
): string {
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

function buildFixtureTable(example: ExampleFamily): Record<string, unknown> {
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
      expectedExampleFamilies,
    );

    const research = examples.find((entry) => entry.family === "research");
    expect(research).toBeDefined();
    expect<readonly string[] | undefined>(
      research?.variants?.map((variant) => variant.name),
    ).toEqual(expectedResearchVariants);

    const otherFamiliesWithVariants = examples
      .filter((entry) => entry.family !== "research")
      .filter((entry) => entry.variants !== undefined);
    expect(otherFamiliesWithVariants).toEqual([]);
  });

  test("renders base-field headers with no type and passes family check, family drift and note check for every family and variant", () => {
    const examples = loadExampleFamilies();
    expect(examples.length).toBe(expectedExampleFamilies.length);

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
        ...expectedBaseHeaderFields,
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
