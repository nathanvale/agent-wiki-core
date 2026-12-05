import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { parseHeader } from "../src/shared/markdown-sections.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
  overwriteNoteFile,
  pushAprilChatBatch,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

describe("spec O check 5: in-memory surface parity", () => {
  test("the same clean draft gives the same reply, zero findings and matching block entries on the in-memory surface", async () => {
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
    const memoryStems = await readPlanStems(memoryCli, memoryWiki);
    const memoryDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(obsidianFixture.draftSummary, [
        [
          "### The story so far",
          "",
          "- **Next cue:** Saturday morning at the allotment gate.",
          "provenance: claim evidence 1: chat:1",
        ].join("\n"),
        buildChapterBlock({
          heading: `${memoryStems.chapterKey} ${memoryStems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
          summaryLine: `${memoryStems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We traded tomato seedlings on Saturday morning.",
          ],
          provenanceLine: `${memoryStems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );

    const memoryApply = await runChapterApplyInProcess(
      memoryCli,
      memoryWiki,
      memoryDraftPath,
    );
    expect(memoryApply.exitCode, memoryApply.envelope.message).toBe(0);
    expect(memoryApply.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(memoryApply.envelope.result.data).toEqual(
      obsidianApply.envelope.result.data,
    );

    const memoryFamilyCheck = await memoryCli.inProcess([
      "family",
      "check",
      "--wiki",
      memoryWiki,
    ]);
    expect(memoryFamilyCheck.kind).toBe("envelope");
    if (memoryFamilyCheck.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(memoryFamilyCheck.envelope.result.data),
    ).toEqual([]);

    const obsidianStore = readItemStore(
      storeSelectionIn(obsidianFixture.stateHome),
    );
    const memoryStore = readItemStore(storeSelectionIn(memoryStateHome));
    expect(obsidianStore.kind).toBe("ok");
    expect(memoryStore.kind).toBe("ok");
    if (obsidianStore.kind !== "ok" || memoryStore.kind !== "ok") return;
    const summarizeEntries = (
      entries: readonly {
        readonly blockKey: string;
        readonly fields: string;
        readonly route: string;
        readonly version: number;
        readonly plainText: string | null;
      }[],
    ) =>
      entries
        .map((entry) => ({
          blockKey: entry.blockKey,
          fields: entry.fields,
          route: entry.route,
          version: entry.version,
          plainText: entry.plainText,
        }))
        .toSorted((left, right) =>
          left.blockKey < right.blockKey
            ? -1
            : left.blockKey > right.blockKey
              ? 1
              : 0,
        );
    expect(summarizeEntries(memoryStore.value.blockEntries)).toEqual(
      summarizeEntries(obsidianStore.value.blockEntries),
    );
  });
});

describe("spec O check 7: second run with the same draft replies unchanged", () => {
  test("a second run with the same draft replies unchanged on SUCCESS_COMPLETED with its effect completed, and changes no byte and no record", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const first = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(first.exitCode, first.envelope.message).toBe(0);
    expect(first.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");

    const noteBytesAfterFirst = readFileSync(fixture.notePath);
    const storeAfterFirst = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfterFirst.kind).toBe("ok");
    if (storeAfterFirst.kind !== "ok") return;

    const second = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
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
    const storeAfterSecond = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(storeAfterSecond.kind).toBe("ok");
    if (storeAfterSecond.kind !== "ok") return;
    expect(storeAfterSecond.value.blockEntries).toEqual(
      storeAfterFirst.value.blockEntries,
    );
  });

  test("does not reply unchanged when matching note blocks have no stored block entries in the item store", async () => {
    const first = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const written = await runChapterApplyInProcess(
      first.cli,
      first.wiki,
      first.draftPath,
    );
    expect(written.exitCode, written.envelope.message).toBe(0);

    const freshStateHome = newStateHome();
    const freshCli = createChapterApplyCli({ stateHome: freshStateHome });
    await pushAprilChatBatch(freshCli, first.wiki);

    const storeBefore = readItemStore(storeSelectionIn(freshStateHome));
    expect(storeBefore.kind).toBe("ok");
    if (storeBefore.kind !== "ok") return;
    expect(storeBefore.value.blockEntries).toEqual([]);

    const chapterHeading = `${first.stems.chapterKey} ${first.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`;
    const draftWithoutProvenancePath = writeDraftFile(
      buildDraftWithFrontMatter(first.draftSummary, [
        [
          "### The story so far",
          "",
          "- **Next cue:** Saturday morning at the allotment gate.",
        ].join("\n"),
        [
          `### ${chapterHeading}`,
          "",
          `${first.stems.summaryStem} · approved by Ada`,
          "",
          "- Observed: We traded tomato seedlings on Saturday morning.",
        ].join("\n"),
      ]),
    );

    const noteBytesBefore = readFileSync(first.notePath);
    const applied = await runChapterApplyInProcess(
      freshCli,
      first.wiki,
      draftWithoutProvenancePath,
    );
    expect(applied.exitCode).toBe(3);
    expect(applied.envelope.result.causeCode).toBe("DOMAIN_WIKI_WRITE_REFUSED");
    expect(applied.envelope.result.transactionState).toBe("unchanged");
    expect(readFileSync(first.notePath)).toEqual(noteBytesBefore);
    const storeAfter = readItemStore(storeSelectionIn(freshStateHome));
    expect(storeAfter.kind).toBe("ok");
    if (storeAfter.kind !== "ok") return;
    expect(storeAfter.value.blockEntries).toEqual([]);
  });

  test("does not reply unchanged when a declared header field such as last_chapter is missing, and restores it", async () => {
    const fixture = await setupCleanFirstChapterWiki({
      includeStorySoFar: true,
    });
    const first = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(first.exitCode, first.envelope.message).toBe(0);

    const noteAfterFirst = readFileSync(fixture.notePath, "utf8");
    const withoutLastChapter = noteAfterFirst.replace(
      /^last_chapter: .*\n/m,
      "",
    );
    expect(withoutLastChapter).not.toBe(noteAfterFirst);
    overwriteNoteFile(fixture.notePath, withoutLastChapter);

    const beforeNextDueCli = createChapterApplyCli({
      stateHome: fixture.stateHome,
      clock: "2025-12-15T12:00:00Z",
    });
    const restored = await runChapterApplyInProcess(
      beforeNextDueCli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(restored.exitCode, restored.envelope.message).toBe(0);
    expect(restored.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(restored.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });

    const restoredHeader = parseHeader(readFileSync(fixture.notePath, "utf8"));
    expect(restoredHeader.properties["last_chapter"]).toBe(
      fixture.stems.chapterKey,
    );
    expect(restoredHeader.properties["updated"]).toBe(fixture.closingDay);
    expect(restoredHeader.properties["summary"]).toBe(fixture.draftSummary);

    const familyCheck = await beforeNextDueCli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    expect(readFamilyCheckFindings(familyCheck.envelope.result.data)).toEqual(
      [],
    );

    const third = await runChapterApplyInProcess(
      beforeNextDueCli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(third.exitCode, third.envelope.message).toBe(0);
    expect(third.envelope.result.data).toEqual({
      status: "unchanged",
      record: "person_ada",
      headingsWritten: [],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });
  });
});
