import { describe, expect, test } from "bun:test";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runConsumerCli,
} from "./support/family-wiki.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
  runInProcessFamilyCheck,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const cleanHandKeptRelationshipSection = [
  "### The story so far",
  "",
  "- **Next:** Walk at the park on Saturday morning. ([2026-10](#^c-2026-10))",
  "- **Watch:** Keep replies short when schedules shift. ([2026-07](#^c-2026-07))",
  "",
  "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
  "",
  "1 Oct to 20 Nov 2026 so far · 42 texts, 10 emails · no gaps · not yet approved",
  "Suggested moment: Planning the winter seed swap",
  "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
  "",
  "- Observed: We checked in twice about the winter roster.",
  "- Inferred: Short voice calls cleared up a curt text exchange.",
  "",
  "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
  "",
  "1 Jul to 30 Sep 2026 · 612 texts, 140 emails, 26 voice notes · no gaps · approved by Toxic Tom",
  "",
  "- Observed: We met twice for coffee after the August mix-up.",
  "- Owner's word: I felt calmer after naming the schedule clash.",
  "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
  "",
  "### 2026-04 Q2 Apr to Jun · Finding a steady rhythm",
  "",
  "1 Apr to 30 Jun 2026 · approved by Ada",
  "",
  "- Observed: Weekly Sunday walks stayed regular through June.",
].join("\n");

const faultyHandKeptCases: readonly {
  readonly name: string;
  readonly relationship: string;
  readonly currentContext?: string;
  readonly expectedKind: string;
}[] = [
  {
    name: "label word in a claim",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: The exchange felt toxic after Friday.",
    ].join("\n"),
    expectedKind: "label-word",
  },
  {
    name: "label word in a brief line",
    relationship: [
      "### The story so far",
      "",
      "- **Watch:** Avoid calling them flaky when plans change.",
    ].join("\n"),
    expectedKind: "label-word",
  },
  {
    name: "blockquote line",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "> We should stop meeting on Sundays.",
    ].join("\n"),
    expectedKind: "quote-blockquote",
  },
  {
    name: "four-word double-quoted run",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      '- Observed: She wrote "please never text me" on Monday.',
    ].join("\n"),
    expectedKind: "quote-run",
  },
  {
    name: "chapters in ascending key order",
    relationship: [
      "### 2026-04 Q2 Apr to Jun · Spring plans",
      "",
      "1 Apr to 30 Jun 2026 · approved by Ada",
      "",
      "- Observed: We met in April.",
      "",
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met in July.",
    ].join("\n"),
    expectedKind: "shape-chapter-order",
  },
  {
    name: "draft below an approved chapter",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met in July.",
      "",
      "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
      "",
      "1 Oct to 20 Nov 2026 so far · not yet approved",
      "",
      "- Observed: We met in October.",
    ].join("\n"),
    expectedKind: "shape-block-order",
  },
  {
    name: "title with no moment title",
    relationship: [
      "### 2026-07 Q3 Jul to Sep",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met in July.",
    ].join("\n"),
    expectedKind: "shape-chapter-title",
  },
  {
    name: "title with lower-case moment title",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · a summer of small repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met in July.",
    ].join("\n"),
    expectedKind: "shape-chapter-title",
  },
  {
    name: "Suggested moment line in an approved chapter",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "Suggested moment: Should not be here",
      "",
      "- Observed: We met in July.",
    ].join("\n"),
    expectedKind: "shape-draft-line",
  },
  {
    name: "prose line in a chapter",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "This is plain prose instead of a claim bullet.",
    ].join("\n"),
    expectedKind: "shape-prose-line",
  },
  {
    name: "wrapped claim",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: First line of a claim",
      "  continued on the next line.",
    ].join("\n"),
    expectedKind: "shape-wrapped-claim",
  },
  {
    name: "fenced block inside section",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "```text",
      "raw notes",
      "```",
    ].join("\n"),
    expectedKind: "shape-fenced-block",
  },
  {
    name: "claim with no memo mark",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- We met twice for coffee.",
    ].join("\n"),
    expectedKind: "shape-memo-mark",
  },
  {
    name: "brief line with no bold cue",
    relationship: [
      "### The story so far",
      "",
      "- Next: Walk on Saturday morning.",
    ].join("\n"),
    expectedKind: "shape-brief-cue",
  },
  {
    name: "claim carrying an inline footnote",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met twice^[chat:m-1].",
    ].join("\n"),
    expectedKind: "shape-claim-evidence",
  },
  {
    name: "claim carrying a numbered footnote",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met twice[^1].",
    ].join("\n"),
    expectedKind: "shape-claim-evidence",
  },
  {
    name: "claim carrying a trailing bracketed list",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met twice [chat:m-1, mail:e-2]",
    ].join("\n"),
    expectedKind: "shape-claim-evidence",
  },
  {
    name: "six brief lines",
    relationship: [
      "### The story so far",
      "",
      "- **Next:** Line one.",
      "- **Watch:** Line two.",
      "- **Ritual:** Line three.",
      "- **Repair:** Line four.",
      "- **Topic:** Line five.",
      "- **Open loop:** Line six.",
    ].join("\n"),
    expectedKind: "shape-brief-cap",
  },
  {
    name: "missing summary line",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "- Observed: We met twice.",
    ].join("\n"),
    expectedKind: "shape-summary-line",
  },
  {
    name: "malformed summary line",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "Summer 2026 · approved by Ada",
      "",
      "- Observed: We met twice.",
    ].join("\n"),
    expectedKind: "shape-summary-line",
  },
  {
    name: "summary line wrapped in emphasis marks",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "*1 Jul to 30 Sep 2026 · approved by Ada*",
      "",
      "- Observed: We met twice.",
    ].join("\n"),
    expectedKind: "shape-summary-line",
  },
  {
    name: "block with no blank line between summary line and claims",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "- Observed: We met twice.",
    ].join("\n"),
    expectedKind: "shape-blank-line",
  },
  {
    name: "provenance line in a note",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met twice.",
      "",
      "provenance: window 2026-07-01 to 2026-09-30 UTC",
    ].join("\n"),
    expectedKind: "shape-provenance-line",
  },
  {
    name: "unknown third-level heading",
    relationship: [
      "### Side thoughts",
      "",
      "- Observed: Should not be here.",
    ].join("\n"),
    expectedKind: "shape-unknown-heading",
  },
  {
    name: "content under Current relationship context when note carries Relationship",
    currentContext: "2026-10-12: Prefers morning walks.",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: We met twice.",
    ].join("\n"),
    expectedKind: "shape-heading-not-empty",
  },
  {
    name: "hand-kept pattern line missing owner confirmation",
    relationship: [
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Pattern: We pause before replying when tired.",
    ].join("\n"),
    expectedKind: "pattern-unconfirmed",
  },
];

