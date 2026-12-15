import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { nativeBlockHandle } from "agent-wiki-core/notes";
import type { ObservedBlock, SectionEditEntry } from "agent-wiki-core/notes";
import { editPreconditionFault } from "../src/note-section/edit-precondition.ts";
import type { StoredBlockEntry } from "../src/shared/item-store/blocks.ts";
import {
  buildDraftWithFrontMatter,
  createChapterApplyCli,
  createChapterApplyWiki,
  draftAuditClock,
  draftAuditClosingDay,
  notDueLocalTitleNote,
  notDueWrittenAt,
  overwriteNoteFile,
  pushAprilChatBatch,
  readLatestBlockEntries,
  readObsidianSection,
  runChapterApplyInProcess,
  setupNotDueSeededWiki,
  standingFactsBlock,
} from "./support/chapter-apply.ts";
import {
  buildChapterBlock,
  readPlanStems,
  writeDraftFile,
} from "./support/draft-audit.ts";
import { newStateHome } from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { blockPutArgv } from "./support/relationship-recorded.ts";
import { readFamilyCheckFindings } from "./support/seal-check.ts";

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
  test("after a hand edit to sealed Standing facts on a not-due plan, family check reports seal-broken and chapter apply --draft seals it again with today's local date and version 2", async () => {
    const fixture = await setupNotDueSeededWiki();
    const noteBefore = readFileSync(fixture.notePath, "utf8");
    const handEditedNote = noteBefore.replace(
      "Saturday morning at the allotment gate",
      "Sunday afternoon by the greenhouse",
    );
    expect(handEditedNote).not.toBe(noteBefore);
    overwriteNoteFile(fixture.notePath, handEditedNote);

    const beforeSealFindings = (
      await familyCheckFindings(fixture.notDueCli, fixture.wiki)
    ).filter((finding) => finding.check === "seal");
    expect(beforeSealFindings).toHaveLength(1);
    expect(beforeSealFindings[0]?.kind).toBe("seal-broken");

    const editedDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        standingFactsBlock("Sunday afternoon by the greenhouse"),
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
      headingsWritten: ["Standing facts"],
      chapterKey: null,
      location: "wiki/people/ada-mercer.md",
    });

    const sectionAfter = await readObsidianSection(fixture.wiki);
    const standingBlockAfter = sectionAfter.blocks.find(
      (block) => block.key === "Standing facts",
    );
    expect(standingBlockAfter?.appearance).toEqual({
      kind: "callout",
      callout: "info",
      titleNote: notDueLocalTitleNote,
      folded: false,
      hasClosingLine: false,
    });

    const entries = readLatestBlockEntries(fixture.stateHome);
    const standingEntries = entries
      .filter((entry) => entry.blockKey === "Standing facts")
      .toSorted((left, right) => right.version - left.version);
    expect(standingEntries[0]).toMatchObject({
      blockKey: "Standing facts",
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
      headingsWritten: [
        "The story so far",
        "Coming up",
        `${chapterBlockKey} · Seedlings planted`,
      ],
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

    const standingBlock = standingFactsBlock(
      "Saturday morning at the allotment gate",
    );
    const editedChapterBlock = fixture.chapterBlock.replace(
      "We traded tomato seedlings on Saturday morning.",
      "We traded tomato seedlings on Sunday morning.",
    );
    const editedDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        standingBlock,
        editedChapterBlock,
      ]),
    );
    const originalDraftPath = writeDraftFile(
      buildDraftWithFrontMatter(fixture.summary, [
        standingBlock,
        fixture.chapterBlock,
      ]),
    );

    for (const draftPath of [editedDraftPath, originalDraftPath]) {
      const refused = await runChapterApplyInProcess(
        fixture.notDueCli,
        fixture.wiki,
        draftPath,
      );
      expect(refused.exitCode, refused.envelope.message).toBe(3);
      expect(refused.envelope.result.causeCode).toBe(
        "DOMAIN_WIKI_WRITE_REFUSED",
      );
      expect(refused.envelope.result.transactionState).toBe("unchanged");
      expect(refused.envelope.message).toContain(fixture.chapterKey);
      expect(refused.envelope.message).toContain(
        `chapter reopen --wiki <root> --record person_ada --reference ${fixture.chapterKey} --from-edit`,
      );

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
      expect(first["detail"]).toContain(
        `chapter reopen --wiki <root> --record person_ada --reference ${fixture.chapterKey} --from-edit`,
      );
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
    const approvedPlain =
      "### 2025-11 November · Kept\n\n- Observed: Approved text.";
    const cases: readonly (readonly [
      string | null,
      boolean,
      "put" | "omit",
      boolean,
    ])[] = [
      [null, true, "put", true],
      [null, false, "put", false],
      [null, true, "omit", false],
      [approvedPlain, true, "put", false],
      [approvedPlain, false, "put", false],
      [approvedPlain, true, "omit", false],
    ];
    for (const [plainText, inReplaceList, editKind, expectedAllowed] of cases) {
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
        plainText,
      };
      const edit: readonly SectionEditEntry[] =
        editKind === "put"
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
      const fault = editPreconditionFault({
        baseBlocks: [baseBlock],
        edit,
        storedEntries: [storedEntry],
        fields: { [key]: "claim evidence none" },
        repairApprovedKeys: [],
        replaceBrokenSealKeys: inReplaceList ? [key] : [],
      });
      if (expectedAllowed) {
        expect(fault).toBeNull();
      } else {
        expect(fault?.kind).toBe("invalid-edit");
      }
    }
  });
});
