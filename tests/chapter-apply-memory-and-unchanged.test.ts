import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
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
});
