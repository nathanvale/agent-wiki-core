import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  baselineDataFromMainF470c77,
  baselinePlainFromMainF470c77,
  expectDomainRefusal,
  expectedFieldVariantTemplateFor,
  expectedPersonTemplateFor,
  expectedProjectTemplateFor,
  longFamilyTable,
  multiFamilyTable,
  parseFrontmatterBlock,
  personOmitsTitleTable,
  placeholderFamilyTable,
  readRenderedTemplate,
  singleHeadingHintTable,
  specialFieldTitles,
  specialHeaderTitles,
  specialHintTitles,
  templateLinesForPlainCoverage,
  variantFamilyTable,
} from "./support/family-render-fixtures.ts";
import {
  familyWikiFixture,
  runConsumerCli,
  runCoreCli,
} from "./support/family-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { expectPlainCovers } from "./support/output-checks.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { root, spawnCliPlain, testTimeoutForCommands } from "./support/wiki.ts";

const consumerCliPath = join(root, "tests/fixtures/consumer-cli.ts");
const coreCliPath = join(root, "src/cli.ts");
const fixedClockIso = `${fixedTestDay}T23:59:59Z`;
const familyClockEnv = { FIXTURE_WIKI_FAMILY_CLOCK: fixedClockIso } as const;
const baselineLongPlainFromMainF470c77 = readFileSync(
  join(root, "tests/fixtures/family-render-template-plain.txt"),
  "utf8",
);

function renderSingle(
  wiki: string,
  extra: readonly string[],
  env: Readonly<Record<string, string>> = familyClockEnv,
) {
  return runConsumerCli(
    ["family", "render", "--wiki", wiki, ...extra],
    undefined,
    env,
  );
}

function expectTableRefusal(wiki: string, detailFragment: string) {
  const singleRun = renderSingle(wiki, ["--family", "project"]);
  const allRun = renderSingle(wiki, []);
  expectDomainRefusal(singleRun, [
    "family-table.json",
    detailFragment,
    "Repair:",
    "create or correct",
    "run the command again",
  ]);
  expect(allRun.exitCode, allRun.envelope.message).toBe(3);
  expect(allRun.envelope.message).toBe(singleRun.envelope.message);
}

function expectSingleRenderMatches(
  args: readonly string[],
  expectedData: Readonly<Record<string, unknown>>,
) {
  const jsonRun = runConsumerCli(args, undefined, familyClockEnv);
  expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
  expect(jsonRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
  expect(jsonRun.envelope.result.data).toEqual(expectedData);

  const plainRun = spawnCliPlain(consumerCliPath, args, {
    extraEnv: familyClockEnv,
  });
  expect(plainRun.exitCode, plainRun.stderr).toBe(0);
  expectPlainCovers(jsonRun.envelope.result.data, plainRun.stdout, {
    format: { template: templateLinesForPlainCoverage },
  });
}

describe("family render without new options (byte-equal to main f470c77)", () => {
  test("plain and JSON replies stay byte-equal to main f470c77", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });

    const plainRun = spawnCliPlain(coreCliPath, [
      "family",
      "render",
      "--wiki",
      wiki,
    ]);
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toBe(baselinePlainFromMainF470c77);

    const jsonRun = runCoreCli(["family", "render", "--wiki", wiki]);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    expect(jsonRun.envelope.message).toBe(
      "Rendered 2 family templates from family-table.json.",
    );
    expect(jsonRun.envelope.result.commandIdentity).toBe(
      "agent-wiki-core.family.render",
    );
    expect(jsonRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(jsonRun.envelope.result.data).toEqual(baselineDataFromMainF470c77);
  });

  test("plain and JSON replies stay byte-equal to main f470c77 for a long template over 2,000 characters", () => {
    const wiki = familyWikiFixture({ table: longFamilyTable });

    const plainRun = spawnCliPlain(coreCliPath, [
      "family",
      "render",
      "--wiki",
      wiki,
    ]);
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toBe(baselineLongPlainFromMainF470c77);

    const jsonRun = runCoreCli(["family", "render", "--wiki", wiki]);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    const data = readObject(
      jsonRun.envelope.result.data,
      "long render data",
      (record) => record,
    );
    const templates = readObject(
      data["familyTemplates"],
      "familyTemplates",
      (record) => record,
    );
    const rendered = readString(
      templates["templates/project.md"],
      "templates/project.md",
    );
    expect(rendered.length).toBeGreaterThan(2000);
    expect(rendered).toContain("## Section 40");
  });
});

