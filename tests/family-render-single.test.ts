import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  baselineDataFromMainF470c77,
  baselinePlainFromMainF470c77,
  expectedFieldVariantTemplateFor,
  longFamilyTable,
  multiFamilyTable,
  personOmitsTitleTable,
  singleHeadingHintTable,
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

function templateLinesForPlainCoverage(value: unknown): readonly string[] {
  return typeof value === "string" ? value.split("\n") : [];
}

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

function parseFrontmatterBlock(template: string): Record<string, unknown> {
  const lines = template.split("\n");
  expect(lines[0]).toBe("---");
  const closing = lines.indexOf("---", 1);
  expect(closing).toBeGreaterThan(1);
  const block = lines.slice(1, closing).join("\n");
  const parsed: unknown = Bun.YAML.parse(block);
  return readObject(parsed, "parsed frontmatter", (record) => record);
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
    expect(jsonRun.exitCode).toBe(0);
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
    expect(jsonRun.exitCode).toBe(0);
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
    const args = ["family", "render", "--wiki", wiki, "--family", "project"];
    const expectedTemplate = `---
family: project
title: "{{title}}"
summary: ""
created: "${fixedTestDay}"
tags: [example-wiki]
status: seed
updated: "${fixedTestDay}"
---

# {{title}}

## Purpose

<!-- Why this project matters. -->

## Notes
`;

    const jsonRun = runConsumerCli(args, undefined, familyClockEnv);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    expect(jsonRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(jsonRun.envelope.result.data).toEqual({
      family: "project",
      path: "templates/project.md",
      template: expectedTemplate,
    });

    const plainRun = spawnCliPlain(consumerCliPath, args, {
      extraEnv: familyClockEnv,
    });
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expectPlainCovers(jsonRun.envelope.result.data, plainRun.stdout, {
      format: { template: templateLinesForPlainCoverage },
    });
  });

  test("renders one family template with a filled title in JSON and plain output", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    const args = [
      "family",
      "render",
      "--wiki",
      wiki,
      "--family",
      "project",
      "--title",
      "Garden Shed",
    ];
    const expectedTemplate = `---
family: project
title: "Garden Shed"
summary: ""
created: "${fixedTestDay}"
tags: [example-wiki]
status: seed
updated: "${fixedTestDay}"
---

# Garden Shed

## Purpose

<!-- Why this project matters. -->

## Notes
`;

    const jsonRun = runConsumerCli(args, undefined, familyClockEnv);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    expect(jsonRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(jsonRun.envelope.result.data).toEqual({
      family: "project",
      path: "templates/project.md",
      template: expectedTemplate,
    });

    const plainRun = spawnCliPlain(consumerCliPath, args, {
      extraEnv: familyClockEnv,
    });
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expectPlainCovers(jsonRun.envelope.result.data, plainRun.stdout, {
      format: { template: templateLinesForPlainCoverage },
    });
  });

  test("renders one variant template with a filled title in JSON and plain output", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });
    const args = [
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
    ];
    const expectedTemplate = expectedFieldVariantTemplateFor(
      "River Survey",
      fixedTestDay,
    );

    const jsonRun = runConsumerCli(args, undefined, familyClockEnv);
    expect(jsonRun.exitCode, jsonRun.envelope.message).toBe(0);
    expect(jsonRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(jsonRun.envelope.result.data).toEqual({
      family: "study",
      variant: "field",
      path: "templates/study-field.md",
      template: expectedTemplate,
    });

    const plainRun = spawnCliPlain(consumerCliPath, args, {
      extraEnv: familyClockEnv,
    });
    expect(plainRun.exitCode, plainRun.stderr).toBe(0);
    expectPlainCovers(jsonRun.envelope.result.data, plainRun.stdout, {
      format: { template: templateLinesForPlainCoverage },
    });
  });

  test(
    "preserves valid YAML frontmatter and exact title round-trip across special-character titles",
    () => {
      const wiki = familyWikiFixture({ table: multiFamilyTable });
      const titles = [
        'Say "hi" \\ C:\\notes\\a',
        "Trailing backslash \\",
        "\"Double\" and 'single' quotes",
        "Colon: [bracket] {brace} # hash",
        "true",
        "null",
        "Report for {{date}} and {{title}}",
      ] as const;

      for (const title of titles) {
        const run = renderSingle(wiki, [
          "--family",
          "project",
          "--title",
          title,
        ]);
        expect(run.exitCode, `title=${title}: ${run.envelope.message}`).toBe(0);
        const data = readObject(
          run.envelope.result.data,
          "render data",
          (record) => record,
        );
        const template = readString(data["template"], "template");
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
      template: `---
family: person
summary: ""
created: "${fixedTestDay}"
tags: [example-wiki]
record_id: ""
---

## Overview
`,
    });

    const refusedRun = renderSingle(wiki, [
      "--family",
      "person",
      "--title",
      "Ada Mercer",
    ]);
    expect(refusedRun.exitCode).toBe(3);
    expect(refusedRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(refusedRun.envelope.message).toContain("person");
    expect(refusedRun.envelope.message).toContain("--title");
    expect(refusedRun.envelope.message).toContain("Repair:");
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
    const data = readObject(
      jsonRun.envelope.result.data,
      "render data",
      (record) => record,
    );
    expect(readString(data["template"], "template")).toContain(tailMarker);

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
});

