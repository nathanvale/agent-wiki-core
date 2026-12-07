import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { obsidianNoteSurface } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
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
import { pushBatchInProcess } from "./support/chapter-plan.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome, storeSelectionIn } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

const notDueClock = "2025-12-20T12:00:00Z";
const notDueWrittenAt = "2025-12-20T12:00:00.000Z";
const notDueLocalTitleNote = "written 20 Dec 2025";

async function setupNotDueSeededWiki() {
  const base = await setupCleanFirstChapterWiki({
    includeStorySoFar: true,
  });
  const firstApply = await runChapterApplyInProcess(
    base.cli,
    base.wiki,
    base.draftPath,
  );
  expect(firstApply.exitCode, firstApply.envelope.message).toBe(0);

  const notDueCli = createChapterApplyCli({
    stateHome: base.stateHome,
    clock: notDueClock,
  });
  const planCheck = await notDueCli.inProcess([
    "chapter",
    "plan",
    "--wiki",
    base.wiki,
    "--record",
    "person_ada",
  ]);
  expect(planCheck.kind).toBe("envelope");
  if (planCheck.kind !== "envelope") {
    throw new Error("Expected envelope from chapter plan.");
  }
  const planData = readObject(
    planCheck.envelope.result.data,
    "chapter plan data",
    (record) => record,
  );
  expect(planData["due"]).toBe(false);

  const chapterKey = base.stems.chapterKey;
  const monthName = chapterKey === "2025-11" ? "November" : "April";
  const chapterBlockKey = `${chapterKey} ${monthName}`;
  const chapterHeading = `${chapterBlockKey} · Seedlings planted`;
  const chapterBlock = buildChapterBlock({
    heading: chapterHeading,
    summaryLine: `${base.stems.summaryStem} · approved by Ada`,
    claims: ["- Observed: We traded tomato seedlings on Saturday morning."],
    provenanceLine: `${base.stems.provenanceStem}; claim evidence 1: chat:1; approved ${base.closingDay} by Ada`,
  });

  return {
    stateHome: base.stateHome,
    wiki: base.wiki,
    notDueCli,
    summary: base.draftSummary,
    chapterKey,
    chapterHeading,
    chapterBlockKey,
    chapterBlock,
    notePath: base.notePath,
  };
}

function readLatestBlockEntries(stateHome: string) {
  const store = readItemStore(storeSelectionIn(stateHome));
  expect(store.kind).toBe("ok");
  if (store.kind !== "ok") {
    throw new Error("Expected readable item store.");
  }
  return store.value.blockEntries;
}

async function readObsidianSection(wiki: string) {
  const surface = obsidianNoteSurface({
    wikiRoot: wiki,
    families: ["person"],
  });
  const read = await surface.read("person_ada", "Relationship");
  expect(read.kind).toBe("read");
  if (read.kind !== "read") {
    throw new Error("Expected readable note section.");
  }
  return read.note;
}