describe("family render with --family, --variant and --title", () => {
  test("renders one family template with filled UTC date and unfilled title in JSON and plain output", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    expectSingleRenderMatches(
      ["family", "render", "--wiki", wiki, "--family", "project"],
      {
        family: "project",
        path: "templates/project.md",
        template: expectedProjectTemplateFor("{{title}}", fixedTestDay),
      },
    );
  });

  test("renders one family template with a filled title in JSON and plain output", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    expectSingleRenderMatches(
      [
        "family",
        "render",
        "--wiki",
        wiki,
        "--family",
        "project",
        "--title",
        "Garden Shed",
      ],
      {
        family: "project",
        path: "templates/project.md",
        template: expectedProjectTemplateFor("Garden Shed", fixedTestDay),
      },
    );
  });

  test("renders one variant template with a filled title in JSON and plain output", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });
    expectSingleRenderMatches(
      [
        "family",
        "render",
        "--wiki",
        wiki,
        "--family",
        "study",
        "--variant",
        "field",
        "--title",
        "River Survey",
      ],
      {
        family: "study",
        variant: "field",
        path: "templates/study-field.md",
        template: expectedFieldVariantTemplateFor("River Survey", fixedTestDay),
      },
    );
  });

  test(
    "preserves valid YAML frontmatter and exact title round-trip across special-character titles",
    () => {
      const wiki = familyWikiFixture({ table: multiFamilyTable });

      for (const title of specialHeaderTitles) {
        const run = renderSingle(wiki, [
          "--family",
          "project",
          "--title",
          title,
        ]);
        expect(run.exitCode, `title=${title}: ${run.envelope.message}`).toBe(0);
        const template = readRenderedTemplate(run.envelope.result.data);
        const header = parseFrontmatterBlock(template);
        expect(header["title"]).toBe(title);
        expect(header["created"]).toBe(fixedTestDay);
        expect(header["updated"]).toBe(fixedTestDay);
        expect(template).toContain(`\n\n# ${title}\n\n`);
      }
    },
    testTimeoutForCommands(7),
  );

  test("renders a title-omitting family without --title and refuses --title on it", () => {
    const wiki = familyWikiFixture({ table: personOmitsTitleTable });

    const okRun = renderSingle(wiki, ["--family", "person"]);
    expect(okRun.exitCode, okRun.envelope.message).toBe(0);
    expect(okRun.envelope.result.data).toEqual({
      family: "person",
      path: "templates/person.md",
      template: expectedPersonTemplateFor(fixedTestDay),
    });

    const refusedRun = renderSingle(wiki, [
      "--family",
      "person",
      "--title",
      "Ada Mercer",
    ]);
    expectDomainRefusal(refusedRun, ["person", "--title", "Repair:"]);
  });

  test("renders a long multi-heading template in full in single-template plain output", () => {
    const wiki = familyWikiFixture({ table: longFamilyTable });
    const args = ["family", "render", "--wiki", wiki, "--family", "project"];

    const jsonRun = runConsumerCli(args, undefined, familyClockEnv);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);

    const plainRun = spawnCliPlain(consumerCliPath, args, {
      extraEnv: familyClockEnv,
    });
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).toContain("## Section 40");
    expectPlainCovers(jsonRun.envelope.result.data, plainRun.stdout, {
      format: { template: templateLinesForPlainCoverage },
    });
  });

  test("bounds an overlong single template line at the kernel 2,000-character plain limit while --json keeps it verbatim", () => {
    const tailMarker = "END_OF_LONG_HINT";
    const overlongHint = `${"a".repeat(2050)} ${tailMarker}`;
    const wiki = familyWikiFixture({
      table: singleHeadingHintTable(overlongHint),
    });
    const args = ["family", "render", "--wiki", wiki, "--family", "project"];

    const jsonRun = runConsumerCli(args, undefined, familyClockEnv);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    expect(readRenderedTemplate(jsonRun.envelope.result.data)).toContain(
      tailMarker,
    );

    const plainRun = spawnCliPlain(consumerCliPath, args, {
      extraEnv: familyClockEnv,
    });
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expect(plainRun.stdout).not.toContain(tailMarker);
    const commentLine = plainRun.stdout
      .split("\n")
      .find((line) => line.startsWith("<!-- "));
    expect(commentLine?.length).toBe(2000);
  });

  test("describes the single-template options in family render --help summary", () => {
    const helpRun = spawnCliPlain(coreCliPath, ["family", "render", "--help"]);
    expect(helpRun.exitCode, helpRun.stderr).toBe(0);
    const summaryLine = helpRun.stdout.split("\n")[1] ?? "";
    expect(summaryLine).toContain("--family");
    expect(summaryLine).toContain("--variant");
    expect(summaryLine).toContain("--title");
  });

  test(
    "fills {{title}} and {{date}} in family field values with valid YAML across special-character titles",
    () => {
      const wiki = familyWikiFixture({ table: placeholderFamilyTable });

      for (const title of specialFieldTitles) {
        const run = renderSingle(wiki, [
          "--family",
          "study",
          "--variant",
          "field",
          "--title",
          title,
        ]);
        expect(run.exitCode, `title=${title}: ${run.envelope.message}`).toBe(0);
        const header = parseFrontmatterBlock(
          readRenderedTemplate(run.envelope.result.data),
        );
        expect(header["display_title"]).toBe(title);
        expect(header["caption"]).toBe(`${title} (${fixedTestDay})`);
        expect(header["plain_title"]).toBe(title);
        expect(header["single_quoted"]).toBe(title);
        expect(header["labels"]).toEqual([title, fixedTestDay]);
      }

      const untitled = renderSingle(wiki, [
        "--family",
        "study",
        "--variant",
        "field",
      ]);
      expect(untitled.exitCode, untitled.envelope.message).toBe(0);
      const untitledHeader = parseFrontmatterBlock(
        readRenderedTemplate(
          untitled.envelope.result.data,
          "untitled render data",
        ),
      );
      expect(untitledHeader["display_title"]).toBe("{{title}}");
      expect(untitledHeader["caption"]).toBe(`{{title}} (${fixedTestDay})`);
    },
    testTimeoutForCommands(7),
  );

  test(
    "fills {{title}} and {{date}} in family and variant heading hints while keeping HTML comments valid",
    () => {
      const wiki = familyWikiFixture({ table: placeholderFamilyTable });

      for (const title of specialHintTitles) {
        const run = renderSingle(wiki, [
          "--family",
          "study",
          "--variant",
          "field",
          "--title",
          title,
        ]);
        expect(run.exitCode, `title=${title}: ${run.envelope.message}`).toBe(0);
        const commentLines = readRenderedTemplate(run.envelope.result.data)
          .split("\n")
          .filter((line) => line.startsWith("<!-- "));
        expect(commentLines).toHaveLength(4);
        for (const line of commentLines) {
          expect(line.endsWith(" -->")).toBe(true);
          const inner = line.slice(5, -4);
          expect(inner).not.toContain("-->");
          expect(inner).not.toContain("--!>");
          expect(inner).not.toContain("<!--");
          expect(inner).toContain(fixedTestDay);
          if (title.includes("{{date}}")) {
            expect(inner).toContain("{{date}}");
          }
        }
        if (title === "River Survey") {
          expect(commentLines).toEqual([
            `<!-- Overview of River Survey on ${fixedTestDay}. -->`,
            `<!-- Site log for River Survey recorded ${fixedTestDay}. -->`,
            `<!-- Check River Survey> on ${fixedTestDay}. -->`,
            `<!-- Follow-up for River Survey (${fixedTestDay}). -->`,
          ]);
        }
      }

      const untitled = renderSingle(wiki, [
        "--family",
        "study",
        "--variant",
        "field",
      ]);
      expect(untitled.exitCode, untitled.envelope.message).toBe(0);
      const untitledTemplate = readRenderedTemplate(
        untitled.envelope.result.data,
        "untitled render data",
      );
      expect(untitledTemplate).toContain(
        `<!-- Overview of {{title}} on ${fixedTestDay}. -->`,
      );
      expect(untitledTemplate).toContain(
        `<!-- Site log for {{title}} recorded ${fixedTestDay}. -->`,
      );
      expect(untitledTemplate).toContain(
        `<!-- Follow-up for {{title}} (${fixedTestDay}). -->`,
      );
    },
    testTimeoutForCommands(7),
  );
});

