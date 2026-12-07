import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  deleteMarkedBlock,
  draftAuditClock,
  draftAuditClosingDay,
  overwriteNoteFile,
  pushAprilChatBatch,
  runChapterApplyInProcess,
  runChapterApplyRepairInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { writeRecordedBlocks } from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

function normalizeEntriesForParity(stateHome: string) {
  const store = readItemStore(storeSelectionIn(stateHome));
  expect(store.kind).toBe("ok");
  if (store.kind !== "ok") return [];
  return store.value.blockEntries.map((entry) => ({
    recordId: entry.recordId,
    section: entry.section,
    blockKey: entry.blockKey,
    version: entry.version,
    fields: entry.fields,
    route: entry.route,
    state: entry.state,
    plainText: entry.plainText,
  }));
}

async function familyCheckFindings(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
) {
  const outcome = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(outcome.kind).toBe("envelope");
  if (outcome.kind !== "envelope") return [];
  return readFamilyCheckFindings(outcome.envelope.result.data);
}

describe("spec O check 10: repair parity on in-memory surface and multi-chapter window ordering", () => {
  test("gives the same repair reply, zero findings and block entries on the in-memory surface as on Obsidian", async () => {
    const obsidianFixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const obsidianApply = await runChapterApplyInProcess(
      obsidianFixture.cli,
      obsidianFixture.wiki,
      obsidianFixture.draftPath,
    );
    expect(obsidianApply.exitCode, obsidianApply.envelope.message).toBe(0);

    const memoryStateHome = newStateHome();
    const memoryWiki = createChapterApplyWiki();
    const surface = memoryNoteSurface({
      wikiRoot: memoryWiki,
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada",
          family: "person",
          location: { label: "wiki/people/ada-mercer.md", href: null },
          title: "Ada Mercer",
          headerFields: {
            family: "person",
            summary: "Ada is a friend from the allotment garden.",
            created: "2026-01-10",
            tags: ["wiki", "people"],
            record_id: "person_ada",
            contact_sources: ["apple:ada-mercer"],
            status: "active",
            relationship_types: ["friend"],
            chapter_closes: "2026-05-01",
          },
          sections: {
            Relationship: [],
            "My notes": [],
          },
        },
      ],
    });
    const memoryCli = createChapterApplyCli({
      stateHome: memoryStateHome,
      clock: draftAuditClock,
      noteSurface: () => surface,
    });
    await pushAprilChatBatch(memoryCli, memoryWiki);
    const stems = await readPlanStems(memoryCli, memoryWiki);
    const chapterKey = stems.chapterKey;
    const chapterBlockKey = `${chapterKey} ${chapterKey === "2025-11" ? "November" : "April"}`;
    const chapterPlain = [
      `### ${chapterBlockKey} · Seedlings planted`,
      "",
      `${stems.summaryStem} · approved by Ada`,
      "",
      "- Observed: We traded tomato seedlings on Saturday morning.",
    ].join("\n");
    const memoryDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(obsidianFixture.draftSummary, [
        [
          "### The story so far",
          "",
          "- **Next cue:** Saturday morning at the allotment gate.",
          "provenance: claim evidence 1: chat:1",
        ].join("\n"),
        buildChapterBlock({
          heading: `${chapterBlockKey} · Seedlings planted`,
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We traded tomato seedlings on Saturday morning.",
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );
    const memoryApply = await runChapterApplyInProcess(
      memoryCli,
      memoryWiki,
      memoryDraftPath,
    );
    expect(memoryApply.exitCode, memoryApply.envelope.message).toBe(0);

    const addedLine = "- Observed: Added line on both surfaces.";
    const obsidianClean = readFileSync(obsidianFixture.notePath, "utf8");
    overwriteNoteFile(
      obsidianFixture.notePath,
      obsidianClean.replace(
        "> - Observed: We traded tomato seedlings on Saturday morning.",
        `> - Observed: We traded tomato seedlings on Saturday morning.\n> ${addedLine}`,
      ),
    );
    surface.editBlock("person_ada", "Relationship", chapterBlockKey, {
      plain: `${chapterPlain}\n${addedLine}`,
    });

    const obsidianRepair = await runChapterApplyRepairInProcess(
      obsidianFixture.cli,
      obsidianFixture.wiki,
    );
    const memoryRepair = await runChapterApplyRepairInProcess(
      memoryCli,
      memoryWiki,
    );
    expect(obsidianRepair.exitCode, obsidianRepair.envelope.message).toBe(0);
    expect(memoryRepair.exitCode, memoryRepair.envelope.message).toBe(0);
    expect(memoryRepair.envelope.result.data).toEqual(
      obsidianRepair.envelope.result.data,
    );
    expect(await familyCheckFindings(memoryCli, memoryWiki)).toEqual([]);
    expect(normalizeEntriesForParity(memoryStateHome)).toEqual(
      normalizeEntriesForParity(obsidianFixture.stateHome),
    );

    surface.deleteBlock("person_ada", "Relationship", chapterBlockKey);
    const memoryDeleteRepair = await runChapterApplyRepairInProcess(
      memoryCli,
      memoryWiki,
    );
    expect(
      memoryDeleteRepair.exitCode,
      memoryDeleteRepair.envelope.message,
    ).toBe(0);
    expect(memoryDeleteRepair.envelope.result.data).toEqual({
      status: "repaired",
      record: "person_ada",
      chapterKeys: [chapterKey],
      repairedChapters: [
        {
          chapterKey,
          blockKey: chapterBlockKey,
          noteOnlyLines: [],
        },
      ],
      location: "wiki/people/ada-mercer.md",
    });
    expect(await familyCheckFindings(memoryCli, memoryWiki)).toEqual([]);
    expect(normalizeEntriesForParity(memoryStateHome)).toEqual(
      normalizeEntriesForParity(obsidianFixture.stateHome),
    );
  });

  test("generated matrix: restores every single-chapter and multi-chapter tampering across same-key span windows in newest-first order", async () => {
    const chapters = [
      {
        blockKey: "2026-06 June",
        chapterKey: "2026-06",
        heading: "2026-06 June · Summer berries",
        summaryLine:
          "1 Jun to 30 Jun 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-06-01 to 2026-06-30 Europe/Lisbon",
        approved: "2026-07-02 by Ada",
      },
      {
        blockKey: "2026-04 Apr to May",
        chapterKey: "2026-04",
        heading: "2026-04 Apr to May · Late April and May",
        summaryLine:
          "21 Apr to 31 May 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-04-21 to 2026-05-31 Europe/Lisbon",
        approved: "2026-06-02 by Ada",
      },
      {
        blockKey: "2026-03 March",
        chapterKey: "2026-03",
        heading: "2026-03 March · Early spring pruning",
        summaryLine:
          "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
      },
      {
        blockKey: "2026-01 January",
        chapterKey: "2026-01",
        heading: "2026-01 January · Winter seed list",
        summaryLine:
          "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
        window: "2026-01-01 to 2026-01-31 Europe/Lisbon",
        approved: "2026-02-02 by Ada",
      },
    ] as const;

    const base = await writeRecordedBlocks(
      chapters.map((chapter) =>
        recordedChapter({
          key: chapter.blockKey,
          heading: chapter.heading,
          summaryLine: chapter.summaryLine,
          window: chapter.window,
          approved: chapter.approved,
          appearance: "approved",
        }),
      ),
    );
    const notePath = join(base.wiki, "wiki/people/ada-mercer.md");
    const cleanBytes = readFileSync(notePath);
    const cleanText = cleanBytes.toString("utf8");
    const storeBefore = readItemStore(storeSelectionIn(base.stateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;
    const cli = createChapterApplyCli({
      stateHome: base.stateHome,
      clock: "2026-07-05T12:00:00Z",
    });

    type TamperCase = {
      readonly name: string;
      readonly mutate: (text: string) => string;
      readonly expectedChapters: readonly {
        readonly chapterKey: string;
        readonly blockKey: string;
        readonly noteOnlyLines: readonly string[];
      }[];
    };

    const cases: TamperCase[] = [
      ...chapters.flatMap((chapter): TamperCase[] => [
        {
          name: `delete ${chapter.blockKey}`,
          mutate: (text) => deleteMarkedBlock(text, chapter.blockKey),
          expectedChapters: [
            {
              chapterKey: chapter.chapterKey,
              blockKey: chapter.blockKey,
              noteOnlyLines: [],
            },
          ],
        },
        {
          name: `add line to ${chapter.blockKey}`,
          mutate: (text) =>
            text.replace(
              `> ${chapter.summaryLine}`,
              `> ${chapter.summaryLine}\n> - Observed: Added line for ${chapter.blockKey}.`,
            ),
          expectedChapters: [
            {
              chapterKey: chapter.chapterKey,
              blockKey: chapter.blockKey,
              noteOnlyLines: [
                `- Observed: Added line for ${chapter.blockKey}.`,
              ],
            },
          ],
        },
      ]),
      {
        name: "delete 2026-04 Apr to May and edit 2026-01 January together",
        mutate: (text) =>
          deleteMarkedBlock(text, "2026-04 Apr to May").replace(
            "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Ada",
            "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Adb",
          ),
        expectedChapters: [
          {
            chapterKey: "2026-04",
            blockKey: "2026-04 Apr to May",
            noteOnlyLines: [],
          },
          {
            chapterKey: "2026-01",
            blockKey: "2026-01 January",
            noteOnlyLines: [
              "1 Jan to 31 Jan 2026 · 12 texts · no gaps · approved by Adb",
            ],
          },
        ],
      },
    ];

    for (const tamperCase of cases) {
      const mutated = tamperCase.mutate(cleanText);
      expect(mutated, tamperCase.name).not.toBe(cleanText);
      overwriteNoteFile(notePath, mutated);

      const repaired = await runChapterApplyRepairInProcess(cli, base.wiki);
      expect(
        repaired.exitCode,
        `${tamperCase.name}: ${repaired.envelope.message}`,
      ).toBe(0);
      expect(repaired.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      expect(repaired.envelope.result.data).toEqual({
        status: "repaired",
        record: "person_ada",
        chapterKeys: tamperCase.expectedChapters.map((c) => c.chapterKey),
        repairedChapters: tamperCase.expectedChapters,
        location: "wiki/people/ada-mercer.md",
      });
      expect(readFileSync(notePath), tamperCase.name).toEqual(cleanBytes);
      expect(
        await familyCheckFindings(cli, base.wiki),
        tamperCase.name,
      ).toEqual([]);
      const storeAfter = readItemStore(storeSelectionIn(base.stateHome));
      expect(storeAfter.kind).toBe("ok");
      if (storeAfter.kind !== "ok") return;
      expect(storeAfter.value.blockEntries, tamperCase.name).toEqual(
        storeBefore.value.blockEntries,
      );

      const rerun = await runChapterApplyRepairInProcess(cli, base.wiki);
      expect(rerun.exitCode, tamperCase.name).toBe(0);
      expect(rerun.envelope.result.data).toEqual({
        status: "unchanged",
        record: "person_ada",
        headingsWritten: [],
        chapterKey: null,
        location: "wiki/people/ada-mercer.md",
      });
    }
  });

  test("places a restored span chapter before a hand-kept chapter sharing the same chapter key", async () => {
    const handKeptPlain = [
      "### 2026-04 April · Hand-kept April note",
      "",
      "3 Apr to 20 Apr 2026 · approved by Ada",
      "",
      "- Observed: We pruned the apple tree together.",
    ].join("\n");
    const memoryStateHome = newStateHome();
    const memoryWiki = createChapterApplyWiki();
    const surface = memoryNoteSurface({
      wikiRoot: memoryWiki,
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada",
          family: "person",
          location: { label: "wiki/people/ada-mercer.md", href: null },
          title: "Ada Mercer",
          headerFields: {
            family: "person",
            summary: "Ada is a friend from the allotment garden.",
            created: "2026-01-10",
            tags: ["wiki", "people"],
            record_id: "person_ada",
            contact_sources: ["apple:ada-mercer"],
            status: "active",
            relationship_types: ["friend"],
            chapter_closes: "2026-05-01",
          },
          sections: {
            Relationship: [{ key: "2026-04 April", plain: handKeptPlain }],
            "My notes": [],
          },
        },
      ],
    });
    const memoryCli = createChapterApplyCli({
      stateHome: memoryStateHome,
      clock: "2026-06-15T12:00:00Z",
      noteSurface: () => surface,
    });
    await pushAprilChatBatch(memoryCli, memoryWiki);
    const stems = await readPlanStems(memoryCli, memoryWiki);
    const spanDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 Apr to May · Late April and May",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We planted tomatoes in late April."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved 2026-06-15 by Ada`,
        }),
        handKeptPlain,
      ]),
    );
    const applied = await runChapterApplyInProcess(
      memoryCli,
      memoryWiki,
      spanDraftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);

    surface.deleteBlock("person_ada", "Relationship", "2026-04 Apr to May");
    const repaired = await runChapterApplyRepairInProcess(
      memoryCli,
      memoryWiki,
    );
    expect(repaired.exitCode, repaired.envelope.message).toBe(0);
    expect(repaired.envelope.result.data).toEqual({
      status: "repaired",
      record: "person_ada",
      chapterKeys: ["2026-04"],
      repairedChapters: [
        {
          chapterKey: "2026-04",
          blockKey: "2026-04 Apr to May",
          noteOnlyLines: [],
        },
      ],
      location: "wiki/people/ada-mercer.md",
    });

    const readAfter = await surface.read("person_ada", "Relationship");
    expect(readAfter.kind).toBe("read");
    if (readAfter.kind !== "read") return;
    expect(readAfter.note.blocks.map((block) => block.key)).toEqual([
      "2026-04 Apr to May",
      "2026-04 April",
    ]);
  });
});
