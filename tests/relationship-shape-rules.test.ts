import { describe, expect, test } from "bun:test";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";

const markedApprovedChapter = [
  "<!-- BEGIN:agent-wiki-core-block 2026-07 Q3 Jul to Sep -->",
  "> [!approved]- 2026-07 Q3 Jul to Sep · A summer of small repairs",
  ">",
  "> 1 Jul to 30 Sep 2026 · approved by Ada",
  ">",
  "> - Observed: We met twice for coffee after the August mix-up.",
  "<!-- END:agent-wiki-core-block 2026-07 Q3 Jul to Sep -->",
].join("\n");

const handKeptBrief = [
  "### The story so far",
  "",
  "- **Next:** Walk at the park on Saturday morning.",
].join("\n");

describe("spec C check 2: relationship block order across marked and hand-kept blocks", () => {
  test("preserves source order when a hand-kept brief sits above or below a marked chapter", async () => {
    const validWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [handKeptBrief, "", markedApprovedChapter].join("\n"),
        }),
      },
    });
    const validFindings = (
      await runInProcessFamilyCheck(validWiki, defaultRelationshipSettings)
    ).filter((finding) => finding.check === "relationship");
    expect(validFindings.map((finding) => finding.kind)).toEqual([]);

    const outOfOrderWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: [markedApprovedChapter, "", handKeptBrief].join("\n"),
        }),
      },
    });
    const outOfOrderFindings = (
      await runInProcessFamilyCheck(outOfOrderWiki, defaultRelationshipSettings)
    ).filter((finding) => finding.check === "relationship");
    expect(outOfOrderFindings.map((finding) => finding.kind)).toEqual([
      "shape-block-order",
    ]);
  });

  test("ignores complete single-line and multiline HTML comments before block splitting, body scanning and spacing checks", async () => {
    const cases = [
      {
        name: "multiline comment holding a heading and bullet",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "",
          "- Observed: We met twice for coffee.",
          "",
          "<!--",
          "### The story so far",
          "",
          "- Bad bullet inside comment.",
          "-->",
        ].join("\n"),
      },
      {
        name: "multiline comment holding a hidden label-word claim",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "",
          "<!--",
          "- Observed: That felt toxic.",
          "-->",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
      },
      {
        name: "standalone comment line between a summary line and its blank line",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "<!-- hint comment -->",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
      },
    ];

    for (const testCase of cases) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: testCase.relationship,
          }),
        },
      });
      const findings = (
        await runInProcessFamilyCheck(wiki, defaultRelationshipSettings)
      ).filter((finding) => finding.check === "relationship");
      expect(findings, testCase.name).toEqual([]);
    }
  });

  test("scans valid and misplaced draft lines for label words and four-word quoted runs", async () => {
    const cases = [
      {
        name: "label word in a valid Suggested moment line",
        relationship: [
          "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "",
          "1 Oct to 20 Nov 2026 so far · not yet approved",
          "Suggested moment: A toxic week in November",
          "",
          "- Observed: We talked about the schedule.",
        ].join("\n"),
        expectedKinds: ["label-word"],
      },
      {
        name: "label word in a valid Recalled ideas line",
        relationship: [
          "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "",
          "1 Oct to 20 Nov 2026 so far · not yet approved",
          "Recalled ideas from Hold Me Tight: Spot flaky habits / Stay reachable / Repair early",
          "",
          "- Observed: We talked about the schedule.",
        ].join("\n"),
        expectedKinds: ["label-word"],
      },
      {
        name: "label word on a misplaced Suggested moment line",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "Suggested moment: A toxic week in July",
          "",
          "- Observed: We talked about the schedule.",
        ].join("\n"),
        expectedKinds: ["label-word", "shape-draft-line"],
      },
      {
        name: "four-word quoted run on a misplaced Suggested moment line",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          'Suggested moment: She said "please never text me" then',
          "",
          "- Observed: We talked about the schedule.",
        ].join("\n"),
        expectedKinds: ["quote-run", "shape-draft-line"],
      },
    ];

    for (const testCase of cases) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            relationship: testCase.relationship,
          }),
        },
      });
      const findings = (
        await runInProcessFamilyCheck(wiki, defaultRelationshipSettings)
      ).filter((finding) => finding.check === "relationship");
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual(testCase.expectedKinds);
    }
  });
});
