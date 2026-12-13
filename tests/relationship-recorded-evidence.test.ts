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
  approvedChapterPlain,
  briefPlain,
  chapterFields,
  checkRecordedBlocks,
  draftChapterPlain,
  noClaimApprovedChapterPlain,
  singleClaimApprovedChapterPlain,
  validEvidenceBasis,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";

describe("spec C check 3: recorded blocks and evidence grammar", () => {
  test("passes valid recorded chapters, draft chapters, brief, no-claim block, any-source locators and reserved field positions", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: "The story so far",
        plain: briefPlain,
        appearance: "generated",
        fields: "claim evidence 1: chapter 2026-07; read 2026-10-04",
      },
      {
        key: "2026-10 Q4 Oct to Dec",
        plain: draftChapterPlain.replace("no gaps", "2 gaps"),
        appearance: "draft",
        fields: chapterFields({
          window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
          counted: "42 texts, 10 emails",
          coverageGaps: "chat 2026-10-05, mail 2026-10-10 to 2026-10-12",
          claimEvidence: "1: chat:msg-42, mail:m-07",
          recalledIdeas:
            "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          approved: null,
        }),
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: approvedChapterPlain
          .replace("26 voice notes", "26 voice notes and 5 other")
          .replace(
            "approved by Ada",
            "approved by Ada · revised 4 Oct 2026\nRevised because: Late notes arrived.",
          ),
        appearance: "approved",
        fields: [
          "window 2026-07-01 to 2026-09-30 Europe/Lisbon",
          "skipped 2026-05-01 to 2026-05-31",
          "counted 612 texts, 140 emails, 26 voice notes, 5 calls",
          "written episodes 14",
          "other episodes 2",
          "reflections 3",
          "remembered later 1",
          "log rows 4 through L9",
          "archetype versions partner@1",
          "coverage gaps none",
          "read-through 901",
          `evidence basis ${validEvidenceBasis}`,
          "claim evidence 1: chat:t62-0924, voice-memo:vm-11, signal-app:msg-42, chapter:2026-07 | 2: chapter 2026-04, mail:m-0412 | 3: chapter 2026-04, chapter 2026-07",
          "recalled ideas Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          "approved 2026-10-03 by Ada",
          "revised 2026-10-04",
          `replaces ${validEvidenceBasis}`,
          "links 1",
        ].join("; "),
      },
      {
        key: "2026-04 Q2 Apr to Jun",
        plain: [
          "### 2026-04 Q2 Apr to Jun · A quiet spring",
          "",
          "1 Apr to 30 Jun 2026 · no messages · no gaps · approved by Ada",
        ].join("\n"),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-01 to 2026-06-30 UTC",
          counted: "none",
          writtenEpisodes: "0",
          otherEpisodes: "0",
          reflections: "0",
          readThrough: "0",
          claimEvidence: "none",
          approved: "2026-07-02 by Ada",
        }),
      },
    ]);

    expect(findings).toEqual([]);
  });

  test("reports evidence findings for missing evidence, later chapter references, unknown spellings, unnamed claims and extra map entries", async () => {
    const cases: readonly {
      readonly name: string;
      readonly plain: string;
      readonly counted?: string;
      readonly claimEvidence: string;
      readonly expectedKinds: readonly string[];
    }[] = [
      {
        name: "claim with empty evidence list",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1:",
        expectedKinds: ["evidence-missing"],
      },
      {
        name: "claim citing a later chapter",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1: chapter 2026-10",
        expectedKinds: ["evidence-chapter-order"],
      },
      {
        name: "non-pattern claim citing its own chapter",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1: chapter 2026-07",
        expectedKinds: ["evidence-chapter-order"],
      },
      {
        name: "pattern claim citing a later chapter",
        plain: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · 12 texts · no gaps · approved by Ada",
          "",
          "- Pattern: We repair quickly; Owner confirmed 2026-10-03",
        ].join("\n"),
        counted: "12 texts",
        claimEvidence: "1: chapter 2026-07, chapter 2026-10",
        expectedKinds: ["evidence-chapter-order"],
      },
      {
        name: "unknown entry spelling of the form <word> <value>",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1: log 2026-W30-01",
        expectedKinds: ["evidence-unknown-entry"],
      },
      {
        name: "unknown entry spelling alongside a valid locator",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1: chat:m-1, memo foo",
        expectedKinds: ["evidence-unknown-entry"],
      },
      {
        name: "malformed link entry alongside a valid locator",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1: chat:m-1, link opaque-77",
        expectedKinds: ["evidence-link-malformed"],
      },
      {
        name: "claim unnamed in claim evidence map",
        plain: approvedChapterPlain,
        claimEvidence: "1: chat:m-1 | 3: chapter 2026-04, chapter 2026-07",
        expectedKinds: ["evidence-claim-unnamed"],
      },
      {
        name: "single claim with claim evidence none",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "none",
        expectedKinds: ["evidence-claim-unnamed"],
      },
      {
        name: "map entry naming no claim line",
        plain: singleClaimApprovedChapterPlain,
        counted: "12 texts",
        claimEvidence: "1: chat:m-1 | 2: chat:m-2",
        expectedKinds: ["evidence-map-entry"],
      },
      {
        name: "no-claim block with a map entry",
        plain: noClaimApprovedChapterPlain,
        counted: "none",
        claimEvidence: "1: chat:m-1",
        expectedKinds: ["evidence-map-entry"],
      },
    ];

    for (const testCase of cases) {
      const findings = await checkRecordedBlocks([
        {
          key: "2026-07 Q3 Jul to Sep",
          plain: testCase.plain,
          appearance: "approved",
          fields: chapterFields({
            ...(testCase.counted === undefined
              ? {}
              : { counted: testCase.counted }),
            claimEvidence: testCase.claimEvidence,
          }),
        },
      ]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual([...testCase.expectedKinds]);
    }
  });

  test("real process fixture-block put and family check enforce provenance and evidence rules with both options on", () => {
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
        singleClaimApprovedChapterPlain,
        "--appearance",
        "approved",
        "--written-on",
        "2026-10-03T08:00:00Z",
        "--fields",
        chapterFields({
          counted: "12 texts",
          claimEvidence: "1: chapter 2026-10",
          approved: null,
        }),
      ],
      undefined,
      env,
    );
    expect(put.exitCode, put.envelope.message).toBe(0);

    const check = readFamilyCheckRun(
      runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
    );
    expect(check.exitCode, check.message).toBe(0);
    expect(
      check.findings
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind),
    ).toEqual(["evidence-chapter-order", "shape-provenance-missing-field"]);
  });
});