describe("spec O check 6: hand edits", () => {
  test("after a hand edit to sealed The story so far on a not-due plan, family check reports seal-broken and chapter apply --draft seals it again with today's local date and version 2", async () => {
    const fixture = await setupNotDueSeededWiki();
    const noteBefore = readFileSync(fixture.notePath, "utf8");
    const handEditedNote = noteBefore.replace(
      "Saturday morning at the allotment gate.",
      "Sunday afternoon by the greenhouse.",
    );
    expect(handEditedNote).not.toBe(noteBefore);
    overwriteNoteFile(fixture.notePath, handEditedNote);

    const beforeCheck = await fixture.notDueCli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(beforeCheck.kind).toBe("envelope");
    if (beforeCheck.kind !== "envelope") return;
    const beforeSealFindings = readFamilyCheckFindings(
      beforeCheck.envelope.result.data,
    ).filter((finding) => finding.check === "seal");
    expect(beforeSealFindings).toHaveLength(1);
    expect(beforeSealFindings[0]?.kind).toBe("seal-broken");

    const updatedBriefBlock = [
      "### The story so far",
      "",
      "- **Next cue:** Sunday afternoon by the greenhouse.",
      "provenance: claim evidence 1: chat:1",
    ].join("\n");
    const editedDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        updatedBriefBlock,
        fixture.chapterBlock,
      ]),
    );

    const applied = await runChapterApplyInProcess(
      fixture.notDueCli,
      fixture.wiki,
      editedDraftPath,
    );
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: ["The story so far"],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });

    const sectionAfter = await readObsidianSection(fixture.wiki);
    const briefBlockAfter = sectionAfter.blocks.find(
      (block) => block.key === "The story so far",
    );
    expect(briefBlockAfter?.appearance).toEqual({
      kind: "callout",
      callout: "info",
      titleNote: notDueLocalTitleNote,
      folded: false,
      hasClosingLine: false,
    });

    const entries = readLatestBlockEntries(fixture.stateHome);
    const briefEntries = entries
      .filter((entry) => entry.blockKey === "The story so far")
      .toSorted((left, right) => right.version - left.version);
    expect(briefEntries[0]).toMatchObject({
      blockKey: "The story so far",
      version: 2,
      writtenAt: notDueWrittenAt,
      state: "in-note",
      plainText: null,
    });

    const afterCheck = await fixture.notDueCli.inProcess([
      "family",
      "check",
      "--wiki",
      fixture.wiki,
    ]);
    expect(afterCheck.kind).toBe("envelope");
    if (afterCheck.kind !== "envelope") return;
    expect(readFamilyCheckFindings(afterCheck.envelope.result.data)).toEqual(
      [],
    );
  });

  test("after a hand edit to an approved chapter, chapter apply --draft refuses at step 1 with seal-broken and zero draft-audit findings for both edited and original drafts, leaving note bytes and store unchanged", async () => {
    const fixture = await setupNotDueSeededWiki();
    const noteBefore = readFileSync(fixture.notePath, "utf8");
    const editedNote = noteBefore.replace(
      "We traded tomato seedlings on Saturday morning.",
      "We traded tomato seedlings on Sunday morning.",
    );
    expect(editedNote).not.toBe(noteBefore);
    overwriteNoteFile(fixture.notePath, editedNote);

    const noteBytesTampered = readFileSync(fixture.notePath);
    const storeEntriesBefore = readLatestBlockEntries(fixture.stateHome);

    const briefBlock = [
      "### The story so far",
      "",
      "- **Next cue:** Saturday morning at the allotment gate.",
      "provenance: claim evidence 1: chat:1",
    ].join("\n");
    const editedChapterBlock = fixture.chapterBlock.replace(
      "We traded tomato seedlings on Saturday morning.",
      "We traded tomato seedlings on Sunday morning.",
    );
    const editedDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        briefBlock,
        editedChapterBlock,
      ]),
    );
    const originalDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        briefBlock,
        fixture.chapterBlock,
      ]),
    );

    for (const draftPath of [editedDraftPath, originalDraftPath]) {
      const refused = await runChapterApplyInProcess(
        fixture.notDueCli,
        fixture.wiki,
        draftPath,
      );
      expect(refused.exitCode).toBe(3);
      expect(refused.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(refused.envelope.result.transactionState).toBe("unchanged");
      expect(refused.envelope.message).toContain(fixture.chapterKey);
      expect(refused.envelope.message).toContain("--repair");

      const data = readObject(
        refused.envelope.result.data,
        "refusal data",
        (record) => record,
      );
      const findings = data["findings"];
      expect(Array.isArray(findings)).toBe(true);
      if (!Array.isArray(findings)) return;
      expect(findings).toHaveLength(1);
      const first = readObject(findings[0], "seal finding", (record) => record);
      expect(first["check"]).toBe("seal");
      expect(first["kind"]).toBe("seal-broken");
      expect(first["detail"]).toContain(fixture.chapterKey);
      expect(first["detail"]).toContain("--repair");
      expect(
        findings.filter(
          (item) =>
            readObject(item, "finding", (record) => record)["check"] ===
            "draft-audit",
        ),
      ).toHaveLength(0);

      expect(readFileSync(fixture.notePath)).toEqual(noteBytesTampered);
      expect(readLatestBlockEntries(fixture.stateHome)).toEqual(
        storeEntriesBefore,
      );
    }
  });
});

