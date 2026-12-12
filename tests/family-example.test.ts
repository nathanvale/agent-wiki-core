import { describe, expect, test } from "bun:test";
import {
  expectedExampleFamiliesOracle,
  expectedResearchVariantsOracle,
} from "./support/example-oracles.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  renderTemplatesFor,
  runConsumerCli,
  runCoreCli,
} from "./support/family-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  commandTimeoutMilliseconds,
  fingerprint,
  testTimeoutForCommands,
  wikiFixture,
} from "./support/wiki.ts";

const sixCommandExampleLifecycleTimeout = testTimeoutForCommands(6);
const threeCommandVariantOptionsTimeout = testTimeoutForCommands(3);
const twoCommandCoreAndConsumerTimeout = testTimeoutForCommands(2);
const threeCommandInvalidOptionRefusalsTimeout = testTimeoutForCommands(3);
const sevenMalformedExampleCasesTimeout = testTimeoutForCommands(7);

const expectedHolidayFingerprintOracle =
  "sha256:48ee2692fcddeaae8051a0c9a190fd10afdd6da8083e026f9cde8d29b11a7a42";

const expectedAllResearchFingerprintOracle =
  "sha256:b4edae38e2c0fa502cb4504066dfae606553a4b9d9146af89976f27cb03912d6";

const expectedProjectFingerprintOracle =
  "sha256:7adfd4e50acfc1358207f05a5d63bd84a465602f9b46d267cbf256dfedbea491";

const expectedHolidayEntryOracle = {
  family: "research",
  folder: "wiki/research/",
  familyFields: [],
  headings: [
    {
      name: "Question",
      hint: "Say what was asked and why, in one or two sentences. Link the subject note in the first line.",
      optional: false,
    },
    {
      name: "Answer",
      hint: "Give the verdict; the summary is its short form.",
      optional: false,
    },
    {
      name: "Findings",
      hint: "One claim per bullet, each with its source link.",
      optional: false,
    },
    {
      name: "Open questions",
      hint: "What is unverified or undecided. Omit this section if empty.",
      optional: true,
      afterVariants: true,
    },
    {
      name: "Evidence",
      hint: "Link the sources and saved outputs.",
      optional: false,
      afterVariants: true,
    },
  ],
  variants: [
    {
      name: "holiday",
      headings: [
        {
          name: "Options compared",
          hint: "A table: option, price, dates, cancellation terms, checked on. Omit this section if empty.",
        },
        {
          name: "Deadlines",
          hint: "Book by, cancel by and pay by dates. Omit this section if empty.",
        },
        {
          name: "Getting there",
          hint: "Routes and travel times. Omit this section if empty.",
        },
      ],
    },
  ],
  example: {
    name: "research",
    variants: ["holiday"],
    fingerprint: expectedHolidayFingerprintOracle,
  },
};

const validHolidayNote = `---
family: research
title: "Autumn Coastal Trip"
summary: "Compared two coastal routes for October."
created: "2026-11-28"
tags: [example-wiki]
variant: holiday
---

# Autumn Coastal Trip

## Question

Which coastal route fits a four-day October break?

## Answer

Take the southern rail route.

## Findings

- Direct morning train takes three hours.

## Deadlines

Book rail seats before 15 September.

## Evidence

- Rail timetable snapshot saved on 2026-11-28.
`;