describe("family render refusals (one broken condition per case)", () => {
  test("refuses an unknown family and names the valid families with a repair", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    const run = renderSingle(wiki, ["--family", "missing"]);

    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("missing");
    expect(run.envelope.message).toContain("project");
    expect(run.envelope.message).toContain("topic");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses --variant on a family without variants with a repair", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    const run = renderSingle(wiki, [
      "--family",
      "project",
      "--variant",
      "extra",
    ]);

    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("project");
    expect(run.envelope.message).toContain("extra");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses a missing --variant on a family that requires one with a repair", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });
    const run = renderSingle(wiki, ["--family", "study"]);

    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("study");
    expect(run.envelope.message).toContain("field");
    expect(run.envelope.message).toContain("desk");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses an unknown --variant on a family with variants with a repair", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });
    const run = renderSingle(wiki, [
      "--family",
      "study",
      "--variant",
      "archive",
    ]);

    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("archive");
    expect(run.envelope.message).toContain("study");
    expect(run.envelope.message).toContain("field");
    expect(run.envelope.message).toContain("desk");
    expect(run.envelope.message).toContain("Repair:");
  });

  test("refuses --variant or --title without --family as invalid invocation", () => {
    const wiki = familyWikiFixture({ table: variantFamilyTable });

    const variantAlone = renderSingle(wiki, ["--variant", "field"]);
    expect(variantAlone.exitCode).toBe(2);
    expect(variantAlone.envelope.result.causeCode).toBe(
      "USAGE_INVALID_INVOCATION",
    );

    const titleAlone = renderSingle(wiki, ["--title", "Orphan"]);
    expect(titleAlone.exitCode).toBe(2);
    expect(titleAlone.envelope.result.causeCode).toBe(
      "USAGE_INVALID_INVOCATION",
    );
  });

  test("refuses a blank or multiline --title with a repair", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });

    const blankRun = renderSingle(wiki, [
      "--family",
      "project",
      "--title",
      "   ",
    ]);
    expect(blankRun.exitCode).toBe(3);
    expect(blankRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(blankRun.envelope.message).toContain("Repair:");

    const multilineRun = renderSingle(wiki, [
      "--family",
      "project",
      "--title",
      "First line\nSecond line",
    ]);
    expect(multilineRun.exitCode).toBe(3);
    expect(multilineRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(multilineRun.envelope.message).toContain("Repair:");
  });

  test("refuses an invalid family.clock instant with a repair naming family.clock", () => {
    const wiki = familyWikiFixture({ table: multiFamilyTable });
    const run = renderSingle(wiki, ["--family", "project"], {
      FIXTURE_WIKI_FAMILY_CLOCK: "not-a-date",
    });

    expect(run.exitCode).toBe(3);
    expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(run.envelope.message).toContain("family.clock");
    expect(run.envelope.message).toContain("Repair:");
  });
});
