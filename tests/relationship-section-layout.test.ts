import { describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  familyWikiFixture,
  readFamilyCheckRun,
  runConsumerCli,
} from "./support/family-wiki.ts";
import { firstStoreId, newStateHome } from "./support/ingestion-wiki.ts";
import { runNoteCheck } from "./support/note-check.ts";
import {
  chapterFields,
  type RecordedBlockSpec,
} from "./support/relationship-recorded.ts";
import {
  defaultRelationshipSettings,
  relationshipPersonNote,
  relationshipPersonTable,
} from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const fullLayoutTimeout = testTimeoutForCommands(8);

const fullLayoutMyNotes = [
  "- 14 Oct 2026: Borrowed the long-handled shears for the back hedge.",
  "- 28 Oct 2026: Remember to bring extra seed envelopes next Saturday.",
  "- 12 Nov 2026: Check whether the south tap needs insulating before frost.",
].join("\n");

const fullLayoutBlocks: readonly RecordedBlockSpec[] = [
  {
    key: "The story so far",
    plain: [
      "### The story so far",
      "",
      "- **Next:** Walk at the park on Saturday morning. ([2026-10](#^c-2026-10))",
      "- **Watch:** Keep replies short when schedules shift. ([2026-07](#^c-2026-07))",
    ].join("\n"),
    appearance: "generated",
    fields: "claim evidence 1: chapter 2026-10 | 2: chapter 2026-07",
  },
  {
    key: "2026-10 Q4 Oct to Dec",
    plain: [
      "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
      "",
      "1 Oct to 20 Nov 2026 so far · 42 texts, 10 emails · no gaps · not yet approved",
      "Suggested moment: Planning the winter seed swap",
      "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
      "",
      "- Observed: We checked in twice about the winter roster.",
      "- Inferred: Short voice calls cleared up a schedule mix-up.",
    ].join("\n"),
    appearance: "draft",
    fields: chapterFields({
      window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
      counted: "42 texts, 10 emails",
      writtenEpisodes: "6",
      otherEpisodes: "1",
      reflections: "1",
      readThrough: "953",
      claimEvidence: "1: chat:t62-1201 | 2: voice-memo:vm-14, chapter 2026-07",
      recalledIdeas:
        "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
      approved: null,
    }),
  },
  {
    key: "2026-07 Q3 Jul to Sep",
    plain: [
      "### 2026-07 Q3 Jul to Sep · A summer of small repairs",
      "",
      "1 Jul to 30 Sep 2026 · 612 texts, 140 emails, 26 voice notes · no gaps · approved by Ada",
      "",
      "- Observed: We met twice for coffee after the August mix-up.",
      "- Inferred: Short voice calls cleared up the late-August clash.",
      "- Owner's word: I felt calmer after naming the schedule clash.",
      "- Pattern: We repair quickly after a direct call; Owner confirmed 2026-10-03",
    ].join("\n"),
    appearance: "approved",
    fields: chapterFields({
      window: "2026-07-01 to 2026-09-30 Europe/Lisbon",
      counted: "612 texts, 140 emails, 26 voice notes",
      claimEvidence:
        "1: chat:t62-0924, chat:t62-1115 | 2: chapter 2026-04, mail:m-0412 | 3: reflection:r-0007 | 4: chapter 2026-04, chapter 2026-07",
    }),
  },
  {
    key: "2026-04 Q2 Apr to Jun",
    plain: [
      "### 2026-04 Q2 Apr to Jun · Quiet spring",
      "",
      "1 Apr to 30 Jun 2026 · 18 texts · no gaps · approved by Ada",
      "",
      "- Observed: We shared seedlings and traded weekend garden notes.",
    ].join("\n"),
    appearance: "approved",
    fields: chapterFields({
      window: "2026-04-01 to 2026-06-30 Europe/Lisbon",
      counted: "18 texts",
      writtenEpisodes: "5",
      otherEpisodes: "0",
      reflections: "1",
      readThrough: "410",
      claimEvidence: "1: chat:t62-0401",
      approved: "2026-07-02 by Ada",
    }),
  },
];