describe("spec O check 8: brief only", () => {
  test("on a not-due plan, a brief-only draft updates The story so far to today's local date and version 2 while keeping other blocks unchanged, and rerunning replies unchanged", async () => {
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

    const updatedBriefBlock = [
      "### The story so far",
      "",
      "- **Next cue:** Wednesday tea at the allotment shed.",
      "provenance: claim evidence 1: chat:1",
    ].join("\n");
    const briefOnlyDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        updatedBriefBlock,
        fixture.chapterBlock,
      ]),
    );

    const first = await runChapterApplyInProcess(
      fixture.notDueCli,
      fixture.wiki,
      briefOnlyDraftPath,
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
      headingsWritten: ["The story so far"],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });

    const sectionAfterFirst = await readObsidianSection(fixture.wiki);
    const briefBlockAfter = sectionAfterFirst.blocks.find(
      (block) => block.key === "The story so far",
    );
    expect(briefBlockAfter?.appearance).toEqual({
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
    const briefLatest = entriesAfterFirst
      .filter((entry) => entry.blockKey === "The story so far")
      .toSorted((left, right) => right.version - left.version)[0];
    expect(briefLatest).toMatchObject({
      blockKey: "The story so far",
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
      briefOnlyDraftPath,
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

describe("spec O check 9: word-list stability", () => {
  test("a hand-typed chapter with a label word fails family check, a chapter written by chapter apply before the word joins labelWords gives zero label findings after, and a new chapter with that word afterward is refused", async () => {
    const newLabelWord = "brusque";
    const expandedLabelWords = [
      ...defaultCombinedRelationshipSettings.labelWords,
      newLabelWord,
    ];

    const handTypedWiki = createChapterApplyWiki({
      noteText: [
        "---",
        "family: person",
        'summary: "Ada is a friend from the allotment garden."',
        "created: 2026-01-10",
        "tags:",
        "  - wiki",
        "  - people",
        "record_id: person_ada",
        "contact_sources:",
        '  - "apple:ada-mercer"',
        "status: active",
        "relationship_types:",
        "  - friend",
        "---",
        "",
        "# Ada Mercer",
        "",
        "## Relationship",
        "",
        "### 2025-11 November · Seedlings planted",
        "",
        "1 Nov to 30 Nov 2025 · 2 texts · no gaps · approved by Ada",
        "",
        `- Observed: The exchange at the gate felt ${newLabelWord} on Saturday.`,
        "",
        "## My notes",
        "",
        "Shared tool shed key on the porch hook.",
        "",
      ].join("\n"),
    });
    const expandedHandCheckCli = fixtureWiki({
      environment: { XDG_STATE_HOME: newStateHome() },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        labelWords: expandedLabelWords,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
      },
    });
    const handCheck = await expandedHandCheckCli.inProcess([
      "family",
      "check",
      "--wiki",
      handTypedWiki,
    ]);
    expect(handCheck.kind).toBe("envelope");
    if (handCheck.kind !== "envelope") return;
    const handLabelFindings = readFamilyCheckFindings(
      handCheck.envelope.result.data,
    ).filter((finding) => finding.kind === "label-word");
    expect(handLabelFindings).toHaveLength(1);

    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const beforeWordCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        chapterLength: "monthly",
        clock: () => new Date(draftAuditClock),
      },
    });
    await pushAprilChatBatch(beforeWordCli, wiki);
    const firstStems = await readPlanStems(beforeWordCli, wiki);
    const firstMonthName =
      firstStems.chapterKey === "2025-11" ? "November" : "April";
    const firstChapter = buildChapterBlock({
      heading: `${firstStems.chapterKey} ${firstMonthName} · Seedlings planted`,
      summaryLine: `${firstStems.summaryStem} · approved by Ada`,
      claims: [
        `- Observed: The exchange at the gate felt ${newLabelWord} on Saturday.`,
      ],
      provenanceLine: `${firstStems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
    });
    const summary =
      "Ada is a friend from the allotment who traded tomato seedlings in spring.";
    const firstDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(summary, [firstChapter]),
    );
    const firstApplied = await runChapterApplyInProcess(
      beforeWordCli,
      wiki,
      firstDraftPath,
    );
    expect(firstApplied.exitCode, firstApplied.envelope.message).toBe(0);

    const afterWordCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        labelWords: expandedLabelWords,
        chapterLength: "monthly",
        clock: () => new Date("2026-01-15T12:00:00Z"),
      },
    });
    const sealedCheck = await afterWordCli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(sealedCheck.kind).toBe("envelope");
    if (sealedCheck.kind !== "envelope") return;
    expect(
      readFamilyCheckFindings(sealedCheck.envelope.result.data).filter(
        (finding) => finding.kind === "label-word",
      ),
    ).toEqual([]);

    await pushBatchInProcess(afterWordCli, wiki, {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2026-01-01T00:00:00Z",
      },
      records: ["person_ada"],
      items: [
        {
          id: "chat-dec-1",
          kind: "interaction",
          record: "person_ada",
          channel: "direct",
          locator: "chat:dec-1",
          occurred: "2025-12-10T10:00:00Z",
        },
      ],
    });
    const nextStems = await readPlanStems(afterWordCli, wiki);
    const nextChapterWithWord = buildChapterBlock({
      heading: `${nextStems.chapterKey} December · Greenhouse framing`,
      summaryLine: `${nextStems.summaryStem} · approved by Ada`,
      claims: [
        `- Observed: The reply about timber sounded ${newLabelWord} on Tuesday.`,
      ],
      provenanceLine: `${nextStems.provenanceStem}; claim evidence 1: chat:dec-1; approved 2026-01-15 by Ada`,
    });
    const nextDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(summary, [nextChapterWithWord, firstChapter]),
    );
    const nextRefused = await runChapterApplyInProcess(
      afterWordCli,
      wiki,
      nextDraftPath,
    );
    expect(nextRefused.exitCode).toBe(3);
    expect(nextRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_REFUSED",
    );
    const refusedData = readObject(
      nextRefused.envelope.result.data,
      "label refusal data",
      (record) => record,
    );
    const findings = refusedData["findings"];
    expect(Array.isArray(findings)).toBe(true);
    if (!Array.isArray(findings)) return;
    expect(
      findings.some(
        (item) =>
          readObject(item, "finding", (record) => record)["kind"] ===
          "label-word",
      ),
    ).toBe(true);
  });
});
