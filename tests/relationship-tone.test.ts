import { describe, expect, test } from "bun:test";
import {
  chapterFields,
  checkRecordedBlocks,
} from "./support/relationship-recorded.ts";

function draftChapterWithClaim(claimLine: string): string {
  return [
    "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
    "",
    "1 Oct to 20 Nov 2026 so far · 12 texts · no gaps · not yet approved",
    "Suggested moment: Planning the winter seed swap",
    "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
    "",
    claimLine,
  ].join("\n");
}

describe("spec C check 5: tone rule on recorded blocks", () => {
  test("reports a tone finding for a tone word backed only by written sources, and none when unclear or backed by another source or chapter", async () => {
    const cases: readonly {
      readonly name: string;
      readonly claim: string;
      readonly claimEvidence: string;
      readonly expectedKinds: readonly string[];
    }[] = [
      {
        name: "tone word backed by one written source",
        claim: "- Inferred: The Friday reply read as curt.",
        claimEvidence: "1: chat:t62-0924",
        expectedKinds: ["tone-unmarked"],
      },
      {
        name: "tone word backed by multiple written sources",
        claim: "- Inferred: The weekend messages felt cold.",
        claimEvidence: "1: chat:t62-0924, mail:m-0412",
        expectedKinds: ["tone-unmarked"],
      },
      {
        name: "tone word with unclear passes",
        claim: "- Inferred: The Friday reply read as curt (tone unclear).",
        claimEvidence: "1: chat:t62-0924",
        expectedKinds: [],
      },
      {
        name: "tone word with capitalised Unclear passes",
        claim: "- Inferred: Unclear whether the short mail was angry.",
        claimEvidence: "1: mail:m-0412",
        expectedKinds: [],
      },
      {
        name: "tone word with written plus non-written source passes",
        claim: "- Inferred: The Friday exchange sounded curt on the call.",
        claimEvidence: "1: chat:t62-0924, reflection:r-11",
        expectedKinds: [],
      },
      {
        name: "tone word citing an earlier chapter passes",
        claim: "- Inferred: The pause felt cold compared with spring.",
        claimEvidence: "1: chapter 2026-04",
        expectedKinds: [],
      },
      {
        name: "claim with no tone word backed by written sources passes",
        claim: "- Observed: Three short replies arrived on Friday.",
        claimEvidence: "1: chat:t62-0924",
        expectedKinds: [],
      },
    ];

    for (const testCase of cases) {
      const findings = await checkRecordedBlocks([
        {
          key: "2026-10 Q4 Oct to Dec",
          plain: draftChapterWithClaim(testCase.claim),
          appearance: "draft",
          fields: chapterFields({
            window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
            counted: "12 texts",
            claimEvidence: testCase.claimEvidence,
            recalledIdeas:
              "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
            approved: null,
          }),
        },
      ]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual([...testCase.expectedKinds]);
    }
  });

  test("generated matrix of tone words, written vs non-written sources and unclear holds", async () => {
    const toneWords = ["curt", "cold", "angry"] as const;
    const evidenceSets: readonly {
      readonly label: string;
      readonly evidence: string;
      readonly writtenOnly: boolean;
    }[] = [
      { label: "chat only", evidence: "1: chat:m-1", writtenOnly: true },
      { label: "mail only", evidence: "1: mail:e-1", writtenOnly: true },
      {
        label: "chat and mail",
        evidence: "1: chat:m-1, mail:e-1",
        writtenOnly: true,
      },
      {
        label: "chat and reflection",
        evidence: "1: chat:m-1, reflection:r-1",
        writtenOnly: false,
      },
      {
        label: "chapter reference",
        evidence: "1: chapter 2026-04",
        writtenOnly: false,
      },
    ];

    for (const toneWord of toneWords) {
      for (const source of evidenceSets) {
        for (const hasUnclear of [false, true]) {
          const claim = hasUnclear
            ? `- Inferred: The reply read as ${toneWord} (tone unclear).`
            : `- Inferred: The reply read as ${toneWord}.`;
          const expected =
            source.writtenOnly && !hasUnclear ? ["tone-unmarked"] : [];
          const findings = await checkRecordedBlocks([
            {
              key: "2026-10 Q4 Oct to Dec",
              plain: draftChapterWithClaim(claim),
              appearance: "draft",
              fields: chapterFields({
                window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
                counted: "12 texts",
                claimEvidence: source.evidence,
                recalledIdeas:
                  "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
                approved: null,
              }),
            },
          ]);
          expect(
            findings.map((finding) => finding.kind),
            `${toneWord} | ${source.label} | unclear=${String(hasUnclear)}`,
          ).toEqual(expected);
        }
      }
    }
  });
});
