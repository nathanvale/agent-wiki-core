import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseFrontmatterBlock } from "./support/family-render-fixtures.ts";
import { familyWikiFixture } from "./support/family-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import {
  createNoteCli,
  createWikiTable,
  expectCleanWikiChecks,
  noteFileArgs,
} from "./support/note-create.ts";
import { fixedTestDay, readFamilyCheckFindings } from "./support/seal-check.ts";

describe("note file blank summary and freshly rendered family templates (#518)", () => {
  test("treats blank and whitespace-only summary as missing and files cleanly", async () => {
    const wiki = familyWikiFixture({
      table: createWikiTable,
      notes: {
        "wiki/inbox/empty-summary.md":
          '---\ntitle: "Empty Summary"\nsummary: ""\n---\n\n## Notes\n\nBody.\n',
        "wiki/inbox/spaces-summary.md":
          '---\ntitle: "Spaces Summary"\nsummary: "   "\n---\n\n## Notes\n\nBody.\n',
      },
    });
    const cli = createNoteCli();

    for (const [sourcePath, targetPath, expectedSummary] of [
      [
        "wiki/inbox/empty-summary.md",
        "wiki/projects/empty-summary.md",
        "Empty Summary",
      ],
      [
        "wiki/inbox/spaces-summary.md",
        "wiki/projects/spaces-summary.md",
        "Spaces Summary",
      ],
    ] as const) {
      const run = await cli.inProcess(
        noteFileArgs(wiki, sourcePath, "project"),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      const frontmatter = parseFrontmatterBlock(
        readFileSync(join(wiki, targetPath), "utf8"),
      );
      expect(frontmatter["summary"]).toBe(expectedSummary);
      expect(existsSync(join(wiki, sourcePath))).toBe(false);
    }

    await expectCleanWikiChecks(cli, wiki);
  });

  test("files freshly rendered family templates (project, person, study) with Obsidian placeholders filled and zero family findings", async () => {
    const wiki = familyWikiFixture({ table: createWikiTable });
    const cli = createNoteCli();
    const renderedRun = await cli.inProcess([
      "family",
      "render",
      "--wiki",
      wiki,
    ]);
    expect(renderedRun.kind).toBe("envelope");
    if (renderedRun.kind !== "envelope") return;
    expect(renderedRun.exitCode, renderedRun.envelope.message).toBe(0);
    const renderedData = readObject(
      renderedRun.envelope.result.data,
      "family render data",
      (value) => value,
    );
    const templates = readObject(
      renderedData["familyTemplates"],
      "rendered family templates",
      (value) => value,
    );

    const templateCases: readonly {
      readonly templateKey: string;
      readonly inboxFile: string;
      readonly title: string;
      readonly family: string;
      readonly variant?: string;
      readonly expectedPath: string;
    }[] = [
      {
        templateKey: "templates/project.md",
        inboxFile: "wiki/inbox/shed-build.md",
        title: "Shed Build",
        family: "project",
        expectedPath: "wiki/projects/shed-build.md",
      },
      {
        templateKey: "templates/person.md",
        inboxFile: "wiki/inbox/Ada Example.md",
        title: "Ada Example",
        family: "person",
        expectedPath: "wiki/people/ada-example.md",
      },
      {
        templateKey: "templates/study-field.md",
        inboxFile: "wiki/inbox/kettle-study.md",
        title: "Kettle Study",
        family: "study",
        variant: "field",
        expectedPath: `wiki/studies/${fixedTestDay}-kettle-study.md`,
      },
    ];

    mkdirSync(join(wiki, "wiki/inbox"), { recursive: true });
    for (const entry of templateCases) {
      const obsidianFilled = readString(
        templates[entry.templateKey],
        entry.templateKey,
      )
        .replaceAll("{{title}}", entry.title)
        .replaceAll("{{date}}", fixedTestDay);
      writeFileSync(join(wiki, entry.inboxFile), obsidianFilled, "utf8");

      const run = await cli.inProcess(
        noteFileArgs(wiki, entry.inboxFile, entry.family, entry.variant),
      );
      expect(run.kind).toBe("envelope");
      if (run.kind !== "envelope") return;
      expect(run.exitCode, run.envelope.message).toBe(0);
      expect(existsSync(join(wiki, entry.inboxFile))).toBe(false);
      expect(existsSync(join(wiki, entry.expectedPath))).toBe(true);
    }

    const familyCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    expect(familyCheck.exitCode, familyCheck.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(familyCheck.envelope.result.data)).toEqual(
      [],
    );
  });
});