function createMemorySurfaceForFullLayout() {
  return memoryNoteSurface({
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
          Relationship: "",
          Evidence: "- Garden notes from October 2026.",
          "My notes": fullLayoutMyNotes,
        },
      },
    ],
  });
}

async function putBlocksInProcess(
  cli: ReturnType<typeof fixtureWiki>,
  wiki: string,
  blocks: readonly RecordedBlockSpec[],
) {
  for (const block of blocks) {
    const argv = [
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada",
      "--section",
      "Relationship",
      "--key",
      block.key,
      "--plain",
      block.plain,
      "--appearance",
      block.appearance,
      "--written-on",
      "2026-10-03T08:00:00Z",
    ];
    if (block.fields !== undefined) {
      argv.push("--fields", block.fields);
    }
    const put = await cli.inProcess(argv);
    expect(put.kind).toBe("envelope");
    if (put.kind !== "envelope") {
      throw new Error("Expected envelope from fixture-block put.");
    }
    expect(put.exitCode, put.envelope.message).toBe(0);
  }
}

describe("spec C check 1: full book layout passes note check and both surfaces", () => {
  test(
    "note check reports zero findings on the full fixture note and family check matches on Obsidian and in-memory surfaces",
    async () => {
      const obsidianWiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            myNotes: fullLayoutMyNotes,
          }),
        },
      });
      writeFileSync(
        join(obsidianWiki, "item-store-id.json"),
        JSON.stringify({ version: 1, storeId: firstStoreId }),
      );
      const obsidianStateHome = newStateHome();
      const env = {
        XDG_STATE_HOME: obsidianStateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
      };

      for (const block of fullLayoutBlocks) {
        const argv = [
          "fixture-block",
          "put",
          "--wiki",
          obsidianWiki,
          "--record",
          "person_ada",
          "--section",
          "Relationship",
          "--key",
          block.key,
          "--plain",
          block.plain,
          "--appearance",
          block.appearance,
          "--written-on",
          "2026-10-03T08:00:00Z",
        ];
        if (block.fields !== undefined) {
          argv.push("--fields", block.fields);
        }
        const put = runConsumerCli(argv, undefined, env);
        expect(put.exitCode, put.envelope.message).toBe(0);
      }

      const noteCheck = runNoteCheck(["--wiki", obsidianWiki]);
      expect(noteCheck.exitCode).toBe(0);
      expect(noteCheck.envelope.result.data).toMatchObject({
        findingCount: 0,
        findings: [],
      });

      const obsidianProcessCheck = readFamilyCheckRun(
        runConsumerCli(
          ["family", "check", "--wiki", obsidianWiki],
          undefined,
          env,
        ),
      );
      expect(obsidianProcessCheck.exitCode).toBe(0);
      expect(obsidianProcessCheck.findings).toEqual([]);

      const memoryWiki = familyWikiFixture({
        table: relationshipPersonTable,
        notes: {
          "wiki/people/ada-mercer.md": relationshipPersonNote({
            recordId: "person_ada",
            myNotes: fullLayoutMyNotes,
          }),
        },
      });
      writeFileSync(
        join(memoryWiki, "item-store-id.json"),
        JSON.stringify({ version: 1, storeId: firstStoreId }),
      );
      const memoryStateHome = newStateHome();
      const memorySurface = createMemorySurfaceForFullLayout();
      const memoryCli = fixtureWiki({
        environment: { XDG_STATE_HOME: memoryStateHome },
        ingestion: true,
        relationship: defaultRelationshipSettings,
        noteSurface: () => memorySurface,
      });

      await putBlocksInProcess(memoryCli, memoryWiki, fullLayoutBlocks);

      const memoryCheck = await memoryCli.inProcess([
        "family",
        "check",
        "--wiki",
        memoryWiki,
      ]);
      expect(memoryCheck.kind).toBe("envelope");
      if (memoryCheck.kind !== "envelope") return;
      expect(memoryCheck.exitCode).toBe(0);
      const memoryRelationshipFindings = readFamilyCheckFindings(
        memoryCheck.envelope.result.data,
      ).filter((finding) => finding.check === "relationship");
      const obsidianRelationshipFindings = obsidianProcessCheck.findings.filter(
        (finding) => finding.check === "relationship",
      );

      expect(memoryRelationshipFindings).toEqual(obsidianRelationshipFindings);
      expect(memoryRelationshipFindings).toEqual([]);
    },
    fullLayoutTimeout,
  );

  test("family check reports the exact same relationship findings on Obsidian and in-memory surfaces when faults are present", async () => {
    const faultyBlocks: readonly RecordedBlockSpec[] = [
      {
        key: "The story so far",
        plain: [
          "### The story so far",
          "",
          "- **Next:** Walk at the park on Saturday morning. ([2026-01](#^c-2026-01))",
        ].join("\n"),
        appearance: "generated",
        fields: "claim evidence 1: chapter 2026-01",
      },
      {
        key: "2026-10 Q4 Oct to Dec",
        plain: [
          "### 2026-10 Q4 Oct to Dec · draft, closes 1 Jan",
          "",
          "1 Oct to 20 Nov 2026 so far · 12 texts · no gaps · not yet approved",
          "Suggested moment: Planning the winter seed swap",
          "Recalled ideas from Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          "",
          "- Observed: The exchange felt toxic after Friday.",
          "- Inferred: The Friday reply read as curt.",
        ].join("\n"),
        appearance: "draft",
        fields: chapterFields({
          window: "2026-10-01 to 2026-11-20 Europe/Lisbon",
          counted: "12 texts",
          claimEvidence: "1: chat:t62-1201 | 2: chat:t62-1202",
          recalledIdeas:
            "Hold Me Tight: Name the cycle / Stay reachable / Repair early",
          approved: null,
        }),
      },
      ...fullLayoutBlocks.slice(2),
    ];

    const obsidianWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: "",
          myNotes: fullLayoutMyNotes,
        }),
      },
    });
    writeFileSync(
      join(obsidianWiki, "item-store-id.json"),
      JSON.stringify({ version: 1, storeId: firstStoreId }),
    );
    const obsidianCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: defaultRelationshipSettings,
    });
    await putBlocksInProcess(obsidianCli, obsidianWiki, faultyBlocks);
    const obsidianRun = await obsidianCli.inProcess([
      "family",
      "check",
      "--wiki",
      obsidianWiki,
    ]);
    expect(obsidianRun.kind).toBe("envelope");
    if (obsidianRun.kind !== "envelope") return;
    expect(obsidianRun.exitCode).toBe(0);
    const obsidianFindings = readFamilyCheckFindings(
      obsidianRun.envelope.result.data,
    ).filter((finding) => finding.check === "relationship");

    const memoryWiki = familyWikiFixture({
      table: relationshipPersonTable,
      notes: {
        "wiki/people/ada-mercer.md": relationshipPersonNote({
          recordId: "person_ada",
          relationship: "",
          myNotes: fullLayoutMyNotes,
        }),
      },
    });
    writeFileSync(
      join(memoryWiki, "item-store-id.json"),
      JSON.stringify({ version: 1, storeId: firstStoreId }),
    );
    const memorySurface = createMemorySurfaceForFullLayout();
    const memoryCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: defaultRelationshipSettings,
      noteSurface: () => memorySurface,
    });
    await putBlocksInProcess(memoryCli, memoryWiki, faultyBlocks);
    const memoryRun = await memoryCli.inProcess([
      "family",
      "check",
      "--wiki",
      memoryWiki,
    ]);
    expect(memoryRun.kind).toBe("envelope");
    if (memoryRun.kind !== "envelope") return;
    expect(memoryRun.exitCode).toBe(0);
    const memoryFindings = readFamilyCheckFindings(
      memoryRun.envelope.result.data,
    ).filter((finding) => finding.check === "relationship");

    expect(obsidianFindings.map((finding) => finding.kind)).toEqual([
      "read-model-unknown-chapter",
      "label-word",
      "tone-unmarked",
    ]);
    expect(memoryFindings).toEqual(obsidianFindings);
  });
});