describe("spec C check 2: hand-kept relationship section rules with ingestion absent", () => {
  test("passes a clean hand-kept section with label word in attribution, tone word, and content under My notes on both Obsidian and memory surfaces", async () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: cleanHandKeptRelationshipSection,
          myNotes: [
            '- 3 Oct 2026: She felt toxic and said "never bring that up again".',
            "- 10 Oct 2026: Bring extra compost bags next Sunday.",
          ].join("\n"),
        }),
      },
    });

    const obsidianFindings = await runInProcessFamilyCheck(
      wiki,
      defaultRelationshipSettings,
    );
    expect(obsidianFindings).toEqual([]);

    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "person_ada",
          family: "person",
          title: "Ada Mercer",
          headerFields: {
            family: "person",
            title: "Ada Mercer",
            summary: "Ada coordinates community garden plots.",
            created: "2026-10-01",
            tags: ["example-wiki"],
            record_id: "person_ada",
          },
          sections: {
            Context: "Neighbour who runs the shared tool shed.",
            Relationship: cleanHandKeptRelationshipSection,
            Evidence: "- Garden notes from October 2026.",
            "My notes":
              '- 3 Oct 2026: She felt toxic and said "never bring that up again".',
          },
        },
      ],
    });
    const memoryCli = fixtureWiki({
      environment: {},
      ingestion: false,
      relationship: defaultRelationshipSettings,
      noteSurface: () => surface,
    });
    const memoryRun = await memoryCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(memoryRun.kind).toBe("envelope");
    if (memoryRun.kind !== "envelope") return;
    expect(memoryRun.exitCode).toBe(0);
    const memoryRelationshipFindings = readFamilyCheckFindings(
      memoryRun.envelope.result.data,
    ).filter((finding) => finding.check === "relationship");
    expect(memoryRelationshipFindings).toEqual([]);
  });

  test("reads hand-kept blocks and empty-heading context through the note surface with ingestion off and on", async () => {
    const cleanFileWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
        }),
      },
    });
    const faultySurfaceSection = [
      "### Side thoughts",
      "",
      "- Observed: Should not be here.",
      "",
      "### 2026-07 Q3 Jul to Sep · Summer repairs",
      "",
      "1 Jul to 30 Sep 2026 · approved by Ada",
      "",
      "- Observed: The exchange felt toxic after Friday.",
      "> We should stop meeting on Sundays.",
    ].join("\n");

    const surfaceFor = (
      relationship: string,
      currentContext?: string,
    ): ReturnType<typeof memoryNoteSurface> =>
      memoryNoteSurface({
        records: [
          {
            recordId: "person_ada",
            family: "person",
            title: "Ada Mercer",
            location: { label: "wiki/people/ada-mercer.md", href: null },
            headerFields: {
              family: "person",
              title: "Ada Mercer",
              summary: "Ada coordinates community garden plots.",
              created: "2026-10-01",
              tags: ["example-wiki"],
              record_id: "person_ada",
            },
            sections: {
              Context: "Neighbour who runs the shared tool shed.",
              ...(currentContext === undefined
                ? {}
                : { "Current relationship context": currentContext }),
              Relationship: relationship,
              Evidence: "- Garden notes from October 2026.",
            },
          },
        ],
      });

    for (const ingestion of [false, true] as const) {
      const faultyCli = fixtureWiki({
        environment: {},
        ingestion,
        relationship: defaultRelationshipSettings,
        noteSurface: () =>
          surfaceFor(
            faultySurfaceSection,
            "2026-10-12: Prefers morning walks.",
          ),
      });
      const faultyRun = await faultyCli.inProcess([
        "family",
        "check",
        "--wiki",
        cleanFileWiki,
      ]);
      expect(faultyRun.kind).toBe("envelope");
      if (faultyRun.kind !== "envelope") return;
      expect(faultyRun.exitCode).toBe(0);
      const faultyKinds = readFamilyCheckFindings(
        faultyRun.envelope.result.data,
      )
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind);
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "shape-unknown-heading",
      );
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "quote-blockquote",
      );
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "label-word",
      );
      expect(faultyKinds, `ingestion=${String(ingestion)} faulty`).toContain(
        "shape-heading-not-empty",
      );

      const cleanCli = fixtureWiki({
        environment: {},
        ingestion,
        relationship: defaultRelationshipSettings,
        noteSurface: () => surfaceFor(cleanHandKeptRelationshipSection),
      });
      const cleanRun = await cleanCli.inProcess([
        "family",
        "check",
        "--wiki",
        cleanFileWiki,
      ]);
      expect(cleanRun.kind).toBe("envelope");
      if (cleanRun.kind !== "envelope") return;
      expect(cleanRun.exitCode).toBe(0);
      const cleanKinds = readFamilyCheckFindings(cleanRun.envelope.result.data)
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind);
      expect(cleanKinds, `ingestion=${String(ingestion)} clean`).toEqual([]);
    }
  });

  test("reports label, quote, and every hand-kept shape finding under relationship while evidence, read-model, tone and summary stay silent", async () => {
    for (const testCase of faultyHandKeptCases) {
      const wiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            ...(testCase.currentContext === undefined
              ? {}
              : { currentContext: testCase.currentContext }),
            relationship: testCase.relationship,
          }),
        },
      });
      const findings = await runInProcessFamilyCheck(
        wiki,
        defaultRelationshipSettings,
      );
      const relationshipFindings = findings.filter(
        (finding) => finding.check === "relationship",
      );
      expect(
        relationshipFindings.map((finding) => finding.kind),
        `case: ${testCase.name}`,
      ).toContain(testCase.expectedKind);
      if (testCase.expectedKind === "quote-blockquote") {
        expect(
          relationshipFindings.map((finding) => finding.kind),
          "quote takes precedence over shape-prose-line for a blockquote",
        ).not.toContain("shape-prose-line");
      }
    }
  });

  test("real process family check reports relationship findings alongside wiki-rule marker findings", () => {
    const wiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          extraContext: "Carries WIKI_RULE_MARKER in context.",
          relationship: [
            "### 2026-07 Q3 Jul to Sep · Summer repairs",
            "",
            "1 Jul to 30 Sep 2026 · approved by Ada",
            "",
            "- Observed: The mood felt toxic after Friday.",
          ].join("\n"),
        }),
      },
    });

    const run = readFamilyCheckRun(
      runConsumerCli(["family", "check", "--wiki", wiki], undefined, {
        FIXTURE_WIKI_RELATIONSHIP: "on",
      }),
    );

    expect(run.exitCode).toBe(0);
    expect(run.causeCode).toBe("SUCCESS_UNCHANGED");
    expect(
      run.findings.map((finding) => `${finding.check}|${finding.kind}`),
    ).toEqual(["wiki-rule|fixture-note-rule", "relationship|label-word"]);
  });
});
