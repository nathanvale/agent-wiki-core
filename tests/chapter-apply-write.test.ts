import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { parseHeader } from "../src/shared/markdown-sections.ts";
import {
  buildDraftWithFrontMatter,
  chapterApplyPersonNote,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
  enableFriendLens,
  pushAprilChatBatch,
  runChapterApplyInProcess,
  setupCleanFirstChapterWiki,
} from "./support/chapter-apply.ts";
import { pushBatchInProcess, recordedChapter } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  defaultDraftThroughLine,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { runConsumerCli } from "./support/family-wiki.ts";
import { newStateHome, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import {
  approvedChapterPlainWith,
  chapterFields,
  writeRecordedBlocks,
} from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";
import { testTimeoutForCommands } from "./support/wiki.ts";

const realProcessTimeout = testTimeoutForCommands(5);

describe("spec O check 2: clean first chapter, draft replacement, header fields, byte scan, checks and append", () => {
  test("writes a clean first chapter on the Obsidian adapter with callouts, header fields, block entries, zero findings, and clean byte scan", async () => {
    const recalledIdeas =
      "Friend lens: notice reciprocity / keep commitments visible / name small repairs";
    const fixture = await setupCleanFirstChapterWiki({
      includeStandingFacts: true,
      recalledIdeas,
      enableFriendLens: true,
    });

    const outcome = await runChapterApplyInProcess(
      fixture.cli,
      fixture.wiki,
      fixture.draftPath,
    );
    expect(outcome.exitCode, outcome.envelope.message).toBe(0);
    expect(outcome.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(outcome.envelope.result.effects).toEqual({
      completed: ["relationship-section.write"],
      remaining: [],
      uncertain: [],
      inventoryComplete: true,
    });
    expect(outcome.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: [
        "The story so far",
        "Coming up",
        "Standing facts",
        `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
      ],
      chapterKey: fixture.stems.chapterKey,
      location: "wiki/people/ada-mercer.md",
    });

    const noteText = readFileSync(fixture.notePath, "utf8");
    expect(noteText).toContain(
      `> [!success]- ${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`,
    );
    expect(noteText).toContain(`^c-${fixture.stems.chapterKey}`);
    expect(noteText).toContain(
      "> [!info] Standing facts · written 15 May 2026",
    );
    expect(noteText).toContain(
      "> [!info] The story so far · rebuilt nightly, last 15 May 1:00 pm",
    );
    expect(noteText).toContain(
      "> [!info] Coming up · rebuilt nightly, last 15 May 1:00 pm",
    );
    expect(noteText).not.toContain("Suggested moment:");
    expect(noteText).not.toContain("Recalled ideas:");
    expect(noteText).not.toContain("%%");
    expect(noteText).not.toContain("provenance:");
    expect(noteText).not.toContain("v1:sha256:");
    expect(noteText).not.toContain("v2:sha256:");
    expect(noteText).not.toContain("chat:1");

    const { properties } = parseHeader(noteText);
    expect(Object.keys(properties)).toEqual([
      "family",
      "summary",
      "created",
      "tags",
      "record_id",
      "contact_sources",
      "updated",
      "status",
      "relationship_types",
      "archetypes",
      "last_chapter",
      "chapter_closes",
    ]);
    expect(properties["summary"]).toBe(fixture.draftSummary);
    expect(properties["last_chapter"]).toBe(fixture.stems.chapterKey);
    expect(properties["updated"]).toBe(fixture.closingDay);
    expect(properties["chapter_closes"]).toBe("2026-05-01");

    const store = readItemStore(storeSelectionIn(fixture.stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;
    const chapterBlockKey = `${fixture.stems.chapterKey} ${fixture.stems.chapterKey === "2025-11" ? "November" : "April"}`;
    const entriesByKey = new Map(
      store.value.blockEntries.map((entry) => [entry.blockKey, entry]),
    );
    expect([...entriesByKey.keys()].toSorted()).toEqual(
      [
        chapterBlockKey,
        "Coming up",
        "Standing facts",
        "The story so far",
      ].toSorted(),
    );
    const chapterEntry = entriesByKey.get(chapterBlockKey);
    expect(chapterEntry?.fields).toContain(`recalled ideas ${recalledIdeas}`);
    expect(chapterEntry?.plainText).toContain("Seedlings planted");
    expect(chapterEntry?.route).toBe("chapter apply");
    const standingEntry = entriesByKey.get("Standing facts");
    expect(standingEntry?.fields).toBe(
      "row 1: group=preferences; known-by=said; evidence=chat:1",
    );
    expect(standingEntry?.plainText).toBeNull();
    expect(standingEntry?.route).toBe("chapter apply");

    const familyCheck = await fixture.cli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    expect(familyCheck.exitCode, familyCheck.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(familyCheck.envelope.result.data)).toEqual(
      [],
    );

    const noteCheck = await fixture.cli.inProcess([
      "note",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(noteCheck.kind).toBe("envelope");
    if (noteCheck.kind !== "envelope") return;
    expect(noteCheck.exitCode, noteCheck.envelope.message).toBe(0);
    const noteCheckData = readObject(
      noteCheck.envelope.result.data,
      "note check data",
      (r) => r,
    );
    expect(noteCheckData["findings"]).toEqual([]);
  });

  test("replaces a same-key draft chapter under the same block key and block ID, and a clean append leaves an earlier approved chapter's bytes and block entry unchanged", async () => {
    const marchHeading = "2026-03 March · Spring beds cleared";
    const marchSummary =
      "1 Mar to 31 Mar 2026 · 12 texts · no gaps · approved by Ada";
    const marchPlain = approvedChapterPlainWith(marchHeading, marchSummary);
    const aprilDraftPlain = [
      "### 2026-04 April · draft, closes 1 May",
      "",
      "1 Apr to 20 Apr 2026 so far · 12 texts · no gaps · not yet approved",
      "Suggested moment: Seedlings planted",
      "Recalled ideas: Friend lens: notice reciprocity / keep commitments visible / name small repairs",
      "",
      "- Observed: A draft note that leaves the note at closing.",
    ].join("\n");

    const base = await writeRecordedBlocks([
      {
        key: "2026-04 April",
        plain: aprilDraftPlain,
        appearance: "draft",
        fields: chapterFields({
          window: "2026-04-01 to 2026-04-20 Europe/Lisbon",
          counted: "12 texts",
          writtenEpisodes: "2",
          otherEpisodes: "0",
          reflections: "0",
          approved: null,
        }),
      },
      recordedChapter({
        key: "2026-03 March",
        heading: marchHeading,
        summaryLine: marchSummary,
        window: "2026-03-01 to 2026-03-31 Europe/Lisbon",
        approved: "2026-04-02 by Ada",
        appearance: "approved",
      }),
    ]);

    const cli = createChapterApplyCli({ stateHome: base.stateHome });
    enableFriendLens(base.wiki);
    await pushAprilChatBatch(cli, base.wiki);
    const stems = await readPlanStems(cli, base.wiki);
    expect(stems.chapterKey).toBe("2026-04");

    const notePath = `${base.wiki}/wiki/people/ada-mercer.md`;
    const beforeNoteText = readFileSync(notePath, "utf8");
    const beforeStore = readItemStore(storeSelectionIn(base.stateHome));
    expect(beforeStore.kind).toBe("ok");
    if (beforeStore.kind !== "ok") return;
    const marchEntryBefore = beforeStore.value.blockEntries.find(
      (entry) => entry.blockKey === "2026-03 March",
    );
    expect(marchEntryBefore).toBeDefined();

    const recalledIdeas =
      "Friend lens: notice reciprocity / keep commitments visible / name small repairs";
    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: "2026-04 April · Seedlings planted",
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: [
            "- Observed: We traded tomato seedlings on Saturday morning.",
          ],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; recalled ideas ${recalledIdeas}; approved ${draftAuditClosingDay} by Ada`,
        }),
        marchPlain,
      ]),
    );

    const realRun = runConsumerCli(
      [
        "chapter",
        "apply",
        "--wiki",
        base.wiki,
        "--record",
        "person_ada",
        "--draft",
        draftPath,
      ],
      realProcessTimeout,
      {
        XDG_STATE_HOME: base.stateHome,
        FIXTURE_WIKI_INGESTION: "on",
        FIXTURE_WIKI_RELATIONSHIP: "on",
        FIXTURE_WIKI_CLOCK: draftAuditClock,
        FIXTURE_WIKI_CHAPTER_LENGTH: "monthly",
      },
    );
    expect(realRun.exitCode, realRun.envelope.message).toBe(0);
    expect(realRun.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(realRun.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: [
        "The story so far",
        "Coming up",
        "2026-04 April · Seedlings planted",
      ],
      chapterKey: "2026-04",
      location: "wiki/people/ada-mercer.md",
    });

    const afterNoteText = readFileSync(notePath, "utf8");
    expect(afterNoteText).toContain(
      "> [!success]- 2026-04 April · Seedlings planted",
    );
    expect(afterNoteText).toContain("^c-2026-04");
    expect(afterNoteText).not.toContain("Suggested moment:");
    expect(afterNoteText).not.toContain("Recalled ideas:");
    expect(afterNoteText).not.toContain("draft, closes");

    const marchMarkerStart =
      "<!-- BEGIN:agent-wiki-core-block 2026-03 March -->";
    const marchMarkerEnd = "<!-- END:agent-wiki-core-block 2026-03 March -->";
    const beforeMarchSlice = beforeNoteText.slice(
      beforeNoteText.indexOf(marchMarkerStart),
      beforeNoteText.indexOf(marchMarkerEnd) + marchMarkerEnd.length,
    );
    const afterMarchSlice = afterNoteText.slice(
      afterNoteText.indexOf(marchMarkerStart),
      afterNoteText.indexOf(marchMarkerEnd) + marchMarkerEnd.length,
    );
    expect(afterMarchSlice).toBe(beforeMarchSlice);

    const afterStore = readItemStore(storeSelectionIn(base.stateHome));
    expect(afterStore.kind).toBe("ok");
    if (afterStore.kind !== "ok") return;
    const marchEntryAfter = afterStore.value.blockEntries.find(
      (entry) => entry.blockKey === "2026-03 March",
    );
    expect(marchEntryAfter).toEqual(marchEntryBefore);
    const aprilEntries = afterStore.value.blockEntries.filter(
      (entry) => entry.blockKey === "2026-04 April",
    );
    expect(aprilEntries).toHaveLength(1);
    expect(aprilEntries[0]?.version).toBe(2);
    expect(aprilEntries[0]?.fields).toContain(
      `recalled ideas ${recalledIdeas}`,
    );
  });

  test("property class: clean monthly and quarterly drafts across moment titles land with matching header fields, block entries and zero family check findings", async () => {
    const cases: readonly {
      readonly chapterLength: "monthly" | "quarterly";
      readonly clock: string;
      readonly expectedHeadingPrefix: string;
      readonly momentTitle: string;
      readonly summary: string;
    }[] = [
      {
        chapterLength: "monthly",
        clock: "2026-05-15T12:00:00Z",
        expectedHeadingPrefix: "2025-11 November",
        momentTitle: "Tomato seedlings traded",
        summary: "Ada traded tomato seedlings at the allotment gate.",
      },
      {
        chapterLength: "monthly",
        clock: "2026-06-05T12:00:00Z",
        expectedHeadingPrefix: "2025-12 December",
        momentTitle: "Late autumn rain",
        summary: "Ada shared rain barrel plans after the December downpour.",
      },
      {
        chapterLength: "quarterly",
        clock: "2026-05-15T12:00:00Z",
        expectedHeadingPrefix: "2025-10 Q4 Oct to Dec",
        momentTitle: "Winter pruning finished",
        summary: "Ada helped finish the winter pruning in December.",
      },
    ];

    for (const testCase of cases) {
      const stateHome = newStateHome();
      const wiki = createChapterApplyWiki({
        noteText: chapterApplyPersonNote({ chapterCloses: "2026-05-01" }),
      });
      const cli = createChapterApplyCli({
        stateHome,
        clock: testCase.clock,
        chapterLength: testCase.chapterLength,
      });
      const batchFrom =
        testCase.chapterLength === "quarterly"
          ? "2026-01-01T00:00:00Z"
          : "2026-04-01T00:00:00+01:00";
      const batchThrough =
        testCase.chapterLength === "quarterly"
          ? "2026-04-01T00:00:00+01:00"
          : "2026-05-01T00:00:00+01:00";
      const occurred =
        testCase.chapterLength === "quarterly"
          ? "2026-02-10T10:00:00Z"
          : "2026-04-10T10:00:00+01:00";
      await pushBatchInProcess(cli, wiki, {
        version: 1,
        source: "chat",
        window: { from: batchFrom, through: batchThrough },
        records: ["person_ada"],
        items: [
          {
            id: "chat-1",
            kind: "interaction",
            record: "person_ada",
            channel: "direct",
            locator: "chat:1",
            occurred,
          },
        ],
      });
      const stems = await readPlanStems(cli, wiki);
      const closingDay = testCase.clock.slice(0, 10);
      const heading = `${testCase.expectedHeadingPrefix} · ${testCase.momentTitle}`;
      const draftPath = writeDraftFile(
        buildDraftWithFrontMatter(testCase.summary, [
          buildChapterBlock({
            heading,
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: ["- Observed: We met at the allotment shed."],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${closingDay} by Ada`,
          }),
        ]),
      );

      const applied = await runChapterApplyInProcess(cli, wiki, draftPath);
      expect(applied.exitCode, applied.envelope.message).toBe(0);
      expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
      expect(applied.envelope.result.data).toEqual({
        status: "written",
        record: "person_ada",
        headingsWritten: ["The story so far", "Coming up", heading],
        chapterKey: stems.chapterKey,
        location: "wiki/people/ada-mercer.md",
      });

      const familyCheck = await cli.inProcess([
        "family",
        "check",
        "--wiki",
        wiki,
      ]);
      expect(familyCheck.kind).toBe("envelope");
      if (familyCheck.kind !== "envelope") return;
      expect(readFamilyCheckFindings(familyCheck.envelope.result.data)).toEqual(
        [],
      );
    }
  });

  test("keeps an unreplaced draft chapter above the approved history in the order the audit checks, leaving zero family check findings", async () => {
    const base = await writeRecordedBlocks([
      {
        key: "2026-05 May",
        plain:
          "### 2026-05 May · draft, closes 1 Jun\n\n1 May to 15 May 2026 so far · 2 texts · no gaps · not yet approved\n\n- Observed: Early May check-in.",
        appearance: "draft",
        fields: chapterFields({
          window: "2026-05-01 to 2026-05-15 Europe/Lisbon",
          counted: "2 texts",
          writtenEpisodes: "1",
          otherEpisodes: "0",
          reflections: "0",
          approved: null,
        }),
      },
    ]);

    const cli = createChapterApplyCli({ stateHome: base.stateHome });
    await pushAprilChatBatch(cli, base.wiki);
    const stems = await readPlanStems(cli, base.wiki);
    const aprilHeading = `${stems.chapterKey} ${stems.chapterKey === "2025-11" ? "November" : "April"} · Seedlings planted`;
    const draftPath = writeDraftFile(
      buildDraftWithFrontMatter(defaultDraftThroughLine, [
        buildChapterBlock({
          heading: aprilHeading,
          summaryLine: `${stems.summaryStem} · approved by Ada`,
          claims: ["- Observed: We traded tomato seedlings on Saturday."],
          provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
        }),
      ]),
    );

    const applied = await runChapterApplyInProcess(cli, base.wiki, draftPath);
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["The story so far", "Coming up", aprilHeading],
      chapterKey: stems.chapterKey,
      location: "wiki/people/ada-mercer.md",
    });

    const noteText = readFileSync(
      `${base.wiki}/wiki/people/ada-mercer.md`,
      "utf8",
    );
    const mayPos = noteText.indexOf("2026-05 May · draft, closes 1 Jun");
    const approvedPos = noteText.indexOf(aprilHeading);
    expect(mayPos).toBeGreaterThan(-1);
    expect(approvedPos).toBeGreaterThan(mayPos);

    const familyCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      base.wiki,
    ]);
    expect(familyCheck.kind).toBe("envelope");
    if (familyCheck.kind !== "envelope") return;
    expect(readFamilyCheckFindings(familyCheck.envelope.result.data)).toEqual(
      [],
    );

    const store = readItemStore(storeSelectionIn(base.stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;
    const approvedKey = `${stems.chapterKey} ${stems.chapterKey === "2025-11" ? "November" : "April"}`;
    expect(
      store.value.blockEntries.map((entry) => entry.blockKey).toSorted(),
    ).toEqual(
      [approvedKey, "2026-05 May", "Coming up", "The story so far"].toSorted(),
    );
  });
});
