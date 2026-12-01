import { describe, expect, test } from "bun:test";
import { readSection } from "agent-wiki-core/notes";
import type { BlockReplacement, HeaderFieldWrite } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { createApprovedTextLedger } from "./support/approved-text-ledger.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";
import { runSectionWrite } from "./support/section-write.ts";

function createPersonFixture(publication: "atomic-file" | "recoverable-steps") {
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const surface = surfaceForSinglePerson(true, { publication });
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: () => surface,
    commandOwnedSections: ["Fixture blocks"],
  });
  return { stateHome, wiki, surface, cli };
}

async function setupDraftThenVerbatimApprovedStoppedAfterWrite() {
  const chapterKey = "2027-03 March";
  const sameText = "### 2027-03 March\nSame verbatim chapter text.";
  const { stateHome, wiki, surface, cli } = createPersonFixture("atomic-file");
  const ledger = createApprovedTextLedger();

  const draftRun = await runSectionWrite(cli, wiki, {
    commandIdentity: "fixture-wiki.chapter.draft",
    operationId: "op-p0-draft",
    puts: [{ key: chapterKey, plain: sameText, appearance: { kind: "draft" } }],
    fields: { [chapterKey]: "counted=1" },
  });
  expect(
    draftRun.kind === "committed" && draftRun.outcome.kind === "written",
  ).toBe(true);

  surface.failNextPublishAt("after-write");
  const approveStopped = await runSectionWrite(cli, wiki, {
    commandIdentity: "fixture-wiki.chapter.approve",
    operationId: "op-p0-approve-1",
    puts: [
      {
        key: chapterKey,
        plain: sameText,
        appearance: { kind: "approved", folded: true },
      },
    ],
    fields: { [chapterKey]: "counted=1" },
  });
  expect(
    approveStopped.kind === "committed" &&
      approveStopped.outcome.kind === "unconfirmed",
  ).toBe(true);

  const observed = await surface.read("person_ada_example", "Fixture blocks");
  expect(observed.kind).toBe("read");
  if (observed.kind !== "read") {
    throw new Error("Expected surface read after approve stop.");
  }
  ledger.recordObserved(
    "person_ada_example",
    "Fixture blocks",
    observed.note.blocks,
  );
  expect(ledger.entries()).toHaveLength(1);

  return { cli, wiki, surface, stateHome, ledger, chapterKey, sameText };
}

