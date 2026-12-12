import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import type { Family } from "../src/family-table/rules.ts";
import { expectedResearchVariantsOracle } from "./support/example-oracles.ts";
import { readCoreExamples } from "./support/examples.ts";
import {
  familyWikiFixture,
  renderTemplatesFor,
  runConsumerCli,
  runCoreCli,
} from "./support/family-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  commandTimeoutMilliseconds,
  testTimeoutForCommands,
  wikiFixture,
} from "./support/wiki.ts";

const fixtureExamplesEnvKey = "FIXTURE_WIKI_EXAMPLES_PATH";
const fiveCommandVariantDriftTimeout = testTimeoutForCommands(5);
const fourCommandRemovedVariantDriftTimeout = testTimeoutForCommands(4);
const fiveCommandEditedAndRemovedDriftTimeout = testTimeoutForCommands(5);
const twelveCommandVariantAgreementTimeout = testTimeoutForCommands(12);

function writeFixtureExamplesFile(families: readonly Family[]): string {
  const folder = wikiFixture({
    "families.json": `${JSON.stringify({ families }, null, 2)}\n`,
  });
  return join(folder, "families.json");
}

function printedExampleEntry(args: readonly string[]): Record<string, unknown> {
  const printed = runCoreCli(["family", "example", ...args]);
  expect(printed.exitCode, printed.envelope.message).toBe(0);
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
  const templates = renderTemplatesFor(table);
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
  test(
    "names research in message and examplesChanged when holiday changes, and reports nothing when only engineering changes",
    () => {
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
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: unchangedPath },
      );
      expect(unchangedRun.exitCode, unchangedRun.envelope.message).toBe(0);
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
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: engineeringChangedPath },
      );
      expect(uncopiedRun.exitCode, uncopiedRun.envelope.message).toBe(0);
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
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: holidayChangedPath },
      );
      expect(copiedRun.exitCode, copiedRun.envelope.message).toBe(0);
      expect(copiedRun.envelope.result.commandIdentity).toBe(
        "fixture-wiki.family.drift",
      );
      expect(copiedRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(copiedRun.envelope.message).toContain("research");
      expect(copiedRun.envelope.result.data).toEqual({
        findings: [],
        examplesChanged: ["research"],
      });
    },
    fiveCommandVariantDriftTimeout,
  );

  test(
    "reports a changed example when a recorded variant is removed, when a variantless example changes, and alongside template drift without adding a finding",
    () => {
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
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: mutatedPath },
      );
      expect(run.exitCode, run.envelope.message).toBe(0);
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
    },
    fourCommandRemovedVariantDriftTimeout,
  );

  test(
    "ignores edits to the wiki's own copy, reports a removed core example, and refuses an unreadable examples file",
    () => {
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
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: unchangedPath },
      );
      expect(editedCopyRun.exitCode, editedCopyRun.envelope.message).toBe(0);
      expect(editedCopyRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(editedCopyRun.envelope.message).toBe("No template drift found.");
      expect(editedCopyRun.envelope.result.data).toEqual({ findings: [] });

      const removedPath = writeFixtureExamplesFile(
        baseExamples.filter((entry) => entry.family !== "project"),
      );
      const removedRun = runConsumerCli(
        ["family", "drift", "--wiki", wiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: removedPath },
      );
      expect(removedRun.exitCode, removedRun.envelope.message).toBe(0);
      expect(removedRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(removedRun.envelope.message).toContain("project");
      expect(removedRun.envelope.result.data).toEqual({
        findings: [],
        examplesChanged: ["project"],
      });

      const missingPath = join(wiki, "missing-examples.json");
      const unreadableRun = runConsumerCli(
        ["family", "drift", "--wiki", wiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: missingPath },
      );
      expect(unreadableRun.exitCode, unreadableRun.envelope.message).toBe(3);
      expect(unreadableRun.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(unreadableRun.envelope.message).toContain("missing-examples.json");
    },
    fiveCommandEditedAndRemovedDriftTimeout,
  );

  test(
    "agrees with family example on which variants count for all variants, a subset, and a removed variant",
    () => {
      const baseExamples = readCoreExamples();
      const unchangedPath = writeFixtureExamplesFile(baseExamples);

      const allEntry = printedExampleEntry(["research"]);
      const allExample = readObject(
        allEntry["example"],
        "data.entry.example",
        (record) => record,
      );
      expect(allExample["variants"]).toEqual(expectedResearchVariantsOracle);

      const allWithoutVariantsList = {
        ...allEntry,
        example: {
          name: "research",
          fingerprint: allExample["fingerprint"],
        },
      };
      const allWiki = buildInstalledWiki([allWithoutVariantsList]);
      const allUnchanged = runConsumerCli(
        ["family", "drift", "--wiki", allWiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: unchangedPath },
      );
      expect(allUnchanged.exitCode, allUnchanged.envelope.message).toBe(0);
      expect(allUnchanged.envelope.result.data).toEqual({ findings: [] });

      const productChangedPath = writeFixtureExamplesFile(
        withVariantHeadingAdded(baseExamples, "research", "product", {
          name: "Pricing",
          hint: "Current prices and renewal terms.",
        }),
      );
      const allAfterProductChange = runConsumerCli(
        ["family", "drift", "--wiki", allWiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: productChangedPath },
      );
      expect(
        allAfterProductChange.exitCode,
        allAfterProductChange.envelope.message,
      ).toBe(0);
      expect(allAfterProductChange.envelope.result.data).toEqual({
        findings: [],
        examplesChanged: ["research"],
      });

      const subsetEntry = printedExampleEntry([
        "research",
        "--variant",
        "personal",
        "--variant",
        "holiday",
      ]);
      const subsetExample = readObject(
        subsetEntry["example"],
        "data.entry.example",
        (record) => record,
      );
      expect(subsetExample["variants"]).toEqual(["holiday", "personal"]);

      const reversedSubsetEntry = {
        ...subsetEntry,
        example: {
          name: "research",
          variants: ["personal", "holiday"],
          fingerprint: subsetExample["fingerprint"],
        },
      };
      const subsetWiki = buildInstalledWiki([reversedSubsetEntry]);
      const subsetUnchanged = runConsumerCli(
        ["family", "drift", "--wiki", subsetWiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: unchangedPath },
      );
      expect(subsetUnchanged.exitCode, subsetUnchanged.envelope.message).toBe(
        0,
      );
      expect(subsetUnchanged.envelope.result.data).toEqual({ findings: [] });

      const engineeringChangedPath = writeFixtureExamplesFile(
        withVariantHeadingAdded(baseExamples, "research", "engineering", {
          name: "Benchmarks",
          hint: "Measured numbers before and after.",
        }),
      );
      const subsetAfterUncopiedChange = runConsumerCli(
        ["family", "drift", "--wiki", subsetWiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: engineeringChangedPath },
      );
      expect(
        subsetAfterUncopiedChange.exitCode,
        subsetAfterUncopiedChange.envelope.message,
      ).toBe(0);
      expect(subsetAfterUncopiedChange.envelope.result.data).toEqual({
        findings: [],
      });

      const personalChangedPath = writeFixtureExamplesFile(
        withVariantHeadingAdded(baseExamples, "research", "personal", {
          name: "Constraints",
          hint: "Limits that narrow the choice.",
        }),
      );
      const subsetAfterCopiedChange = runConsumerCli(
        ["family", "drift", "--wiki", subsetWiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: personalChangedPath },
      );
      expect(
        subsetAfterCopiedChange.exitCode,
        subsetAfterCopiedChange.envelope.message,
      ).toBe(0);
      expect(subsetAfterCopiedChange.envelope.result.data).toEqual({
        findings: [],
        examplesChanged: ["research"],
      });

      const removedVariantExample = runCoreCli([
        "family",
        "example",
        "research",
        "--variant",
        "retired",
      ]);
      expect(
        removedVariantExample.exitCode,
        removedVariantExample.envelope.message,
      ).toBe(3);
      expect(removedVariantExample.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );

      const removedVariantEntry = {
        ...subsetEntry,
        example: {
          name: "research",
          variants: ["holiday", "retired"],
          fingerprint: subsetExample["fingerprint"],
        },
      };
      const removedVariantWiki = buildInstalledWiki([removedVariantEntry]);
      const removedVariantDrift = runConsumerCli(
        ["family", "drift", "--wiki", removedVariantWiki],
        commandTimeoutMilliseconds,
        { [fixtureExamplesEnvKey]: unchangedPath },
      );
      expect(
        removedVariantDrift.exitCode,
        removedVariantDrift.envelope.message,
      ).toBe(0);
      expect(removedVariantDrift.envelope.result.causeCode).toBe(
        "SUCCESS_UNCHANGED",
      );
      expect(removedVariantDrift.envelope.result.data).toEqual({
        findings: [],
        examplesChanged: ["research"],
      });
    },
    twelveCommandVariantAgreementTimeout,
  );
});
