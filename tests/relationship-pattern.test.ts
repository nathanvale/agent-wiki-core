import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runConsumerCli,
} from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import {
  chapterFields,
  checkRecordedBlocks,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";

function chapterWithClaim(
  heading: string,
  summaryLine: string,
  claimLine: string,
): string {
  return [heading, "", summaryLine, "", claimLine].join("\n");
}

const quietSpringBlock = {
  key: "2026-04 Q2 Apr to Jun",
  plain: [
    "### 2026-04 Q2 Apr to Jun · A quiet spring",
    "",
    "1 Apr to 30 Jun 2026 · no messages · no gaps · approved by Ada",
  ].join("\n"),
  appearance: "approved" as const,
  fields: chapterFields({
    window: "2026-04-01 to 2026-06-30 Europe/Lisbon",
    counted: "none",
    claimEvidence: "none",
    approved: "2026-07-02 by Ada",
  }),
};

describe("spec C check 5: pattern rule on recorded blocks", () => {
  test("passes a pattern line citing two non-overlapping chapters in the note and when the second chapter left the note into leftNote", async () => {
    const inNoteFindings = await checkRecordedBlocks([
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: chapterWithClaim(
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
          "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        }),
      },
      quietSpringBlock,
    ]);
    expect(inNoteFindings).toEqual([]);

    const leftNoteFindings = await checkRecordedBlocks([
      quietSpringBlock,
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: chapterWithClaim(
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
          "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        }),
        omit: ["2026-04 Q2 Apr to Jun"],
      },
    ]);
    expect(leftNoteFindings).toEqual([]);
  });

  test("reports pattern findings for one chapter only, overlapping windows (in-note and leftNote) and missing owner confirmation, and skips overlap when no store holds the second chapter", async () => {
    const singleChapterCases: readonly {
      readonly name: string;
      readonly claimEvidence: string;
    }[] = [
      { name: "one chapter only", claimEvidence: "1: chapter 2026-07" },
      {
        name: "same chapter cited twice",
        claimEvidence: "1: chapter 2026-07, chapter 2026-07",
      },
      { name: "locator only", claimEvidence: "1: chat:t62-0924" },
    ];
    for (const testCase of singleChapterCases) {
      const findings = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: chapterWithClaim(
            "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
            "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
            "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
          ),
          appearance: "approved",
          fields: chapterFields({
            counted: "12 texts",
            claimEvidence: testCase.claimEvidence,
          }),
        },
      ]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual(["pattern-chapter-count"]);
    }

    const overlappingInNoteFindings = await checkRecordedBlocks([
      {
        key: "2026-08 August",
        plain: chapterWithClaim(
          "### 2026-08 August · Late summer shifts",
          "1 Aug to 31 Aug 2026 · 12 texts · no gaps · approved by Ada",
          "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-09-02",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-08-01 to 2026-08-31 Europe/Lisbon",
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-07, chapter 2026-08",
          approved: "2026-09-02 by Ada",
        }),
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · no messages · no gaps · approved by Ada",
        ].join("\n"),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
          counted: "none",
          claimEvidence: "none",
        }),
      },
    ]);
    expect(overlappingInNoteFindings.map((finding) => finding.kind)).toEqual([
      "pattern-overlapping-windows",
      "shape-chapter-order",
    ]);

    const overlappingLeftNoteFindings = await checkRecordedBlocks([
      {
        key: "2026-04 Q2 Apr to Jun",
        plain: [
          "### 2026-04 Q2 Apr to Jun · Spring spill",
          "",
          "1 Apr to 15 Jul 2026 · no messages · no gaps · approved by Ada",
        ].join("\n"),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-01 to 2026-07-15 Europe/Lisbon",
          counted: "none",
          claimEvidence: "none",
          approved: "2026-07-16 by Ada",
        }),
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: chapterWithClaim(
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
          "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        }),
        omit: ["2026-04 Q2 Apr to Jun"],
      },
    ]);
    expect(overlappingLeftNoteFindings.map((finding) => finding.kind)).toEqual([
      "pattern-overlapping-windows",
    ]);

    const unconfirmedFindings = await checkRecordedBlocks([
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: chapterWithClaim(
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
          "- Pattern: We repair quickly after a direct call.",
        ),
        appearance: "approved",
        fields: chapterFields({
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        }),
      },
      quietSpringBlock,
    ]);
    expect(unconfirmedFindings.map((finding) => finding.kind)).toEqual([
      "pattern-unconfirmed",
    ]);

    const missingStoreEntryFindings = await checkRecordedBlocks([
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: chapterWithClaim(
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
          "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
        ),
        appearance: "approved",
        fields: chapterFields({
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        }),
      },
    ]);
    expect(missingStoreEntryFindings).toEqual([]);
  });

  test("generated matrix of chapter window overlap boundaries holds", async () => {
    const windowBoundaryCases: readonly {
      readonly name: string;
      readonly currentKey: string;
      readonly currentHeading: string;
      readonly currentSummary: string;
      readonly currentWindow: string;
      readonly earlierKey: string;
      readonly earlierHeading: string;
      readonly earlierSummary: string;
      readonly earlierWindow: string;
      readonly claimEvidence: string;
      readonly expectedKinds: readonly string[];
    }[] = [
      {
        name: "separated calendar quarters do not overlap",
        currentKey: "2026-07 Q3 Jul to Sep",
        currentHeading: "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
        currentSummary:
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        currentWindow: "2026-07-01 to 2026-09-30 Europe/Lisbon",
        earlierKey: "2026-01 Q1 Jan to Mar",
        earlierHeading: "### 2026-01 Q1 Jan to Mar · Earlier period",
        earlierSummary:
          "1 Jan to 31 Mar 2026 · no messages · no gaps · approved by Ada",
        earlierWindow: "2026-01-01 to 2026-03-31 Europe/Lisbon",
        claimEvidence: "1: chapter 2026-01, chapter 2026-07",
        expectedKinds: [],
      },
      {
        name: "adjacent calendar quarters (day before start) do not overlap",
        currentKey: "2026-07 Q3 Jul to Sep",
        currentHeading: "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
        currentSummary:
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        currentWindow: "2026-07-01 to 2026-09-30 Europe/Lisbon",
        earlierKey: "2026-04 Q2 Apr to Jun",
        earlierHeading: "### 2026-04 Q2 Apr to Jun · Earlier period",
        earlierSummary:
          "1 Apr to 30 Jun 2026 · no messages · no gaps · approved by Ada",
        earlierWindow: "2026-04-01 to 2026-06-30 Europe/Lisbon",
        claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        expectedKinds: [],
      },
      {
        name: "same boundary day as start overlaps (non-calendar approved window also triggers summary-mismatch because calendar windows cannot share one day)",
        currentKey: "2026-07 Q3 Jul to Sep",
        currentHeading: "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
        currentSummary:
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        currentWindow: "2026-07-01 to 2026-09-30 Europe/Lisbon",
        earlierKey: "2026-04 Q2 Apr to Jun",
        earlierHeading: "### 2026-04 Q2 Apr to Jun · Earlier period",
        earlierSummary:
          "1 Apr to 1 Jul 2026 · no messages · no gaps · approved by Ada",
        earlierWindow: "2026-04-01 to 2026-07-01 Europe/Lisbon",
        claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        expectedKinds: [
          "summary-mismatch",
          "pattern-overlapping-windows",
          "shape-chapter-order",
        ],
      },
      {
        name: "contained calendar month inside calendar quarter overlaps",
        currentKey: "2026-08 August",
        currentHeading: "### 2026-08 August · Late summer shifts",
        currentSummary:
          "1 Aug to 31 Aug 2026 · 12 texts · no gaps · approved by Ada",
        currentWindow: "2026-08-01 to 2026-08-31 Europe/Lisbon",
        earlierKey: "2026-07 Q3 Jul to Sep",
        earlierHeading: "### 2026-07 Q3 Jul to Sep · Earlier period",
        earlierSummary:
          "1 Jul to 30 Sep 2026 · no messages · no gaps · approved by Ada",
        earlierWindow: "2026-07-01 to 2026-09-30 Europe/Lisbon",
        claimEvidence: "1: chapter 2026-07, chapter 2026-08",
        expectedKinds: ["pattern-overlapping-windows", "shape-chapter-order"],
      },
      {
        name: "identical window overlaps (distinct chapter keys cannot share one calendar window, so title key also triggers summary-mismatch)",
        currentKey: "2026-07 Q3 Jul to Sep",
        currentHeading: "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
        currentSummary:
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        currentWindow: "2026-07-01 to 2026-09-30 Europe/Lisbon",
        earlierKey: "2026-04 Q2 Apr to Jun",
        earlierHeading: "### 2026-04 Q2 Apr to Jun · Earlier period",
        earlierSummary:
          "1 Jul to 30 Sep 2026 · no messages · no gaps · approved by Ada",
        earlierWindow: "2026-07-01 to 2026-09-30 Europe/Lisbon",
        claimEvidence: "1: chapter 2026-04, chapter 2026-07",
        expectedKinds: [
          "summary-mismatch",
          "pattern-overlapping-windows",
          "shape-chapter-order",
        ],
      },
    ];

    for (const testCase of windowBoundaryCases) {
      const findings = await checkRecordedBlocks([
        {
          key: testCase.currentKey,
          plain: chapterWithClaim(
            testCase.currentHeading,
            testCase.currentSummary,
            "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: testCase.currentWindow,
            counted: "12 texts",
            claimEvidence: testCase.claimEvidence,
          }),
        },
        {
          key: testCase.earlierKey,
          plain: [testCase.earlierHeading, "", testCase.earlierSummary].join(
            "\n",
          ),
          appearance: "approved",
          fields: chapterFields({
            window: testCase.earlierWindow,
            counted: "none",
            claimEvidence: "none",
            approved: "2026-07-02 by Ada",
          }),
        },
      ]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual([...testCase.expectedKinds]);
    }
  });

  test("real process fixture-block put with --omit and family check enforce pattern and tone rules together", () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: "",
        }),
      },
    });
    writeFileSync(
      join(wiki, "item-store-id.json"),
      JSON.stringify({ version: 1, storeId: firstStoreId }),
    );
    const stateHome = newStateHome();
    const env = {
      XDG_STATE_HOME: stateHome,
      FIXTURE_WIKI_INGESTION: "on",
      FIXTURE_WIKI_RELATIONSHIP: "on",
    };

    const putEarlier = runConsumerCli(
      [
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--section",
        "Relationship",
        "--key",
        quietSpringBlock.key,
        "--plain",
        quietSpringBlock.plain,
        "--appearance",
        "approved",
        "--written-on",
        "2026-07-02T08:00:00Z",
        "--fields",
        quietSpringBlock.fields,
      ],
      undefined,
      env,
    );
    expect(putEarlier.exitCode, putEarlier.envelope.message).toBe(0);

    const putCurrent = runConsumerCli(
      [
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada",
        "--section",
        "Relationship",
        "--key",
        "2026-07 Q3 Jul to Sep",
        "--plain",
        [
          "### 2026-07 Q3 Jul to Sep · draft, closes 1 Oct",
          "",
          "1 Jul to 20 Sep 2026 so far · 12 texts · no gaps · not yet approved",
          "Suggested moment: A summer of small repairs",
          "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          "",
          "- Inferred: The Friday reply read as curt.",
          "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
        ].join("\n"),
        "--appearance",
        "draft",
        "--written-on",
        "2026-10-03T08:00:00Z",
        "--fields",
        chapterFields({
          window: "2026-07-01 to 2026-09-20 Europe/Lisbon",
          counted: "12 texts",
          claimEvidence:
            "1: chat:t62-0924 | 2: chapter 2026-04, chapter 2026-07",
          recalledIdeas:
            "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          approved: null,
        }),
        "--omit",
        "2026-04 Q2 Apr to Jun",
      ],
      undefined,
      env,
    );
    expect(putCurrent.exitCode, putCurrent.envelope.message).toBe(0);

    const check = readFamilyCheckRun(
      runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
    );
    expect(check.exitCode, check.message).toBe(0);
    expect(
      check.findings
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind),
    ).toEqual(["tone-unmarked"]);
  });
});
