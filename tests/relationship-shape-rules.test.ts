import { describe, expect, test } from "bun:test";
import { wikiCoreFor } from "agent-wiki-core/commands";
import { familyWikiFixture } from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";
import { root } from "./support/wiki.ts";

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
      ).toEqual([...testCase.expectedKinds]);
    }
  });

  test("enforces date continuation, trimmed brief cues, unspaced middle dots, draft prefix and safe integer counts", async () => {
    const cases: readonly {
      readonly name: string;
      readonly relationship: string;
      readonly expectedKinds: readonly string[];
    }[] = [
      {
        name: "Owner confirmed with trailing date continuation fails",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "",
          "- Pattern: We pause before replying; Owner confirmed 2026-10-03-99",
        ].join("\n"),
        expectedKinds: ["pattern-unconfirmed"],
      },
      {
        name: "Owner confirmed followed by ordinary punctuation passes",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "",
          "- Pattern: We pause before replying; Owner confirmed 2026-10-03.",
        ].join("\n"),
        expectedKinds: [],
      },
      {
        name: "whitespace-only brief cue fails",
        relationship: [
          "### The story so far",
          "",
          "- ** :** Walk on Saturday.",
        ].join("\n"),
        expectedKinds: ["shape-brief-cue"],
      },
      {
        name: "unspaced middle dot in moment title fails",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · Summer·repairs",
          "",
          "1 Jul to 30 Sep 2026 · approved by Ada",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
        expectedKinds: ["shape-chapter-title"],
      },
      {
        name: "unspaced middle dot in Suggested moment fails",
        relationship: [
          "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "",
          "1 Oct to 20 Nov 2026 so far · not yet approved",
          "Suggested moment: Summer·repairs",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
        expectedKinds: ["shape-draft-line"],
      },
      {
        name: "approved moment title containing 'draft, closes' as a substring passes",
        relationship: [
          "### 2026-07 July · We joked about draft, closes tomorrow",
          "",
          "1 Jul to 31 Jul 2026 · approved by Ada",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
        expectedKinds: [],
      },
      {
        name: "summary line count beyond Number.MAX_SAFE_INTEGER fails",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · 9007199254740993 texts, 9007199254740992 emails · no gaps · approved by Ada",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
        expectedKinds: ["shape-summary-line"],
      },
      {
        name: "summary line other count beyond Number.MAX_SAFE_INTEGER fails",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · 30 texts, 20 emails, 10 voice notes and 9007199254740993 other · no gaps · approved by Ada",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
        expectedKinds: ["shape-summary-line"],
      },
      {
        name: "summary line gap count beyond Number.MAX_SAFE_INTEGER fails",
        relationship: [
          "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
          "",
          "1 Jul to 30 Sep 2026 · 10 texts · 9007199254740993 gaps · approved by Ada",
          "",
          "- Observed: We met twice for coffee.",
        ].join("\n"),
        expectedKinds: ["shape-summary-line"],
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
      ).toEqual([...testCase.expectedKinds]);
    }
  });
});

describe("spec C check 8: malformed relationship settings", () => {
  test("wikiCoreFor refuses malformed relationship shapes and padded headings with actionable Invalid relationship settings errors", () => {
    const malformedCases: readonly {
      readonly name: string;
      readonly settings: unknown;
      readonly expectedPattern: RegExp;
    }[] = [
      {
        name: "empty relationship object",
        settings: {},
        expectedPattern:
          /Invalid relationship settings:.*sectionHeading.*Repair:/s,
      },
      {
        name: "null labelWords",
        settings: { ...defaultRelationshipSettings, labelWords: null },
        expectedPattern: /Invalid relationship settings:.*labelWords.*Repair:/s,
      },
      {
        name: "non-string labelWords entry",
        settings: { ...defaultRelationshipSettings, labelWords: ["toxic", 42] },
        expectedPattern: /Invalid relationship settings:.*labelWords.*Repair:/s,
      },
      {
        name: "null toneWords",
        settings: { ...defaultRelationshipSettings, toneWords: null },
        expectedPattern: /Invalid relationship settings:.*toneWords.*Repair:/s,
      },
      {
        name: "null healthWords",
        settings: { ...defaultRelationshipSettings, healthWords: null },
        expectedPattern:
          /Invalid relationship settings:.*healthWords.*Repair:/s,
      },
      {
        name: "non-string writtenSources entry",
        settings: { ...defaultRelationshipSettings, writtenSources: [123] },
        expectedPattern:
          /Invalid relationship settings:.*writtenSources.*Repair:/s,
      },
      {
        name: "non-array emptyHeadings",
        settings: {
          ...defaultRelationshipSettings,
          emptyHeadings: "Current relationship context",
        },
        expectedPattern:
          /Invalid relationship settings:.*emptyHeadings.*Repair:/s,
      },
      {
        name: "padded sectionHeading",
        settings: {
          ...defaultRelationshipSettings,
          sectionHeading: " Relationship ",
        },
        expectedPattern:
          /Invalid relationship settings:.*sectionHeading.*Repair:/s,
      },
    ];

    for (const testCase of malformedCases) {
      expect(() => {
        Reflect.apply(wikiCoreFor, undefined, [
          "example-wiki",
          {
            repoRoot: root,
            environment: {},
            relationship: testCase.settings,
          },
        ]);
      }, testCase.name).toThrow(testCase.expectedPattern);
    }

    expect(() => {
      Reflect.apply(wikiCoreFor, undefined, [
        "example-wiki",
        {
          repoRoot: root,
          environment: {},
          relationship: {
            ...defaultRelationshipSettings,
            sectionHeading: " Relationship ",
          },
        },
      ]);
    }).toThrow(
      'Invalid relationship settings: sectionHeading must not carry surrounding whitespace. Repair: give non-blank heading names, word entries, written and reflection source names declared in ingestion.sources (with ingestion.ownWordsSource matching relationship.reflectionSource, and a countName for any written source whose name is not one to three lower-case words), chapterLength ("monthly" or "quarterly"), highestLevel ("normal", "high" or "strictest"), optional linkGuard function and linkGuardTimeoutMs integer, optional clock function, and an optional birthdays function.',
    );
  });
});
