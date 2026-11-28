import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { familyTableFrom } from "../src/family-table/rules.ts";
import type { Family } from "../src/family-table/rules.ts";
import {
  familyWikiFixture,
  renderTemplatesFor,
  runConsumerCli,
  runCoreCli,
} from "./support/family-wiki.ts";
import { parseJson, readObject } from "./support/json.ts";
import { root, wikiFixture } from "./support/wiki.ts";

const cliTimeoutMilliseconds = 10_000;
const fixtureExamplesEnvKey = "FIXTURE_WIKI_EXAMPLES_PATH";

function readCoreExamples(): readonly Family[] {
  const raw = readFileSync(join(root, "examples/families.json"), "utf8");
  const parsed = parseJson(raw, "examples/families.json");
  const loaded = familyTableFrom(parsed);
  if (!loaded.ok) {
    throw new Error(`Invalid examples/families.json: ${loaded.detail}`);
  }
  return loaded.table.families;
}

function writeFixtureExamplesFile(families: readonly Family[]): string {
  const folder = wikiFixture({
    "families.json": `${JSON.stringify({ families }, null, 2)}\n`,
  });
  return join(folder, "families.json");
}

function printedExampleEntry(args: readonly string[]): Record<string, unknown> {
  const printed = runCoreCli(
    ["family", "example", ...args],
    cliTimeoutMilliseconds,
  );
  expect(printed.exitCode).toBe(0);
  return readObject(
    printed.envelope.result.data?.["entry"],
    "data.entry",
    (record) => record,
  );
}

function buildInstalledWiki(
  entries: readonly Record<string, unknown>[],
  omitTemplate?: string,
): string {
  const table = {
    baseTag: "example-wiki",
    discoveryTags: ["planning"],
    tagLimit: 2,
    summaryMaxLength: 200,
    unfiledFolder: "wiki/inbox/",
    familyFreeFolders: ["wiki/inbox/"],
    families: entries,
  };
  const templates = renderTemplatesFor(table, cliTimeoutMilliseconds);
  if (omitTemplate !== undefined) {
    delete templates[omitTemplate];
  }
  return familyWikiFixture({ table, templates });
}

function withVariantHeadingAdded(
  families: readonly Family[],
  familyName: string,
  variantName: string,
  heading: { readonly name: string; readonly hint: string },
): readonly Family[] {
  return families.map((entry) =>
    entry.family !== familyName || entry.variants === undefined
      ? entry
      : {
          ...entry,
          variants: entry.variants.map((variant) =>
            variant.name !== variantName
              ? variant
              : { ...variant, headings: [...variant.headings, heading] },
          ),
        },
  );
}