describe("family render refusals (one broken condition per case)", () => {
  test("refuses an unknown family and names the valid families with a repair", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    expectDomainRefusal(renderSingle(wiki, ["--family", "missing"]), [
      "missing",
      "project",
      "topic",
      "Repair:",
    ]);
  });

  test("refuses --variant on a family without variants with a repair", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    expectDomainRefusal(
      renderSingle(wiki, ["--family", "project", "--variant", "extra"]),
      ["project", "extra", "Repair:"],
    );
  });

  test("refuses a missing --variant on a family that requires one with a repair", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });
    expectDomainRefusal(renderSingle(wiki, ["--family", "study"]), [
      "study",
      "field",
      "desk",
      "Repair:",
    ]);
  });

  test("refuses an unknown --variant on a family with variants with a repair", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });
    expectDomainRefusal(
      renderSingle(wiki, ["--family", "study", "--variant", "archive"]),
      ["archive", "study", "field", "desk", "Repair:"],
    );
  });

  test("refuses --variant or --title without --family as invalid invocation", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });

    const variantAlone = renderSingle(wiki, ["--variant", "field"]);
    expect(variantAlone.exitCode, variantAlone.envelope.message).toBe(2);
    expect(variantAlone.envelope.result.causeCode).toBe(
      "USAGE_INVALID_INVOCATION",
    );

    const titleAlone = renderSingle(wiki, ["--title", "Orphan"]);
    expect(titleAlone.exitCode, titleAlone.envelope.message).toBe(2);
    expect(titleAlone.envelope.result.causeCode).toBe(
      "USAGE_INVALID_INVOCATION",
    );
  });

  test("refuses a blank or multiline --title with a repair", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    expectDomainRefusal(
      renderSingle(wiki, ["--family", "project", "--title", "   "]),
      ["Repair:"],
    );
    expectDomainRefusal(
      renderSingle(wiki, [
        "--family",
        "project",
        "--title",
        "First line\nSecond line",
      ]),
      ["Repair:"],
    );
  });

  test("refuses an invalid family.clock instant with a repair naming family.clock", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    const run = renderSingle(wiki, ["--family", "project"], {
      FIXTURE_WIKI_FAMILY_CLOCK: "not-a-date",
    });
    expectDomainRefusal(run, ["family.clock", "Repair:"]);
  });

  test("refuses missing family-table.json with a repair naming the file and matching the all-templates path", () => {
    expectTableRefusal(familyWikiFixture({}), "File does not exist.");
  });

  test("refuses invalid family-table.json with a repair naming the file and matching the all-templates path", () => {
    expectTableRefusal(
      familyWikiFixture({ rawTable: "{invalid" }),
      "Invalid JSON",
    );
  });
});
