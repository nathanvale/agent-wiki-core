import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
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
  checkRecordedBlocksWithWiki,
  draftChapterPlain,
  singleClaimApprovedChapterPlain,
} from "./support/relationship-recorded.ts";
import {
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";

function assertNoteBytesClean(rawBytes: Buffer, label: string): void {
  const text = rawBytes.toString("utf8");
  expect(text, `${label}: must not carry Obsidian %% comments`).not.toContain(
    "%%",
  );
  expect(
    /^[ \t]*provenance:/im.test(text),
    `${label}: must not carry a provenance: line`,
  ).toBe(false);
  expect(
    /\bclaim evidence\b/i.test(text),
    `${label}: must not carry claim evidence`,
  ).toBe(false);
  expect(
    /\b(?:chat|mail|voice-memo|signal-app):[a-z0-9_-]+/i.test(text),
    `${label}: must not carry a source locator evidence entry`,
  ).toBe(false);
  expect(
    /\bchapter \d{4}-\d{2}\b/.test(text),
    `${label}: must not carry a chapter reference evidence entry`,
  ).toBe(false);
}

describe("spec C check 6: read-model rule and clean fixture note byte scan", () => {
  test("passes a recorded brief whose lines carry well-formed entries and link approved or draft chapters in the note", async () => {
    const outcome = await checkRecordedBlocksWithWiki([
      {
        key: "The story so far",
        plain: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-10](#^c-2026-10))",
          "- **Watch:** Keep replies short when schedules shift. ([2026-07](#^c-2026-07))",
          "- **Note:** Check in before the winter seed swap.",
        ].join("\n"),
        appearance: "generated",
        fields:
          "claim evidence 1: chapter 2026-10 | 2: chapter 2026-07 | 3: chat:t62-0924; read 2026-11-21",
      },
      {
        key: "2026-10 Q4 Oct to Dec",
        plain: draftChapterPlain,
        appearance: "draft",
        fields: chapterFields({
          window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
          counted: "42 texts, 10 emails",
          claimEvidence: "1: chat:t62-0924",
          recalledIdeas:
            "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          approved: null,
        }),
      },
      {
        key: "2026-07 Q3 Jul to Sep",
        plain: singleClaimApprovedChapterPlain,
        appearance: "approved",
        fields: chapterFields({
          counted: "12 texts",
          claimEvidence: "1: chat:t62-0924",
        }),
      },
    ]);

    expect(outcome.findings).toEqual([]);
    assertNoteBytesClean(
      readFileSync(outcome.notePath),
      "recorded note written by fixture-block put",
    );
  });

  test("reports read-model findings for absent, empty or unknown map entries, and for links or chapter references to chapters not in the note, with at most one finding per line", async () => {
    const baseChapter = {
      key: "2026-07 Q3 Jul to Sep",
      plain: singleClaimApprovedChapterPlain,
      appearance: "approved" as const,
      fields: chapterFields({
        counted: "12 texts",
        claimEvidence: "1: chat:t62-0924",
      }),
    };

    const cases: readonly {
      readonly name: string;
      readonly brief: string;
      readonly fields: string;
      readonly expectedKinds: readonly string[];
    }[] = [
      {
        name: "brief line absent from claim evidence map",
        brief: briefPlain,
        fields: "claim evidence none",
        expectedKinds: ["read-model-evidence-missing"],
      },
      {
        name: "second brief line absent from partial map",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-07](#^c-2026-07))",
          "- **Watch:** Keep replies short when schedules shift. ([2026-07](#^c-2026-07))",
        ].join("\n"),
        fields: "claim evidence 1: chapter 2026-07",
        expectedKinds: ["read-model-evidence-missing"],
      },
      {
        name: "brief line with empty map entry",
        brief: briefPlain,
        fields: "claim evidence 1:",
        expectedKinds: ["read-model-evidence-missing"],
      },
      {
        name: "brief line with unknown entry spelling (log)",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning.",
        ].join("\n"),
        fields: "claim evidence 1: log 2026-W30-01",
        expectedKinds: ["read-model-unknown-entry"],
      },
      {
        name: "brief line with unknown entry spelling alongside a valid chapter reference",
        brief: briefPlain,
        fields: "claim evidence 1: chapter 2026-07, log 2026-W30-01",
        expectedKinds: ["read-model-unknown-entry"],
      },
      {
        name: "brief link naming a chapter the note does not hold",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-04](#^c-2026-04))",
        ].join("\n"),
        fields: "claim evidence 1: chapter 2026-07",
        expectedKinds: ["read-model-unknown-chapter"],
      },
      {
        name: "brief chapter reference naming a chapter the note does not hold",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning.",
        ].join("\n"),
        fields: "claim evidence 1: chapter 2026-04",
        expectedKinds: ["read-model-unknown-chapter"],
      },
      {
        name: "brief link whose label differs from its chapter key target",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-04](#^c-2026-07))",
        ].join("\n"),
        fields: "claim evidence 1: chapter 2026-07",
        expectedKinds: ["read-model-unknown-chapter"],
      },
      {
        name: "inline code span resembling a chapter link is ignored by Markdown parser",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Ignore literal `[2026-01](#^c-2026-01)` syntax. ([2026-07](#^c-2026-07))",
        ].join("\n"),
        fields: "claim evidence 1: chapter 2026-07",
        expectedKinds: [],
      },
      {
        name: "absent map entry AND missing chapter link gives only one finding for the line",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-04](#^c-2026-04))",
        ].join("\n"),
        fields: "claim evidence none",
        expectedKinds: ["read-model-evidence-missing"],
      },
      {
        name: "empty map entry AND missing chapter link gives only one finding for the line",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-04](#^c-2026-04))",
        ].join("\n"),
        fields: "claim evidence 1:",
        expectedKinds: ["read-model-evidence-missing"],
      },
      {
        name: "missing chapter reference AND missing chapter link gives only one finding for the line",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-01](#^c-2026-01))",
        ].join("\n"),
        fields: "claim evidence 1: chapter 2026-04",
        expectedKinds: ["read-model-unknown-chapter"],
      },
      {
        name: "unknown spelling AND missing chapter link gives only one finding for the line",
        brief: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-01](#^c-2026-01))",
        ].join("\n"),
        fields: "claim evidence 1: log 2026-W30-01",
        expectedKinds: ["read-model-unknown-entry"],
      },
    ];

    for (const testCase of cases) {
      const findings = await checkRecordedBlocks([
        {
          key: "The story so far",
          plain: testCase.brief,
          appearance: "generated",
          fields: testCase.fields,
        },
        baseChapter,
      ]);
      expect(
        findings.map((finding) => finding.kind),
        testCase.name,
      ).toEqual([...testCase.expectedKinds]);
    }
  });

  test("a brief referencing a chapter that has left the note into leftNote reports a read-model finding", async () => {
    const findings = await checkRecordedBlocks([
      {
        key: "2026-04 Q2 Apr to Jun",
        plain: [
          "### 2026-04 Q2 Apr to Jun · A quiet spring",
          "",
          "1 Apr to 30 Jun 2026 · no messages · no gaps · approved by Ada",
        ].join("\n"),
        appearance: "approved",
        fields: chapterFields({
          window: "2026-04-01 to 2026-06-30 Europe/Lisbon",
          counted: "none",
          claimEvidence: "none",
          approved: "2026-07-02 by Ada",
        }),
      },
      {
        key: "The story so far",
        plain: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-04](#^c-2026-04))",
        ].join("\n"),
        appearance: "generated",
        fields: "claim evidence 1: chapter 2026-04",
        omit: ["2026-04 Q2 Apr to Jun"],
      },
    ]);
    expect(findings.map((finding) => finding.kind)).toEqual([
      "read-model-unknown-chapter",
    ]);
  });

  test("generated matrix guarantees at most one read-model finding per brief line across all fault combinations", async () => {
    const mapVariants: readonly {
      readonly label: string;
      readonly fields: string;
      readonly expected: string | null;
    }[] = [
      {
        label: "absent",
        fields: "claim evidence none",
        expected: "read-model-evidence-missing",
      },
      {
        label: "empty",
        fields: "claim evidence 1:",
        expected: "read-model-evidence-missing",
      },
      {
        label: "unknown-log",
        fields: "claim evidence 1: log 2026-W30-01",
        expected: "read-model-unknown-entry",
      },
      {
        label: "missing-chapter-ref",
        fields: "claim evidence 1: chapter 2026-01",
        expected: "read-model-unknown-chapter",
      },
      {
        label: "valid-chapter-ref",
        fields: "claim evidence 1: chapter 2026-07",
        expected: null,
      },
      {
        label: "valid-locator",
        fields: "claim evidence 1: chat:t62-0924",
        expected: null,
      },
    ];
    const linkVariants: readonly {
      readonly label: string;
      readonly suffix: string;
      readonly linkBroken: boolean;
    }[] = [
      { label: "no-link", suffix: "", linkBroken: false },
      {
        label: "valid-approved-link",
        suffix: " ([2026-07](#^c-2026-07))",
        linkBroken: false,
      },
      {
        label: "missing-chapter-link",
        suffix: " ([2026-01](#^c-2026-01))",
        linkBroken: true,
      },
    ];

    for (const mapVariant of mapVariants) {
      for (const linkVariant of linkVariants) {
        const expectedKind =
          mapVariant.expected ??
          (linkVariant.linkBroken ? "read-model-unknown-chapter" : null);
        const findings = await checkRecordedBlocks([
          {
            key: "The story so far",
            plain: [
              "### The story so far",
              "",
              `- **Next:** Walk at the park on Saturday morning.${linkVariant.suffix}`,
            ].join("\n"),
            appearance: "generated",
            fields: mapVariant.fields,
          },
          {
            key: "2026-07 Q3 Jul to Sep",
            plain: singleClaimApprovedChapterPlain,
            appearance: "approved",
            fields: chapterFields({
              counted: "12 texts",
              claimEvidence: "1: chat:t62-0924",
            }),
          },
        ]);
        expect(
          findings.map((finding) => finding.kind),
          `${mapVariant.label} | ${linkVariant.label}`,
        ).toEqual(expectedKind === null ? [] : [expectedKind]);
      }
    }
  });

  test("real process fixture-block put and family check enforce the read-model rule and leave fixture notes byte-clean", () => {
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

    const putBrief = runConsumerCli(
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
        "The story so far",
        "--plain",
        briefPlain,
        "--appearance",
        "generated",
        "--written-on",
        "2026-10-03T08:00:00Z",
        "--fields",
        "claim evidence 1: log 2026-W30-01",
      ],
      undefined,
      env,
    );
    expect(putBrief.exitCode, putBrief.envelope.message).toBe(0);

    const putChapter = runConsumerCli(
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
        approvedChapterPlain,
        "--appearance",
        "approved",
        "--written-on",
        "2026-10-03T08:00:00Z",
        "--fields",
        chapterFields({
          claimEvidence:
            "1: chat:t62-0924 | 2: mail:m-0412 | 3: chapter 2026-04, chapter 2026-07",
        }),
      ],
      undefined,
      env,
    );
    expect(putChapter.exitCode, putChapter.envelope.message).toBe(0);

    const check = readFamilyCheckRun(
      runConsumerCli(["family", "check", "--wiki", wiki], undefined, env),
    );
    expect(check.exitCode, check.message).toBe(0);
    expect(
      check.findings
        .filter((finding) => finding.check === "relationship")
        .map((finding) => finding.kind),
    ).toEqual(["read-model-unknown-entry"]);

    assertNoteBytesClean(
      readFileSync(join(wiki, "wiki/people/ada-mercer.md")),
      "real-process recorded note",
    );
  });

  test("byte scan of every shipped relationship fixture note finds no evidence entry, no %% and no provenance line", () => {
    const fixturesRoot = join(process.cwd(), "tests/fixtures");
    const fixturePaths: string[] = [];
    const collectMarkdownFiles = (folder: string): void => {
      for (const entry of readdirSync(folder, { withFileTypes: true })) {
        const fullPath = join(folder, entry.name);
        if (entry.isDirectory()) {
          collectMarkdownFiles(fullPath);
        } else if (entry.isFile() && entry.name.endsWith(".md")) {
          fixturePaths.push(fullPath);
        }
      }
    };
    collectMarkdownFiles(fixturesRoot);
    expect(fixturePaths.length).toBeGreaterThan(0);
    for (const filePath of fixturePaths) {
      assertNoteBytesClean(readFileSync(filePath), filePath);
    }
  });
});