describe("spec X settlement regressions", () => {
  test("P0: draft then verbatim approved stopped after write keeps approved text across same command, other command, hand edit, and hand delete", async () => {
    const today = currentUtcDay();

    const sameCase = await setupDraftThenVerbatimApprovedStoppedAfterWrite();
    const sameRetry = await runSectionWrite(sameCase.cli, sameCase.wiki, {
      commandIdentity: "fixture-wiki.chapter.approve",
      operationId: "op-p0-approve-same",
      puts: [
        {
          key: sameCase.chapterKey,
          plain: sameCase.sameText,
          appearance: { kind: "approved", folded: true },
        },
      ],
      fields: { [sameCase.chapterKey]: "counted=1" },
    });
    expect(
      sameRetry.kind === "committed" && sameRetry.outcome.kind === "unchanged",
    ).toBe(true);
    sameCase.ledger.assertAllKeptInStore(storeSelectionIn(sameCase.stateHome));

    const otherCase = await setupDraftThenVerbatimApprovedStoppedAfterWrite();
    const otherRun = await runSectionWrite(otherCase.cli, otherCase.wiki, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-p0-other",
      puts: [
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nAnother chapter.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
      fields: { "2027-04 April": "counted=1" },
    });
    expect(
      otherRun.kind === "committed" && otherRun.outcome.kind === "written",
    ).toBe(true);
    otherCase.ledger.assertAllKeptInStore(
      storeSelectionIn(otherCase.stateHome),
    );

    const editCase = await setupDraftThenVerbatimApprovedStoppedAfterWrite();
    editCase.surface.editBlock(
      "person_ada_example",
      "Fixture blocks",
      editCase.chapterKey,
      { plain: "### 2027-03 March\nHand-edited after verbatim approve." },
    );
    const afterEdit = await runSectionWrite(editCase.cli, editCase.wiki, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-p0-after-edit",
      puts: [
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nBlocked by hand edit.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
    });
    expect(
      afterEdit.kind === "refused" &&
        afterEdit.fault.kind === "pending-publication",
    ).toBe(true);
    editCase.ledger.assertAllKeptInStore(storeSelectionIn(editCase.stateHome));

    const deleteCase = await setupDraftThenVerbatimApprovedStoppedAfterWrite();
    deleteCase.surface.deleteBlock(
      "person_ada_example",
      "Fixture blocks",
      deleteCase.chapterKey,
    );
    const afterDelete = await runSectionWrite(deleteCase.cli, deleteCase.wiki, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-p0-after-delete",
      puts: [
        {
          key: "2027-04 April",
          plain: "### 2027-04 April\nBlocked by hand delete.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
    });
    expect(
      afterDelete.kind === "refused" &&
        afterDelete.fault.kind === "pending-publication",
    ).toBe(true);
    deleteCase.ledger.assertAllKeptInStore(
      storeSelectionIn(deleteCase.stateHome),
    );
  });

  test("P1-A: resumed recoverable-steps write succeeds after unrelated My notes edit or header edit, and still stops on post-preflight edit", async () => {
    const today = currentUtcDay();
    const block0: BlockReplacement = {
      key: "2027-03 March",
      plain: "### 2027-03 March\nFirst step block.",
      appearance: { kind: "command", writtenOn: today },
    };
    const block1: BlockReplacement = {
      key: "2027-04 April",
      plain: "### 2027-04 April\nSecond step block.",
      appearance: { kind: "command", writtenOn: today },
    };

    const {
      stateHome: notesStateHome,
      wiki: notesWiki,
      surface: notesSurface,
      cli: notesCli,
    } = createPersonFixture("recoverable-steps");
    notesSurface.failNextPublishAt("after-block-0");
    const stoppedTwo = await runSectionWrite(notesCli, notesWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1a-notes-1",
      puts: [block0, block1],
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=1" },
    });
    expect(
      stoppedTwo.kind === "committed" &&
        stoppedTwo.outcome.kind === "unconfirmed",
    ).toBe(true);

    notesSurface.setSectionMarkdown(
      "person_ada_example",
      "My notes",
      "### Personal note\nAdded while write was stopped.",
    );

    notesSurface.onNextPublishPoint("before-write", () => {
      notesSurface.setSectionMarkdown(
        "person_ada_example",
        "My notes",
        "### Personal note\nEdited after preflight on resume.",
      );
    });
    const postPreflightStop = await runSectionWrite(notesCli, notesWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1a-notes-2",
      puts: [block0, block1],
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=1" },
    });
    expect(
      postPreflightStop.kind === "committed" &&
        postPreflightStop.outcome.kind === "unconfirmed",
    ).toBe(true);

    const resumedNotes = await runSectionWrite(notesCli, notesWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1a-notes-3",
      puts: [block0, block1],
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=1" },
    });
    expect(
      resumedNotes.kind === "committed" &&
        resumedNotes.outcome.kind === "written",
    ).toBe(true);
    const notesStore = readItemStore(storeSelectionIn(notesStateHome));
    expect(notesStore.kind).toBe("ok");
    if (notesStore.kind === "ok") {
      expect(notesStore.value.pendingPublications).toEqual([]);
      expect(
        notesStore.value.blockEntries.map((entry) => entry.blockKey),
      ).toEqual(["2027-03 March", "2027-04 April"]);
    }

    const {
      wiki: headerWiki,
      surface: headerSurface,
      cli: headerCli,
    } = createPersonFixture("recoverable-steps");
    const headerWrite: readonly HeaderFieldWrite[] = [
      { name: "status", value: "updated" },
    ];
    headerSurface.failNextPublishAt("after-block-0");
    const stoppedHeader = await runSectionWrite(headerCli, headerWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1a-header-1",
      puts: [block0],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    expect(
      stoppedHeader.kind === "committed" &&
        stoppedHeader.outcome.kind === "unconfirmed",
    ).toBe(true);

    headerSurface.editHeaderField(
      "person_ada_example",
      "next_time",
      "2027-04-15",
    );

    const resumedHeader = await runSectionWrite(headerCli, headerWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1a-header-2",
      puts: [block0],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    expect(
      resumedHeader.kind === "committed" &&
        resumedHeader.outcome.kind === "written",
    ).toBe(true);
    const readHeader = await headerSurface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readHeader.kind).toBe("read");
    if (readHeader.kind === "read") {
      expect(readHeader.note.context.headerFields["status"]).toBe("updated");
      expect(readHeader.note.context.headerFields["next_time"]).toBe(
        "2027-04-15",
      );
    }
  });

  test("P1-B: atomic-file rerun refuses with pending-publication on a hand-edited block and preserves a person-edited header field", async () => {
    const today = currentUtcDay();
    const block0: BlockReplacement = {
      key: "2027-03 March",
      plain: "### 2027-03 March\nBlock zero landed.",
      appearance: { kind: "command", writtenOn: today },
    };
    const block1: BlockReplacement = {
      key: "2027-04 April",
      plain: "### 2027-04 April\nBlock one landed.",
      appearance: { kind: "command", writtenOn: today },
    };

    const {
      wiki: blockWiki,
      surface: blockSurface,
      cli: blockCli,
    } = createPersonFixture("atomic-file");
    blockSurface.failNextPublishAt("after-write");
    const stoppedBlocks = await runSectionWrite(blockCli, blockWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1b-block-1",
      puts: [block0, block1],
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=1" },
    });
    expect(
      stoppedBlocks.kind === "committed" &&
        stoppedBlocks.outcome.kind === "unconfirmed",
    ).toBe(true);

    const handTyped = "### 2027-03 March\nPerson hand-edited block zero.";
    blockSurface.editBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-03 March",
      { plain: handTyped },
    );

    const rerunBlocks = await runSectionWrite(blockCli, blockWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1b-block-2",
      puts: [block0, block1],
      fields: { "2027-03 March": "counted=1", "2027-04 April": "counted=1" },
    });
    expect(rerunBlocks.kind).toBe("refused");
    if (rerunBlocks.kind === "refused") {
      expect(rerunBlocks.fault.kind).toBe("pending-publication");
      expect(rerunBlocks.fault.repair).toContain("Rescue");
    }
    const readAfterBlockRerun = await blockSurface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readAfterBlockRerun.kind).toBe("read");
    if (readAfterBlockRerun.kind === "read") {
      expect(
        readAfterBlockRerun.note.blocks.find(
          (block) => block.key === "2027-03 March",
        )?.plain,
      ).toBe(handTyped);
    }

    const {
      stateHome: headerStateHome,
      wiki: headerWiki,
      surface: headerSurface,
      cli: headerCli,
    } = createPersonFixture("atomic-file");
    const headerWrite: readonly HeaderFieldWrite[] = [
      { name: "status", value: "updated" },
    ];
    headerSurface.failNextPublishAt("after-write");
    const stoppedHeader = await runSectionWrite(headerCli, headerWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1b-header-1",
      puts: [block0],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    expect(
      stoppedHeader.kind === "committed" &&
        stoppedHeader.outcome.kind === "unconfirmed",
    ).toBe(true);

    headerSurface.editHeaderField("person_ada_example", "status", "person-set");

    const rerunHeader = await runSectionWrite(headerCli, headerWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-p1b-header-2",
      puts: [block0],
      fields: { "2027-03 March": "counted=1" },
      headerFields: headerWrite,
    });
    expect(
      rerunHeader.kind === "committed" &&
        rerunHeader.outcome.kind === "unchanged",
    ).toBe(true);
    const readAfterHeaderRerun = await headerSurface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readAfterHeaderRerun.kind).toBe("read");
    if (readAfterHeaderRerun.kind === "read") {
      expect(readAfterHeaderRerun.note.context.headerFields["status"]).toBe(
        "person-set",
      );
    }
    const headerStore = readItemStore(storeSelectionIn(headerStateHome));
    expect(headerStore.kind).toBe("ok");
    if (headerStore.kind === "ok") {
      expect(headerStore.value.pendingPublications).toEqual([]);
      expect(
        headerStore.value.blockEntries.map((entry) => entry.blockKey),
      ).toEqual(["2027-03 March"]);
    }
  });

  test("P1-C: removing an approved block and stopping after write settles its entry as left-note with no seal-missing", async () => {
    const chapterKey = "2027-03 March";
    const approvedPlain = "### 2027-03 March\nApproved chapter to fold.";
    const { stateHome, wiki, surface, cli } =
      createPersonFixture("atomic-file");

    const initialWrite = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.chapter.approve",
      operationId: "op-p1c-approve",
      puts: [
        {
          key: chapterKey,
          plain: approvedPlain,
          appearance: { kind: "approved", folded: true },
        },
      ],
      fields: { [chapterKey]: "counted=1" },
    });
    expect(
      initialWrite.kind === "committed" &&
        initialWrite.outcome.kind === "written",
    ).toBe(true);

    surface.failNextPublishAt("after-write");
    const stoppedRemove = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.chapter.fold",
      operationId: "op-p1c-remove-1",
      puts: [],
      removeKeys: [chapterKey],
    });
    expect(
      stoppedRemove.kind === "committed" &&
        stoppedRemove.outcome.kind === "unconfirmed",
    ).toBe(true);

    const rerunRemove = await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.chapter.fold",
      operationId: "op-p1c-remove-2",
      puts: [],
      removeKeys: [chapterKey],
    });
    expect(
      rerunRemove.kind === "committed" &&
        rerunRemove.outcome.kind === "unchanged",
    ).toBe(true);

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind === "ok") {
      expect(store.value.pendingPublications).toEqual([]);
      expect(store.value.blockEntries).toHaveLength(1);
      expect(store.value.blockEntries[0]?.state).toBe("left-note");
      expect(store.value.blockEntries[0]?.plainText).toBe(approvedPlain);
    }

    const sectionRead = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(sectionRead.kind).toBe("read");
    if (sectionRead.kind === "read") {
      expect(sectionRead.section.leftNote.map((entry) => entry.key)).toEqual([
        chapterKey,
      ]);
    }

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind === "envelope" && checkRun.exitCode === 0).toBe(true);
    if (checkRun.kind === "envelope") {
      expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual(
        [],
      );
    }
  });
});
