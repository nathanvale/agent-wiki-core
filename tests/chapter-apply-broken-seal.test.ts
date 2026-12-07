import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { nativeBlockHandle, obsidianNoteSurface } from "agent-wiki-core/notes";
import type { ObservedBlock, SectionEditEntry } from "agent-wiki-core/notes";
import { editPreconditionFault } from "../src/note-section/edit-precondition.ts";
import type { StoredBlockEntry } from "../src/shared/item-store/blocks.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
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
import { readObject } from "./support/json.ts";
import { blockPutArgv } from "./support/relationship-recorded.ts";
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

async function familyCheckFindings(
  cli: ReturnType<typeof createChapterApplyCli>,
  wiki: string,
) {
  const checked = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(checked.kind).toBe("envelope");
  if (checked.kind !== "envelope") {
    throw new Error("Expected envelope from family check.");
  }
  return readFamilyCheckFindings(checked.envelope.result.data);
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

    const beforeSealFindings = (
      await familyCheckFindings(fixture.notDueCli, fixture.wiki)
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

    expect(await familyCheckFindings(fixture.notDueCli, fixture.wiki)).toEqual(
      [],
    );
  });

  test("after a hand edit to a sealed draft chapter, chapter apply --draft closes it under the same block key, seals the approved chapter, and stores its plainText", async () => {
    const stateHome = newStateHome();
    const wiki = createChapterApplyWiki();
    const cli = createChapterApplyCli({
      stateHome,
      clock: draftAuditClock,
    });
    await pushAprilChatBatch(cli, wiki);
    const stems = await readPlanStems(cli, wiki);
    const chapterBlockKey = `${stems.chapterKey} ${stems.chapterKey === "2025-11" ? "November" : "April"}`;
    const draftPlain = [
      `### ${chapterBlockKey} · draft, closes 1 May`,
      "",
      "1 Apr to 20 Apr 2026 so far · 2 texts · no gaps · not yet approved",
      "Suggested moment: Planning the spring seed swap",
      "",
      "- Observed: We checked in twice about the winter roster.",
    ].join("\n");
    const seededDraft = await cli.inProcess(
      blockPutArgv(wiki, {
        key: chapterBlockKey,
        plain: draftPlain,
        appearance: "command",
        fields: "claim evidence 1: chat:1",
      }),
    );
    expect(seededDraft.kind).toBe("envelope");
    if (seededDraft.kind !== "envelope") return;
    expect(seededDraft.exitCode, seededDraft.envelope.message).toBe(0);

    const beforeEntries = readLatestBlockEntries(stateHome).filter(
      (entry) => entry.blockKey === chapterBlockKey,
    );
    expect(beforeEntries).toHaveLength(1);
    expect(beforeEntries[0]?.plainText).toBeNull();

    const notePath = `${wiki}/wiki/people/ada-mercer.md`;
    const noteBefore = readFileSync(notePath, "utf8");
    const handEditedNote = noteBefore.replace(
      "We checked in twice about the winter roster.",
      "We checked in twice about the spring seed swap.",
    );
    expect(handEditedNote).not.toBe(noteBefore);
    overwriteNoteFile(notePath, handEditedNote);

    const beforeSealFindings = (await familyCheckFindings(cli, wiki)).filter(
      (finding) => finding.check === "seal",
    );
    expect(beforeSealFindings).toHaveLength(1);
    expect(beforeSealFindings[0]?.kind).toBe("seal-broken");

    const closingDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(
        "Ada is a friend from the allotment who traded tomato seedlings in spring.",
        [
          buildChapterBlock({
            heading: `${chapterBlockKey} · Seedlings planted`,
            summaryLine: `${stems.summaryStem} · approved by Ada`,
            claims: [
              "- Observed: We traded tomato seedlings on Saturday morning.",
            ],
            provenanceLine: `${stems.provenanceStem}; claim evidence 1: chat:1; approved ${draftAuditClosingDay} by Ada`,
          }),
        ],
      ),
    );

    const applied = await runChapterApplyInProcess(cli, wiki, closingDraftPath);
    expect(applied.exitCode, applied.envelope.message).toBe(0);
    expect(applied.envelope.result.causeCode).toBe("SUCCESS_COMPLETED");
    expect(applied.envelope.result.data).toEqual({
      status: "written",
      record: "person_ada",
      headingsWritten: [`${chapterBlockKey} · Seedlings planted`],
      chapterKey: stems.chapterKey,
      location: "wiki/people/ada-mercer.md",
    });

    const sectionAfter = await readObsidianSection(wiki);
    const closedBlock = sectionAfter.blocks.find(
      (block) => block.key === chapterBlockKey,
    );
    expect(closedBlock?.appearance).toEqual({
      kind: "callout",
      callout: "success",
      titleNote: null,
      folded: true,
      hasClosingLine: false,
    });

    const latestApproved = readLatestBlockEntries(stateHome)
      .filter((entry) => entry.blockKey === chapterBlockKey)
      .toSorted((left, right) => right.version - left.version)[0];
    expect(latestApproved).toMatchObject({
      blockKey: chapterBlockKey,
      version: 2,
      state: "in-note",
    });
    expect(latestApproved?.plainText).toContain(
      `${chapterBlockKey} · Seedlings planted`,
    );
    expect(latestApproved?.plainText).toContain(
      "- Observed: We traded tomato seedlings on Saturday morning.",
    );

    expect(await familyCheckFindings(cli, wiki)).toEqual([]);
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

  test("editPreconditionFault permits broken-seal replacement strictly for non-approved blocks listed in replaceBrokenSealKeys with a put", () => {
    const key = "The story so far";
    const baseBlock: ObservedBlock = {
      key,
      plain: "### The story so far\n\n- **Next cue:** Hand edited.",
      sealedText: "### The story so far\n\n- **Next cue:** Hand edited.",
      appearance: { kind: "plain" },
      handle: nativeBlockHandle(),
      adapterKey: null,
    };
    const cases: readonly {
      readonly plainText: string | null;
      readonly inReplaceList: boolean;
      readonly editKind: "put" | "omit";
      readonly expectedAllowed: boolean;
    }[] = [
      {
        plainText: null,
        inReplaceList: true,
        editKind: "put",
        expectedAllowed: true,
      },
      {
        plainText: null,
        inReplaceList: false,
        editKind: "put",
        expectedAllowed: false,
      },
      {
        plainText: null,
        inReplaceList: true,
        editKind: "omit",
        expectedAllowed: false,
      },
      {
        plainText: "### 2025-11 November · Kept\n\n- Observed: Approved text.",
        inReplaceList: true,
        editKind: "put",
        expectedAllowed: false,
      },
      {
        plainText: "### 2025-11 November · Kept\n\n- Observed: Approved text.",
        inReplaceList: false,
        editKind: "put",
        expectedAllowed: false,
      },
      {
        plainText: "### 2025-11 November · Kept\n\n- Observed: Approved text.",
        inReplaceList: true,
        editKind: "omit",
        expectedAllowed: false,
      },
    ];
    for (const item of cases) {
      const storedEntry: StoredBlockEntry = {
        recordId: "person_ada",
        section: "Relationship",
        blockKey: key,
        version: 1,
        seal: "v1:sha256:0000000000000000000000000000000000000000000000000000000000000000",
        fields: "claim evidence none",
        writtenAt: "2026-05-15T12:00:00.000Z",
        operationId: "op-1",
        route: "chapter apply",
        adapterKey: null,
        state: "in-note",
        plainText: item.plainText,
      };
      const edit: readonly SectionEditEntry[] =
        item.editKind === "put"
          ? [
              {
                kind: "put",
                block: {
                  key,
                  plain: "### The story so far\n\n- **Next cue:** Updated.",
                  appearance: { kind: "command", writtenOn: "2025-12-20" },
                },
              },
            ]
          : [];
      const fault = editPreconditionFault(
        [baseBlock],
        edit,
        [storedEntry],
        { [key]: "claim evidence none" },
        [],
        item.inReplaceList ? [key] : [],
      );
      if (item.expectedAllowed) {
        expect(fault).toBeNull();
      } else {
        expect(fault?.kind).toBe("invalid-edit");
      }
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
