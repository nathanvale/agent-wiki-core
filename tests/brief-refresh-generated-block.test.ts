import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readSection } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  briefRefreshRecords,
  markedBlockText,
  runBriefRefreshInProcess,
} from "./support/brief-refresh.ts";
import {
  createChapterApplyCli,
  deleteMarkedBlock,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import { recordedChapter } from "./support/chapter-plan.ts";
import { newStateHome, storeSelectionIn } from "./support/ingestion-wiki.ts";
import {
  type RecordedBlockSpec,
  blockPutArgv,
  recordedRelationshipWiki,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const refreshClock = "2026-07-20T12:00:00Z";

const approvedChapters = [
  {
    key: "2026-06 June",
    heading: "2026-06 June · Summer berries",
    summaryLine: "1 Jun to 30 Jun 2026 · 12 texts · no gaps · approved by Ada",
    window: "2026-06-01 to 2026-06-30 Europe/Lisbon",
    approved: "2026-07-02 by Ada",
  },
  {
    key: "2026-05 May",
    heading: "2026-05 May · Late spring planting",
    summaryLine: "1 May to 31 May 2026 · 12 texts · no gaps · approved by Ada",
    window: "2026-05-01 to 2026-05-31 Europe/Lisbon",
    approved: "2026-06-02 by Ada",
  },
  {
    key: "2026-04 April",
    heading: "2026-04 April · Seedlings planted",
    summaryLine: "1 Apr to 30 Apr 2026 · 12 texts · no gaps · approved by Ada",
    window: "2026-04-01 to 2026-04-30 Europe/Lisbon",
    approved: "2026-05-02 by Ada",
  },
] as const;

const rebuildBlocks: readonly RecordedBlockSpec[] = [
  {
    key: "Standing facts",
    plain: [
      "### Standing facts",
      "",
      "| Fact | Value | Since | As of |",
      "| --- | --- | --- | --- |",
      "| Meeting spot | Saturday morning at the allotment gate | 2026-04-10 | 2026-04-12 |",
    ].join("\n"),
    appearance: "command",
    fields: "row 1: group=preferences; known-by=said; evidence=chat:1",
  },
  recordedChapter({
    key: "2026-07 July",
    heading: "2026-07 July · draft, closes 1 Aug",
    summaryLine:
      "1 Jul to 20 Jul 2026 so far · 12 texts · no gaps · not yet approved",
    window: "2026-07-01 to 2026-07-20 Europe/Lisbon",
    approved: null,
    appearance: "draft",
  }),
  ...approvedChapters.map((chapter) =>
    recordedChapter({ ...chapter, appearance: "approved" }),
  ),
];

const generatedKeys = ["The story so far", "Coming up"] as const;

function approvedEntryTexts(stateHome: string): readonly string[] {
  const store = readItemStore(storeSelectionIn(stateHome));
  if (store.kind !== "ok") throw new Error("Expected a readable store.");
  return approvedChapters.map(
    (chapter) =>
      store.value.blockEntries.find((entry) => entry.blockKey === chapter.key)
        ?.plainText ?? "",
  );
}

async function relationshipBlocks(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
) {
  const read = await readSection(
    cli.sectionAccessFor(wiki),
    "person_ada",
    "Relationship",
  );
  if (read.kind !== "read") throw new Error("Expected a readable note.");
  return read.section.note.blocks.map((block) => ({
    key: block.key,
    plain: block.plain,
    appearance: block.appearance,
  }));
}

async function approvedNotePlains(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
): Promise<readonly (string | null)[]> {
  const blocks = await relationshipBlocks(cli, wiki);
  return approvedChapters.map(
    (chapter) =>
      blocks.find((block) => block.key === chapter.key)?.plain ?? null,
  );
}

async function familyFindings(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
) {
  const checked = await cli.inProcess(["family", "check", "--wiki", wiki]);
  if (checked.kind !== "envelope") throw new Error("Expected an envelope.");
  return readFamilyCheckFindings(checked.envelope.result.data);
}

function expectBothWritten(data: unknown): void {
  expect(briefRefreshRecords(data)["records"]).toEqual([
    {
      status: "written",
      record: "person_ada",
      headingsWritten: [...generatedKeys],
    },
  ]);
}

describe("brief refresh rebuild guarantee", () => {
  test("on Obsidian, deleting both generated blocks and refreshing restores every byte and every approved chapter", async () => {
    const { wiki, stateHome } = await writeRecordedBlocks(rebuildBlocks);
    const notePath = join(wiki, "wiki/people/ada-mercer.md");
    const seeded = readFileSync(notePath, "utf8");
    const tidied = seeded.replace(
      "-->\n\n\n\n## Evidence",
      "-->\n\n## Evidence",
    );
    expect(tidied).not.toBe(seeded);
    overwriteNoteFile(notePath, tidied);
    const entryTexts = approvedEntryTexts(stateHome);
    const cli = createChapterApplyCli({ stateHome, clock: refreshClock });
    const refresh = () =>
      runBriefRefreshInProcess(cli, wiki, ["--record", "person_ada"]);
    const first = await refresh();
    expect(first.exitCode, first.envelope.message).toBe(0);
    expectBothWritten(first.envelope.result.data);
    const before = readFileSync(notePath, "utf8");

    const deleted = generatedKeys.reduce(deleteMarkedBlock, before);
    expect(deleted).not.toContain("rebuilt nightly");
    overwriteNoteFile(notePath, deleted);
    const rebuilt = await refresh();
    expect(rebuilt.exitCode, rebuilt.envelope.message).toBe(0);
    expectBothWritten(rebuilt.envelope.result.data);
    const after = readFileSync(notePath, "utf8");
    expect(after).toBe(before);
    expect(
      approvedChapters.map((chapter) => markedBlockText(after, chapter.key)),
    ).toEqual(
      approvedChapters.map((chapter) => markedBlockText(tidied, chapter.key)),
    );
    expect(approvedEntryTexts(stateHome)).toEqual(entryTexts);
    expect(await approvedNotePlains(cli, wiki)).toEqual(entryTexts);
    expect(await familyFindings(cli, wiki)).toEqual([]);
    const noteCheck = await cli.inProcess(["note", "check", "--wiki", wiki]);
    expect(noteCheck.kind === "envelope" ? noteCheck.exitCode : null).toBe(0);
  });

  test("on the in-memory surface, deleting both generated blocks and refreshing restores every block and every approved chapter", async () => {
    const wiki = recordedRelationshipWiki({ relationship: "" });
    const stateHome = newStateHome();
    const surface = memoryNoteSurface({
      wikiRoot: wiki,
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada",
          family: "person",
          location: { label: "wiki/people/ada-mercer.md", href: null },
          title: "Ada Mercer",
          headerFields: {
            family: "person",
            title: "Ada Mercer",
            summary: "Ada coordinates community garden plots.",
            created: "2026-10-01",
            tags: ["example-wiki"],
            record_id: "person_ada",
          },
          sections: { Context: [], Relationship: [] },
        },
      ],
    });
    const cli = createChapterApplyCli({
      stateHome,
      clock: refreshClock,
      noteSurface: () => surface,
    });
    for (const block of rebuildBlocks) {
      const put = await cli.inProcess(blockPutArgv(wiki, block));
      expect(put.kind === "envelope" ? put.exitCode : null).toBe(0);
    }
    const blocksNow = () => relationshipBlocks(cli, wiki);
    const entryTexts = approvedEntryTexts(stateHome);
    expect(await approvedNotePlains(cli, wiki)).toEqual(entryTexts);
    const refresh = () =>
      runBriefRefreshInProcess(cli, wiki, ["--record", "person_ada"]);
    const first = await refresh();
    expect(first.exitCode, first.envelope.message).toBe(0);
    expectBothWritten(first.envelope.result.data);
    const before = await blocksNow();
    expect(before.map((block) => block.key).slice(0, 2)).toEqual([
      ...generatedKeys,
    ]);

    for (const key of generatedKeys) {
      surface.deleteBlock("person_ada", "Relationship", key);
    }
    expect((await blocksNow()).length).toBe(before.length - 2);
    const rebuilt = await refresh();
    expect(rebuilt.exitCode, rebuilt.envelope.message).toBe(0);
    expectBothWritten(rebuilt.envelope.result.data);
    expect(await blocksNow()).toEqual(before);
    expect(approvedEntryTexts(stateHome)).toEqual(entryTexts);
    expect(await approvedNotePlains(cli, wiki)).toEqual(entryTexts);
    expect(await familyFindings(cli, wiki)).toEqual([]);
  });
});
