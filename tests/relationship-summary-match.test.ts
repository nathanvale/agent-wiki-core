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

function approvedChapter(heading: string, summaryLine: string): string {
  return [
    `### ${heading}`,
    "",
    summaryLine,
    "",
    "- Observed: We met twice for coffee after the August mix-up.",
  ].join("\n");
}

function draftChapter(heading: string, summaryLine: string): string {
  return [
    `### ${heading}`,
    "",
    summaryLine,
    "Suggested moment: Planning the winter seed swap",
    "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
    "",
    "- Observed: We checked in twice about the winter roster.",
  ].join("\n");
}

describe("spec C check 4: summary line matches provenance fields", () => {
  test("passes when every part agrees across gap counts, kind counts, 1 text, no messages and draft windows", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: "2026-10 Q4 Oct to Dec",
        plain: draftChapter(
          "2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "1 Oct to 20 Nov 2026 so far · 42 texts, 10 emails · no gaps · not yet approved",
        ),
        appearance: "draft",
        fields: chapterFields({
          window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
          counted: "42 texts, 10 emails",
          coverageGaps: "none",
          claimEvidence: "1: chat:t1",
          approved: null,
        }),
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · Five kinds and two gaps",
          "1 Jul to 30 Sep 2026 · 612 texts, 140 emails, 26 voice notes and 12 other · 2 gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
          counted: "612 texts, 140 emails, 26 voice notes, 8 calls, 4 letters",
          coverageGaps: "chat 2026-07-05, mail 2026-07-10 to 2026-07-12",
          claimEvidence: "1: chat:t2",
          approved: "2026-10-03 by Ada",
        }),
      },
      {
        key: "2026-06 June",
        plain: approvedChapter(
          "2026-06 June · Three kinds and no gaps",
          "1 Jun to 30 Jun 2026 · 30 texts, 20 emails, 10 voice notes · no gaps · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-06-01 to 2026-06-30 Europe/Lisbon",
          counted: "30 texts, 20 emails, 10 voice notes",
          coverageGaps: "none",
          claimEvidence: "1: chat:t3",
          approved: "2026-07-02 by Ada",
        }),
      },
      {
        key: "2026-05 May",
        plain: approvedChapter(
          "2026-05 May · One text and one gap",
          "1 May to 31 May 2026 · 1 text · 1 gap · approved by Ada",
        ),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-05-01 to 2026-05-31 Europe/Lisbon",
          counted: "1 text",
          coverageGaps: "chat 2026-05-14",
          claimEvidence: "1: chat:t4",
          approved: "2026-06-02 by Ada",
        }),
      },
      {
        key: "2026-04 April",
        plain: [
          "### 2026-04 April · Quiet month",
          "",
          "1 Apr to 30 Apr 2026 · no messages · no gaps · approved by Ada",
        ].join("\n"),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
          counted: "none",
          coverageGaps: "none",
          claimEvidence: "none",
          approved: "2026-05-02 by Ada",
        }),
      },
    ]);

    expect(findings).toEqual([]);
  });

  test("reports one summary-mismatch naming the part, both values and a Repair line for every listed mismatch", async () => {
    const cases: readonly {
      readonly name: string;
      readonly key: string;
      readonly appearance: "approved" | "draft";
      readonly plain: string;
      readonly fields: string;
      readonly detailIncludes: readonly string[];
    }[] = [
      {
        name: "first date differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "2 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        ),
        fields: chapterFields({ counted: "12 texts" }),
        detailIncludes: ["first date", "2026-07-02", "2026-07-01", "Repair:"],
      },
      {
        name: "last date differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 29 Sep 2026 · 12 texts · no gaps · approved by Ada",
        ),
        fields: chapterFields({ counted: "12 texts" }),
        detailIncludes: ["last date", "2026-09-29", "2026-09-30", "Repair:"],
      },
      {
        name: "count differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 610 texts, 140 emails, 26 voice notes · no gaps · approved by Ada",
        ),
        fields: chapterFields(),
        detailIncludes: ["count", "610 texts", "612 texts", "Repair:"],
      },
      {
        name: "count name differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 612 messages, 140 emails, 26 voice notes · no gaps · approved by Ada",
        ),
        fields: chapterFields(),
        detailIncludes: ["count name", "messages", "texts", "Repair:"],
      },
      {
        name: "kind order differs with unequal counts",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 140 emails, 612 texts, 26 voice notes · no gaps · approved by Ada",
        ),
        fields: chapterFields(),
        detailIncludes: [
          "kind order",
          "140 emails, 612 texts, 26 voice notes",
          "612 texts, 140 emails, 26 voice notes",
          "Repair:",
        ],
      },
      {
        name: "kind order differs with equal counts",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 10 texts, 10 emails · no gaps · approved by Ada",
        ),
        fields: chapterFields({ counted: "10 emails, 10 texts" }),
        detailIncludes: [
          "kind order",
          "10 texts, 10 emails",
          "10 emails, 10 texts",
          "Repair:",
        ],
      },
      {
        name: "other sum differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 612 texts, 140 emails, 26 voice notes and 10 other · no gaps · approved by Ada",
        ),
        fields: chapterFields({
          counted: "612 texts, 140 emails, 26 voice notes, 8 calls, 4 letters",
        }),
        detailIncludes: ["other", "10", "12", "Repair:"],
      },
      {
        name: "gap count differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · 1 gap · approved by Ada",
        ),
        fields: chapterFields({
          counted: "12 texts",
          coverageGaps: "chat 2026-07-05, mail 2026-07-10 to 2026-07-12",
        }),
        detailIncludes: ["gap count", "1", "2", "Repair:"],
      },
      {
        name: "attribution differs",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Sam",
        ),
        fields: chapterFields({
          counted: "12 texts",
          approved: "2026-10-03 by Ada",
        }),
        detailIncludes: ["attribution", "Sam", "Ada", "Repair:"],
      },
      {
        name: "title key does not match window",
        key: "2026-04 Q2 Apr to Jun",
        appearance: "approved",
        plain: approvedChapter(
          "2026-04 Q2 Apr to Jun · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        ),
        fields: chapterFields({ counted: "12 texts" }),
        detailIncludes: ["title key", "2026-04", "2026-07", "Repair:"],
      },
      {
        name: "title month does not match quarter window",
        key: "2026-07 July",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 July · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
        ),
        fields: chapterFields({ counted: "12 texts" }),
        detailIncludes: [
          "title",
          "2026-07 July",
          "2026-07-01 to 2026-09-30",
          "Repair:",
        ],
      },
      {
        name: "title quarter does not match month window",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 31 Jul 2026 · 12 texts · no gaps · approved by Ada",
        ),
        fields: chapterFields({
          window: "2026-07-01 to 2026-07-31 Europe/Lisbon",
          counted: "12 texts",
        }),
        detailIncludes: [
          "title",
          "2026-07 Q3 Jul to Sep",
          "2026-07-01 to 2026-07-31",
          "Repair:",
        ],
      },
      {
        name: "approved chapter window is not one calendar month or quarter",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 15 Sep 2026 · 12 texts · no gaps · approved by Ada",
        ),
        fields: chapterFields({
          window: "2026-07-01 to 2026-09-15 Europe/Lisbon",
          counted: "12 texts",
        }),
        detailIncludes: [
          "window",
          "2026-07-01 to 2026-09-15",
          "2026-07-01 to 2026-09-30",
          "Repair:",
        ],
      },
      {
        name: "draft chapter window does not start on first day",
        key: "2026-10 Q4 Oct to Dec",
        appearance: "draft",
        plain: draftChapter(
          "2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "2 Oct to 20 Nov 2026 so far · 12 texts · no gaps · not yet approved",
        ),
        fields: chapterFields({
          window: "2026-10-02 to 2026-11-20 Europe/Lisbon",
          counted: "12 texts",
          approved: null,
        }),
        detailIncludes: [
          "window",
          "2026-10-02 to 2026-11-20",
          "2026-10-01 to 2026-12-31",
          "Repair:",
        ],
      },
      {
        name: "draft chapter window ends outside its quarter",
        key: "2026-10 Q4 Oct to Dec",
        appearance: "draft",
        plain: draftChapter(
          "2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "1 Oct 2026 to 1 Jan 2027 so far · 12 texts · no gaps · not yet approved",
        ),
        fields: chapterFields({
          window: "2026-10-01 to 2027-01-01 Europe/Lisbon",
          counted: "12 texts",
          approved: null,
        }),
        detailIncludes: [
          "window",
          "2026-10-01 to 2027-01-01",
          "2026-10-01 to 2026-12-31",
          "Repair:",
        ],
      },
      {
        name: "recorded chapter summary line has no counted part with counted items",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · approved by Ada",
        ),
        fields: chapterFields({ counted: "12 texts" }),
        detailIncludes: ["counted", "12 texts", "Repair:"],
      },
      {
        name: "recorded chapter summary line has no counted part with nothing counted",
        key: "2026-07 Q3 Jul to Sep",
        appearance: "approved",
        plain: [
          "### 2026-07 Q3 Jul to Sep · A quiet summer",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
        ].join("\n"),
        fields: chapterFields({ counted: "none", claimEvidence: "none" }),
        detailIncludes: ["counted", "no messages", "Repair:"],
      },
    ];

    for (const testCase of cases) {
      const findings = await checkRecordedBlocks([
        {
          key: testCase.key,
          plain: testCase.plain,
          appearance: testCase.appearance,
          fields: testCase.fields,
        },
      ]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual(["summary-mismatch"]);
      const detail = findings[0]?.detail ?? "";
      for (const expectedText of testCase.detailIncludes) {
        expect(detail, `${testCase.name}: missing "${expectedText}"`).toContain(
          expectedText,
        );
      }
    }
  });

  test("real process fixture-block put and family check report summary-mismatch", () => {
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

    const put = runConsumerCli(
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
        approvedChapter(
          "2026-07 Q3 Jul to Sep · A summer of small repairs",
          "1 Jul to 30 Sep 2026 · 610 texts, 140 emails, 26 voice notes · no gaps · approved by Sam",
        ),
        "--appearance",
        "approved",
        "--written-on",
        "2026-10-03T08:00:00Z",
        "--fields",
        chapterFields(),
      ],
      undefined,
      env,
    );
    expect(put.exitCode).toBe(0);

    const check = readFamilyCheckRun(
      runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
    );
    expect(check.exitCode).toBe(0);
    const relationshipFindings = check.findings.filter(
      (finding) => finding.check === "relationship",
    );
    expect(relationshipFindings.map((finding) => finding.kind)).toEqual([
      "summary-mismatch",
      "summary-mismatch",
    ]);
    expect(relationshipFindings[0]?.detail).toContain("610 texts");
    expect(relationshipFindings[0]?.detail).toContain("612 texts");
    expect(relationshipFindings[0]?.detail).toContain("Repair:");
    expect(relationshipFindings[1]?.detail).toContain("Sam");
    expect(relationshipFindings[1]?.detail).toContain("Ada");
    expect(relationshipFindings[1]?.detail).toContain("Repair:");
  });
});