describe("family example", () => {
  test("prints research --variant holiday with the expected fixed fingerprint and changes no file", () => {
    const workingDirectory = wikiFixture({
      "sentinel.txt": "unchanged\n",
    });
    const before = fingerprint(workingDirectory);

    const run = runCoreCli(
      ["family", "example", "research", "--variant", "holiday"],
      commandTimeoutMilliseconds,
      workingDirectory,
    );

    const after = fingerprint(workingDirectory);
    expect(after).toBe(before);
    expect(run.exitCode, run.envelope.message).toBe(0);
    expect(run.envelope.result.commandIdentity).toBe(
      "agent-wiki-core.family.example",
    );
    expect(run.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(run.envelope.message).toContain("research");
    expect(run.envelope.message).toContain("holiday");
    expect(run.envelope.result.data).toEqual({
      entry: expectedHolidayEntryOracle,
    });
  });

  test(
    "pastes the printed entry into a fixture table and passes family check, family drift, and edited-copy check",
    () => {
      const printed = runCoreCli([
        "family",
        "example",
        "research",
        "--variant",
        "holiday",
      ]);
      expect(printed.exitCode, printed.envelope.message).toBe(0);
      const data = printed.envelope.result.data ?? {};
      const entry = readObject(data["entry"], "data.entry", (record) => record);
      expect(entry).toEqual(expectedHolidayEntryOracle);

      const table = {
        baseTag: "example-wiki",
        discoveryTags: ["planning"],
        tagLimit: 2,
        summaryMaxLength: 200,
        unfiledFolder: "wiki/inbox/",
        familyFreeFolders: ["wiki/inbox/"],
        families: [entry],
      };
      const templates = renderTemplatesFor(table);
      const wiki = familyWikiFixture({
        table,
        templates,
        notes: {
          "wiki/research/autumn-coastal-trip.md": validHolidayNote,
        },
      });

      const familyCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wiki]),
      );
      expect(familyCheck.exitCode, familyCheck.message).toBe(0);
      expect(familyCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyCheck.notes).toBe(1);
      expect(familyCheck.findings).toEqual([]);

      const familyDrift = runCoreCli(["family", "drift", "--wiki", wiki]);
      expect(familyDrift.exitCode, familyDrift.envelope.message).toBe(0);
      expect(familyDrift.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(familyDrift.envelope.result.data).toEqual({ findings: [] });

      const editedEntry = {
        ...expectedHolidayEntryOracle,
        headings: [
          ...expectedHolidayEntryOracle.headings,
          {
            name: "Packing notes",
            hint: "Optional packing checklist.",
            optional: true,
            afterVariants: true,
          },
        ],
      };
      const editedTable = { ...table, families: [editedEntry] };
      const editedWiki = familyWikiFixture({
        table: editedTable,
        templates: renderTemplatesFor(editedTable),
        notes: {
          "wiki/research/autumn-coastal-trip.md": validHolidayNote,
        },
      });

      const editedCheck = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", editedWiki]),
      );
      expect(editedCheck.exitCode, editedCheck.message).toBe(0);
      expect(editedCheck.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(editedCheck.findings).toEqual([]);
    },
    sixCommandExampleLifecycleTimeout,
  );

  test(
    "includes every variant by default, counts repeated --variant once, and keeps the example order",
    () => {
      const allVariants = runCoreCli(["family", "example", "research"]);
      expect(allVariants.exitCode, allVariants.envelope.message).toBe(0);
      expect(allVariants.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      const allEntry = readObject(
        allVariants.envelope.result.data?.["entry"],
        "data.entry",
        (record) => record,
      );
      expect(allEntry["example"]).toEqual({
        name: "research",
        variants: expectedResearchVariantsOracle,
        fingerprint: expectedAllResearchFingerprintOracle,
      });

      const repeated = runCoreCli([
        "family",
        "example",
        "research",
        "--variant",
        "holiday",
        "--variant",
        "holiday",
      ]);
      expect(repeated.exitCode, repeated.envelope.message).toBe(0);
      expect(repeated.envelope.result.data).toEqual({
        entry: expectedHolidayEntryOracle,
      });

      const reordered = runCoreCli([
        "family",
        "example",
        "research",
        "--variant",
        "personal",
        "--variant",
        "holiday",
      ]);
      expect(reordered.exitCode, reordered.envelope.message).toBe(0);
      const reorderedEntry = readObject(
        reordered.envelope.result.data?.["entry"],
        "data.entry",
        (record) => record,
      );
      const reorderedExample = readObject(
        reorderedEntry["example"],
        "data.entry.example",
        (record) => record,
      );
      expect(reorderedExample["variants"]).toEqual(["holiday", "personal"]);
    },
    threeCommandVariantOptionsTimeout,
  );

  test(
    "omits example.variants for a family without variants and is mounted by wikiCoreFor",
    () => {
      const coreRun = runCoreCli(["family", "example", "project"]);
      expect(coreRun.exitCode, coreRun.envelope.message).toBe(0);
      expect(coreRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      const entry = readObject(
        coreRun.envelope.result.data?.["entry"],
        "data.entry",
        (record) => record,
      );
      expect(entry["example"]).toEqual({
        name: "project",
        fingerprint: expectedProjectFingerprintOracle,
      });
      expect(Object.hasOwn(entry, "variants")).toBe(false);

      const consumerRun = runConsumerCli(["family", "example", "project"]);
      expect(consumerRun.exitCode, consumerRun.envelope.message).toBe(0);
      expect(consumerRun.envelope.result.commandIdentity).toBe(
        "fixture-wiki.family.example",
      );
      expect(consumerRun.envelope.result.causeCode).toBe("SUCCESS_UNCHANGED");
      expect(consumerRun.envelope.result.data).toEqual(
        coreRun.envelope.result.data,
      );
    },
    twoCommandCoreAndConsumerTimeout,
  );

  test(
    "refuses an unknown example and an unknown --variant with exit 3 and DOMAIN_PRECONDITION_UNMET listing valid names",
    () => {
      const unknownExample = runCoreCli(["family", "example", "not-a-family"]);
      expect(unknownExample.exitCode, unknownExample.envelope.message).toBe(3);
      expect(unknownExample.envelope.result.commandIdentity).toBe(
        "agent-wiki-core.family.example",
      );
      expect(unknownExample.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(unknownExample.envelope.message).toContain("not-a-family");
      for (const validName of expectedExampleFamiliesOracle) {
        expect(unknownExample.envelope.message).toContain(validName);
      }

      const unknownVariant = runCoreCli([
        "family",
        "example",
        "research",
        "--variant",
        "work",
      ]);
      expect(unknownVariant.exitCode, unknownVariant.envelope.message).toBe(3);
      expect(unknownVariant.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(unknownVariant.envelope.message).toContain("work");
      for (const validVariant of expectedResearchVariantsOracle) {
        expect(unknownVariant.envelope.message).toContain(validVariant);
      }

      const variantOnVariantless = runCoreCli([
        "family",
        "example",
        "project",
        "--variant",
        "holiday",
      ]);
      expect(
        variantOnVariantless.exitCode,
        variantOnVariantless.envelope.message,
      ).toBe(3);
      expect(variantOnVariantless.envelope.result.causeCode).toBe(
        "DOMAIN_PRECONDITION_UNMET",
      );
      expect(variantOnVariantless.envelope.message).toContain("holiday");
      expect(variantOnVariantless.envelope.message).toContain("project");
    },
    threeCommandInvalidOptionRefusalsTimeout,
  );

  test(
    "refuses malformed example records in family-table.json naming the key",
    () => {
      const baseFamily = {
        family: "project",
        folder: "wiki/projects/",
        headings: [{ name: "Purpose", optional: false }],
      };

      const malformedCases: readonly [unknown, string][] = [
        ["research", "example"],
        [
          {
            name: "project",
            fingerprint: expectedProjectFingerprintOracle,
            extra: true,
          },
          "example.extra",
        ],
        [
          { name: "", fingerprint: expectedProjectFingerprintOracle },
          "example.name",
        ],
        [{ name: "project", fingerprint: "md5:1234" }, "example.fingerprint"],
        [
          {
            name: "project",
            variants: [],
            fingerprint: expectedProjectFingerprintOracle,
          },
          "example.variants",
        ],
        [
          {
            name: "project",
            variants: ["holiday", "holiday"],
            fingerprint: expectedProjectFingerprintOracle,
          },
          "example.variants",
        ],
        [
          {
            name: "project",
            variants: "holiday",
            fingerprint: expectedProjectFingerprintOracle,
          },
          "example.variants",
        ],
      ];

      for (const [badExample, expectedKey] of malformedCases) {
        const wiki = familyWikiFixture({
          table: {
            families: [{ ...baseFamily, example: badExample }],
          },
        });
        const run = runCoreCli(["family", "list", "--wiki", wiki]);
        expect(run.exitCode, run.envelope.message).toBe(3);
        expect(run.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
        expect(run.envelope.message).toContain(expectedKey);
      }
    },
    sevenMalformedExampleCasesTimeout,
  );
});