describe("family drift reports changed core examples", () => {
  test("names research in message and examplesChanged when holiday changes, and reports nothing when only engineering changes", () => {
    const holidayEntry = printedExampleEntry([
      "research",
      "--variant",
      "holiday",
    ]);
    const wiki = buildInstalledWiki([holidayEntry]);
    const baseExamples = readCoreExamples();

    const unchangedPath = writeFixtureExamplesFile(baseExamples);
    const unchangedRun = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: unchangedPath },
    );
    expect(unchangedRun.exitCode).toBe(0);
    expect(unchangedRun.envelope.result.commandIdentity).toBe(
      "fixture-wiki.family.drift",
    );
    expect(unchangedRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(unchangedRun.envelope.message).toBe("No template drift found.");
    expect(unchangedRun.envelope.result.data).toEqual({ findings: [] });

    const engineeringChangedPath = writeFixtureExamplesFile(
      withVariantHeadingAdded(baseExamples, "research", "engineering", {
        name: "Benchmarks",
        hint: "Measured numbers before and after.",
      }),
    );
    const uncopiedRun = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: engineeringChangedPath },
    );
    expect(uncopiedRun.exitCode).toBe(0);
    expect(uncopiedRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(uncopiedRun.envelope.message).toBe("No template drift found.");
    expect(uncopiedRun.envelope.result.data).toEqual({ findings: [] });

    const holidayChangedPath = writeFixtureExamplesFile(
      withVariantHeadingAdded(baseExamples, "research", "holiday", {
        name: "Budget",
        hint: "Estimated total cost.",
      }),
    );
    const copiedRun = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: holidayChangedPath },
    );
    expect(copiedRun.exitCode).toBe(0);
    expect(copiedRun.envelope.result.commandIdentity).toBe(
      "fixture-wiki.family.drift",
    );
    expect(copiedRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(copiedRun.envelope.message).toContain("research");
    expect(copiedRun.envelope.result.data).toEqual({
      findings: [],
      examplesChanged: ["research"],
    });
  });

  test("reports a changed example when a recorded variant is removed, when a variantless example changes, and alongside template drift without adding a finding", () => {
    const holidayEntry = printedExampleEntry([
      "research",
      "--variant",
      "holiday",
    ]);
    const projectEntry = printedExampleEntry(["project"]);
    const wiki = buildInstalledWiki(
      [holidayEntry, projectEntry],
      "templates/project.md",
    );

    const mutated = readCoreExamples().map((entry) => {
      if (entry.family === "research" && entry.variants !== undefined) {
        return {
          ...entry,
          variants: entry.variants.filter(
            (variant) => variant.name !== "holiday",
          ),
        };
      }
      if (entry.family === "project") {
        return {
          ...entry,
          headings: [
            ...entry.headings,
            {
              name: "Risks",
              hint: "Known risks and mitigations.",
              optional: true,
            },
          ],
        };
      }
      return entry;
    });
    const mutatedPath = writeFixtureExamplesFile(mutated);

    const run = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: mutatedPath },
    );
    expect(run.exitCode).toBe(0);
    expect(run.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(run.envelope.message).toContain("1 template drift finding");
    expect(run.envelope.message).toContain("research");
    expect(run.envelope.message).toContain("project");
    expect(run.envelope.result.data).toEqual({
      findings: [
        {
          path: "templates/project.md",
          kind: "template-missing",
          detail: "Installed family template is missing.",
        },
      ],
      examplesChanged: ["research", "project"],
    });
  });

  test("ignores edits to the wiki's own copy, reports a removed core example, and refuses an unreadable examples file", () => {
    const projectEntry = printedExampleEntry(["project"]);
    const rawHeadings = projectEntry["headings"];
    const existingHeadings: readonly unknown[] = Array.isArray(rawHeadings)
      ? rawHeadings
      : [];
    const editedProject = {
      ...projectEntry,
      headings: [
        ...existingHeadings,
        {
          name: "Retrospective",
          hint: "Lessons learned after closing.",
          optional: true,
        },
      ],
    };
    const wiki = buildInstalledWiki([editedProject]);
    const baseExamples = readCoreExamples();

    const unchangedPath = writeFixtureExamplesFile(baseExamples);
    const editedCopyRun = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: unchangedPath },
    );
    expect(editedCopyRun.exitCode).toBe(0);
    expect(editedCopyRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(editedCopyRun.envelope.message).toBe("No template drift found.");
    expect(editedCopyRun.envelope.result.data).toEqual({ findings: [] });

    const removedPath = writeFixtureExamplesFile(
      baseExamples.filter((entry) => entry.family !== "project"),
    );
    const removedRun = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: removedPath },
    );
    expect(removedRun.exitCode).toBe(0);
    expect(removedRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(removedRun.envelope.message).toContain("project");
    expect(removedRun.envelope.result.data).toEqual({
      findings: [],
      examplesChanged: ["project"],
    });

    const missingPath = join(wiki, "missing-examples.json");
    const unreadableRun = runConsumerCli(
      ["family", "drift", "--wiki", wiki],
      cliTimeoutMilliseconds,
      { [fixtureExamplesEnvKey]: missingPath },
    );
    expect(unreadableRun.exitCode).toBe(3);
    expect(unreadableRun.envelope.result.causeCode).toBe(
      "DOMAIN_PRECONDITION_UNMET",
    );
    expect(unreadableRun.envelope.message).toContain("missing-examples.json");
  });
});
