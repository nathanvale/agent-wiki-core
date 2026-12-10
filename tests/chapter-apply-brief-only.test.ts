import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  buildDraftWithFrontMatter,
  notDueLocalTitleNote,
  notDueWrittenAt,
  readLatestBlockEntries,
  readObsidianSection,
  runChapterApplyInProcess,
  setupNotDueSeededWiki,
} from "./support/chapter-apply.ts";
import { writeDraftFile } from "./support/draft-audit.ts";

describe("spec O check 8: non-chapter block only", () => {
  test("on a not-due plan, a Standing facts draft updates Standing facts to today's local date and version 2 while keeping other blocks unchanged, and rerunning replies unchanged", async () => {
    const fixture = await setupNotDueSeededWiki();
    const sectionBefore = await readObsidianSection(fixture.wiki);
    const chapterBlockBefore = sectionBefore.blocks.find(
      (block) => block.key === fixture.chapterBlockKey,
    );
    expect(chapterBlockBefore).toBeDefined();
    const chapterEntriesBefore = readLatestBlockEntries(
      fixture.stateHome,
    ).filter((entry) => entry.blockKey === fixture.chapterBlockKey);
    expect(chapterEntriesBefore).toHaveLength(1);

    const updatedStandingFacts = [
      "### Standing facts",
      "",
      "| Fact | Value | Since | As of |",
      "| --- | --- | --- | --- |",
      "| Meeting spot | Saturday morning at the allotment gate | 2026-04-10 | 2026-04-12 |",
      "| Tea spot | Wednesday tea at the allotment shed | 2026-04-12 | 2026-04-12 |",
      "provenance: row 1: group=preferences; known-by=said; evidence=chat:1 | row 2: group=preferences; known-by=said; evidence=chat:2",
    ].join("\n");
    const standingOnlyDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        updatedStandingFacts,
        fixture.chapterBlock,
      ]),
    );

    const first = await runChapterApplyInProcess(
      fixture.notDueCli,
      fixture.wiki,
      standingOnlyDraftPath,
    );
    expect(first.exitCode, first.envelope.message).toBe(0);
    expect(first.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(first.envelope.result.effects).toEqual({
      completed: ["relationship-section.write"],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(first.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["Standing facts"],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });

    const sectionAfterFirst = await readObsidianSection(fixture.wiki);
    const standingBlockAfter = sectionAfterFirst.blocks.find(
      (block) => block.key === "Standing facts",
    );
    expect(standingBlockAfter?.appearance).toEqual({
      kind: "callout",
      callout: "info",
      titleNote: notDueLocalTitleNote,
      folded: false,
      hasClosingLine: false,
    });
    const chapterBlockAfter = sectionAfterFirst.blocks.find(
      (block) => block.key === fixture.chapterBlockKey,
    );
    expect(chapterBlockAfter?.sealedText).toBe(chapterBlockBefore?.sealedText);
    expect(chapterBlockAfter?.plain).toBe(chapterBlockBefore?.plain);

    const entriesAfterFirst = readLatestBlockEntries(fixture.stateHome);
    const standingLatest = entriesAfterFirst
      .filter((entry) => entry.blockKey === "Standing facts")
      .toSorted((left, right) => right.version - left.version)[0];
    expect(standingLatest).toMatchObject({
      blockKey: "Standing facts",
      version: 2,
      writtenAt: notDueWrittenAt,
      state: "in-note",
      plainText: null,
    });
    const chapterEntriesAfter = entriesAfterFirst.filter(
      (entry) => entry.blockKey === fixture.chapterBlockKey,
    );
    expect(chapterEntriesAfter).toEqual(chapterEntriesBefore);

    const noteBytesAfterFirst = readFileSync(fixture.notePath);

    const second = await runChapterApplyInProcess(
      fixture.notDueCli,
      fixture.wiki,
      standingOnlyDraftPath,
    );
    expect(second.exitCode, second.envelope.message).toBe(0);
    expect(second.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(second.envelope.result.effects).toEqual({
      completed: ["relationship-section.write"],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(second.envelope.result.data).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
    expect(readFileSync(fixture.notePath)).toEqual(noteBytesAfterFirst);
    expect(readLatestBlockEntries(fixture.stateHome)).toEqual(
      entriesAfterFirst,
    );
  });
});
