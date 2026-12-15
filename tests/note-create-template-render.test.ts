import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { readObject, readRecordArray, readString } from "./support/json.ts";
import {
  authoringWikiTable,
  createNoteCli,
  expectCleanNoteCheck,
} from "./support/note-create.ts";
import { fixedTestDay } from "./support/seal-check.ts";

function generatedFamilyDefinition(
  familyName: string,
  hasVariants: boolean,
  hint: string | undefined,
) {
  const hintField = hint === undefined ? {} : { hint };
  const baseHeadings = [
    { name: "Required Before", ...hintField, optional: false },
    { name: "Optional Before", ...hintField, optional: true },
  ];
  const afterHeadings = hasVariants
    ? [
        {
          name: "Required After",
          ...hintField,
          optional: false,
          afterVariants: true,
        },
        {
          name: "Optional After",
          ...hintField,
          optional: true,
          afterVariants: true,
        },
      ]
    : [];
  const variantEntry = hasVariants
    ? {
        variants: [
          {
            name: "alpha",
            headings: [
              { name: "Variant Hinted", ...hintField },
              { name: "Variant Plain" },
            ],
          },
        ],
      }
    : {};
  return {
    family: familyName,
    folder: `wiki/${familyName}/`,
    familyFields: [{ name: "status", value: "seed" }],
    headings: [...baseHeadings, ...afterHeadings],
    ...variantEntry,
  };
}

function expectedGeneratedRecord(
  familyName: string,
  hasVariants: boolean,
): string {
  const title = `Sample ${familyName}`;
  const headerLines = [
    "---",
    `family: ${familyName}`,
    `title: "${title}"`,
    `summary: "${title}"`,
    `created: "${fixedTestDay}"`,
    "tags: [example-wiki]",
    ...(hasVariants ? ["variant: alpha"] : []),
    "status: seed",
    "---",
  ];
  const headings = hasVariants
    ? ["Required Before", "Variant Hinted", "Variant Plain", "Required After"]
    : ["Required Before"];
  const body = [`# ${title}`, ...headings.map((name) => `## ${name}`)].join(
    "\n\n",
  );
  return `${headerLines.join("\n")}\n\n${body}\n`;
}

function expectedGeneratedTemplate(
  familyName: string,
  hasVariants: boolean,
  hint: string | undefined,
): string {
  const headerLines = [
    "---",
    `family: ${familyName}`,
    'title: "{{title}}"',
    'summary: ""',
    `created: "${fixedTestDay}"`,
    "tags: [example-wiki]",
    ...(hasVariants ? ["variant: alpha"] : []),
    "status: seed",
    "---",
  ];
  const filledHint =
    hint !== undefined && hint.trim() !== ""
      ? hint.replaceAll("{{date}}", fixedTestDay)
      : undefined;
  const withHint = (name: string) =>
    filledHint === undefined
      ? `## ${name}`
      : `## ${name}\n\n<!-- ${filledHint} -->`;
  const sections = hasVariants
    ? [
        withHint("Required Before"),
        withHint("Optional Before"),
        withHint("Variant Hinted"),
        "## Variant Plain",
        withHint("Required After"),
        withHint("Optional After"),
      ]
    : [withHint("Required Before"), withHint("Optional Before")];
  return `${headerLines.join("\n")}\n\n${["# {{title}}", ...sections].join("\n\n")}\n`;
}

function generatedFamilyExpectation(
  familyName: string,
  hasVariants: boolean,
  hint: string | undefined,
) {
  return {
    family: familyName,
    ...(hasVariants ? { variant: "alpha" } : {}),
    expectedRecordText: expectedGeneratedRecord(familyName, hasVariants),
    expectedTemplateText: expectedGeneratedTemplate(
      familyName,
      hasVariants,
      hint,
    ),
  };
}

function buildGeneratedHeadingTable() {
  const hintModes = [undefined, "", "Hint for {{title}} on {{date}}."] as const;
  const families = [];
  const expectations = [];
  let familyIndex = 0;
  for (const hasVariants of [false, true]) {
    for (const hint of hintModes) {
      familyIndex += 1;
      const familyName = `sample-${String(familyIndex)}`;
      families.push(generatedFamilyDefinition(familyName, hasVariants, hint));
      expectations.push(
        generatedFamilyExpectation(familyName, hasVariants, hint),
      );
    }
  }
  return {
    table: {
      baseTag: "example-wiki",
      discoveryTags: ["operations"],
      tagLimit: 2,
      summaryRequired: true,
      summaryMaxLength: 200,
      createdRequired: true,
      noteNames: "title",
      uniqueNoteNames: true,
      families,
    },
    expectations,
  };
}

describe("family template positive control and generated heading combinations", () => {
  test("positive control: family render and family drift keep template hints and optional headings", async () => {
    const wiki = familyWikiFixture({ table: authoringWikiTable });
    const cli = createNoteCli();

    const projectRender = await cli.inProcess([
      "family",
      "render",
      "--wiki",
      wiki,
      "--family",
      "project",
    ]);
    expect(projectRender.kind).toBe("envelope");
    if (projectRender.kind !== "envelope") return;
    expect(projectRender.exitCode, projectRender.envelope.message).toBe(0);
    const projectData = readObject(
      projectRender.envelope.result.data,
      "project render data",
      (record) => record,
    );
    const expectedProjectTemplate = [
      "---",
      "family: project",
      'title: "{{title}}"',
      'summary: ""',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "status: seed",
      `updated: "${fixedTestDay}"`,
      "---",
      "",
      "# {{title}}",
      "",
      "## Purpose",
      "",
      `<!-- Why {{title}} matters on ${fixedTestDay}. -->`,
      "",
      "## Scope",
      "",
      "## Close",
      "",
      "<!-- Record the closing outcome. -->",
      "",
      "## Open questions",
      "",
    ].join("\n");
    expect(readString(projectData["template"], "project template")).toBe(
      expectedProjectTemplate,
    );

    const studyRender = await cli.inProcess([
      "family",
      "render",
      "--wiki",
      wiki,
      "--family",
      "study",
      "--variant",
      "field",
    ]);
    expect(studyRender.kind).toBe("envelope");
    if (studyRender.kind !== "envelope") return;
    expect(studyRender.exitCode, studyRender.envelope.message).toBe(0);
    const studyData = readObject(
      studyRender.envelope.result.data,
      "study render data",
      (record) => record,
    );
    const expectedStudyFieldTemplate = [
      "---",
      "family: study",
      'title: "{{title}}"',
      'summary: ""',
      `created: "${fixedTestDay}"`,
      "tags: [example-wiki]",
      "variant: field",
      "status: seed",
      "---",
      "",
      "# {{title}}",
      "",
      "## Summary",
      "",
      "<!-- Short overview. -->",
      "",
      "## Appendix",
      "",
      "<!-- Extra notes. -->",
      "",
      "## Site",
      "",
      "<!-- Where observations happened. -->",
      "",
      "## Weather",
      "",
      "## Sources",
      "",
      "<!-- List primary sources. -->",
      "",
      "## Notes",
      "",
      "<!-- Optional scratchpad. -->",
      "",
    ].join("\n");
    expect(readString(studyData["template"], "study template")).toBe(
      expectedStudyFieldTemplate,
    );

    const allRender = await cli.inProcess(["family", "render", "--wiki", wiki]);
    expect(allRender.kind).toBe("envelope");
    if (allRender.kind !== "envelope") return;
    expect(allRender.exitCode, allRender.envelope.message).toBe(0);
    const allData = readObject(
      allRender.envelope.result.data,
      "all render data",
      (record) => record,
    );
    const renderedTemplates = readObject(
      allData["familyTemplates"],
      "familyTemplates",
      (record) => record,
    );
    expect(Object.keys(renderedTemplates).toSorted()).toEqual([
      "templates/project.md",
      "templates/study-desk.md",
      "templates/study-field.md",
    ]);
    mkdirSync(join(wiki, "templates"), { recursive: true });
    for (const [relativePath, content] of Object.entries(renderedTemplates)) {
      const text = readString(content, relativePath);
      expect(text).toContain("<!--");
      writeFileSync(join(wiki, relativePath), text);
    }

    const cleanDrift = await cli.inProcess(["family", "drift", "--wiki", wiki]);
    expect(cleanDrift.kind).toBe("envelope");
    if (cleanDrift.kind !== "envelope") return;
    expect(cleanDrift.exitCode, cleanDrift.envelope.message).toBe(0);
    const cleanDriftData = readObject(
      cleanDrift.envelope.result.data,
      "clean drift data",
      (record) => record,
    );
    expect(
      readRecordArray(
        cleanDriftData["findings"],
        "clean drift findings",
        (entry, path) => readString(entry["path"], `${path}.path`),
      ),
    ).toEqual([]);

    writeFileSync(
      join(wiki, "templates/project.md"),
      expectedProjectTemplate.replace(
        `<!-- Why {{title}} matters on ${fixedTestDay}. -->\n\n`,
        "",
      ),
    );
    const dirtyDrift = await cli.inProcess(["family", "drift", "--wiki", wiki]);
    expect(dirtyDrift.kind).toBe("envelope");
    if (dirtyDrift.kind !== "envelope") return;
    expect(dirtyDrift.exitCode, dirtyDrift.envelope.message).toBe(0);
    const dirtyDriftData = readObject(
      dirtyDrift.envelope.result.data,
      "dirty drift data",
      (record) => record,
    );
    const driftFindings = readRecordArray(
      dirtyDriftData["findings"],
      "dirty drift findings",
      (entry, path) => readString(entry["path"], `${path}.path`),
    );
    expect(driftFindings).toEqual(["templates/project.md"]);
  });

  test("generated heading combinations: every record strips all hints and optional headings while templates keep them", async () => {
    const { table, expectations } = buildGeneratedHeadingTable();
    const wiki = familyWikiFixture({ table });
    const cli = createNoteCli();

    for (const entry of expectations) {
      const variantArgs =
        entry.variant === undefined ? [] : ["--variant", entry.variant];
      const created = await cli.inProcess([
        "note",
        "create",
        "--wiki",
        wiki,
        "--family",
        entry.family,
        ...variantArgs,
        "--title",
        `Sample ${entry.family}`,
      ]);
      expect(created.kind).toBe("envelope");
      if (created.kind !== "envelope") return;
      expect(created.exitCode, created.envelope.message).toBe(0);

      const createdData = readObject(
        created.envelope.result.data,
        `${entry.family} create data`,
        (record) => record,
      );
      const recordPath = readString(
        createdData["path"],
        `${entry.family} path`,
      );
      const recordText = readFileSync(join(wiki, recordPath), "utf8");
      expect(recordText, `${entry.family} record`).toBe(
        entry.expectedRecordText,
      );
      expect(recordText, `${entry.family} record hints`).not.toContain("<!--");

      const rendered = await cli.inProcess([
        "family",
        "render",
        "--wiki",
        wiki,
        "--family",
        entry.family,
        ...variantArgs,
      ]);
      expect(rendered.kind).toBe("envelope");
      if (rendered.kind !== "envelope") return;
      expect(rendered.exitCode, rendered.envelope.message).toBe(0);
      const renderedData = readObject(
        rendered.envelope.result.data,
        `${entry.family} render data`,
        (record) => record,
      );
      const templateText = readString(
        renderedData["template"],
        `${entry.family} template`,
      );
      expect(templateText, `${entry.family} template`).toBe(
        entry.expectedTemplateText,
      );
    }

    await expectCleanNoteCheck(cli, wiki);
  });
});
