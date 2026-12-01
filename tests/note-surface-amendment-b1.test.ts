import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { cpSync } from "node:fs";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { createApprovedTextLedger } from "./support/approved-text-ledger.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  currentUtcDay,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";
import { runSectionWrite } from "./support/section-write.ts";

async function runB1CrashPath(mode: "edit" | "delete") {
  const chapterKey = "2027-03 March";
  const draftPlain = "### 2027-03 March\nDraft chapter text.";
  const approvedPlain = "### 2027-03 March\nApproved chapter text.";
  const stateHome = newStateHome();
  const wiki = ingestionWiki();
  const surface = surfaceForSinglePerson(true, { publication: "atomic-file" });
  const cli = fixtureWiki({
    environment: { XDG_STATE_HOME: stateHome },
    ingestion: true,
    noteSurface: () => surface,
    commandOwnedSections: ["Fixture blocks"],
  });
  const ledger = createApprovedTextLedger();

  surface.failNextPublishAt("before-write");
  const write1Stopped = await runSectionWrite(cli, wiki, {
    commandIdentity: "fixture-wiki.chapter.draft",
    operationId: "op-b1-draft-1",
    puts: [
      { key: chapterKey, plain: draftPlain, appearance: { kind: "draft" } },
    ],
    fields: { [chapterKey]: "counted=1" },
  });
  expect(
    write1Stopped.kind === "committed" &&
      write1Stopped.outcome.kind === "unconfirmed",
  ).toBe(true);

  surface.failNextPublishAt("after-write");
  const write2Stopped = await runSectionWrite(cli, wiki, {
    commandIdentity: "fixture-wiki.chapter.approve",
    operationId: "op-b1-approve-1",
    puts: [
      {
        key: chapterKey,
        plain: approvedPlain,
        appearance: { kind: "approved", folded: true },
      },
    ],
    fields: { [chapterKey]: "counted=1;approved=yes" },
  });
  expect(
    write2Stopped.kind === "committed" &&
      write2Stopped.outcome.kind === "unconfirmed",
  ).toBe(true);

  const observedAfterWrite2 = await surface.read(
    "person_ada_example",
    "Fixture blocks",
  );
  expect(observedAfterWrite2.kind).toBe("read");
  if (observedAfterWrite2.kind !== "read") return;
  ledger.recordObserved(
    "person_ada_example",
    "Fixture blocks",
    observedAfterWrite2.note.blocks,
  );
  expect(ledger.entries()).toHaveLength(1);

  if (mode === "edit") {
    surface.editBlock("person_ada_example", "Fixture blocks", chapterKey, {
      plain: "### 2027-03 March\nHand-edited chapter text.",
    });
  } else {
    surface.deleteBlock("person_ada_example", "Fixture blocks", chapterKey);
  }

  const write1Retry = await runSectionWrite(cli, wiki, {
    commandIdentity: "fixture-wiki.chapter.draft",
    operationId: "op-b1-draft-2",
    puts: [
      { key: chapterKey, plain: draftPlain, appearance: { kind: "draft" } },
    ],
    fields: { [chapterKey]: "counted=1" },
  });
  expect(write1Retry.kind).toBe("refused");
  if (write1Retry.kind === "refused") {
    expect(write1Retry.fault.kind).toBe("pending-publication");
    expect(write1Retry.fault.repair).toContain("chapter approve");
  }

  ledger.assertAllKeptInStore(storeSelectionIn(stateHome));

  const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
  expect(checkRun.kind === "envelope" && checkRun.exitCode === 0).toBe(true);
  if (checkRun.kind === "envelope") {
    const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
    expect(
      findings.some(
        (finding) =>
          finding.check === "surface" &&
          finding.kind === "pending-publication" &&
          finding.detail.includes("chapter approve"),
      ),
    ).toBe(true);
  }
  return { cli, wiki, surface, stateHome, ledger, chapterKey, approvedPlain };
}

describe("spec X amendment B1", () => {
  test("spec X amendment B1 (a): approved text survives two crashed writes and a hand edit", async () => {
    await runB1CrashPath("edit");
  });

  test("spec X amendment B1 (b): approved text survives two crashed writes and a hand delete, and re-running the pending command restores it", async () => {
    const state = await runB1CrashPath("delete");
    expect(state).toBeDefined();
    if (state === undefined) return;
    const repairRun = await runSectionWrite(state.cli, state.wiki, {
      commandIdentity: "fixture-wiki.chapter.approve",
      operationId: "op-b1-approve-repair",
      puts: [
        {
          key: state.chapterKey,
          plain: state.approvedPlain,
          appearance: { kind: "approved", folded: true },
        },
      ],
      fields: { [state.chapterKey]: "counted=1;approved=yes" },
    });
    expect(
      repairRun.kind === "committed" && repairRun.outcome.kind === "written",
    ).toBe(true);
    const restored = await state.surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(restored.kind).toBe("read");
    if (restored.kind === "read") {
      expect(restored.note.blocks.map((block) => block.plain)).toEqual([
        state.approvedPlain,
      ]);
    }
    state.ledger.assertAllKeptInStore(storeSelectionIn(state.stateHome));
    const afterRepairCheck = await state.cli.inProcess([
      "family",
      "check",
      "--wiki",
      state.wiki,
    ]);
    expect(
      afterRepairCheck.kind === "envelope" && afterRepairCheck.exitCode === 0,
    ).toBe(true);
    if (afterRepairCheck.kind === "envelope") {
      expect(
        readFamilyCheckFindings(afterRepairCheck.envelope.result.data),
      ).toEqual([]);
    }
  });

  test("spec X amendment B1: fields-only write stopped after row with unrelated hand edit still reads never started", async () => {
    const today = currentUtcDay();
    const fieldsStateHome = newStateHome();
    const fieldsWiki = ingestionWiki();
    const fieldsSurface = surfaceForSinglePerson(true, {
      publication: "atomic-file",
    });
    const fieldsCli = fixtureWiki({
      environment: { XDG_STATE_HOME: fieldsStateHome },
      ingestion: true,
      noteSurface: () => fieldsSurface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const blockA = "### 2027-01 January\nBlock A body.";
    const blockB = "### 2027-02 February\nBlock B body.";
    await putFixtureBlock(fieldsCli, fieldsWiki, {
      key: "2027-01 January",
      plain: blockA,
      writtenOn: today,
      fields: "counted=1",
    });
    await putFixtureBlock(fieldsCli, fieldsWiki, {
      key: "2027-02 February",
      plain: blockB,
      writtenOn: today,
      fields: "counted=1",
    });
    fieldsSurface.failNextPublishAt("before-write");
    const stoppedFieldsOnly = await runSectionWrite(fieldsCli, fieldsWiki, {
      commandIdentity: "fixture-wiki.fixture-block.put",
      operationId: "op-b1-fields-only",
      puts: [
        {
          key: "2027-01 January",
          plain: blockA,
          appearance: { kind: "command", writtenOn: today },
        },
      ],
      fields: { "2027-01 January": "counted=2" },
    });
    expect(
      stoppedFieldsOnly.kind === "committed" &&
        stoppedFieldsOnly.outcome.kind === "unconfirmed",
    ).toBe(true);

    fieldsSurface.editBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-02 February",
      {
        plain: "### 2027-02 February\nHand-edited unrelated block.",
      },
    );

    const otherAfterFieldsOnly = await runSectionWrite(fieldsCli, fieldsWiki, {
      commandIdentity: "fixture-wiki.other.write",
      operationId: "op-b1-after-fields-only",
      puts: [
        {
          key: "2027-03 March",
          plain: "### 2027-03 March\nNew block after fields-only row.",
          appearance: { kind: "command", writtenOn: today },
        },
      ],
      fields: { "2027-03 March": "counted=1" },
    });
    expect(
      otherAfterFieldsOnly.kind === "committed" &&
        otherAfterFieldsOnly.outcome.kind === "written",
    ).toBe(true);
  });

  test("spec X amendment B1: negative control", async () => {
    const chapterKey = "2027-03 March";
    const draftPlain = "### 2027-03 March\nDraft chapter text.";
    const approvedPlain = "### 2027-03 March\nApproved chapter text.";
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true, {
      publication: "atomic-file",
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const ledger = createApprovedTextLedger();

    surface.failNextPublishAt("before-write");
    await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.chapter.draft",
      operationId: "op-b1-neg-draft",
      puts: [
        {
          key: chapterKey,
          plain: draftPlain,
          appearance: { kind: "draft" },
        },
      ],
    });
    surface.failNextPublishAt("after-write");
    await runSectionWrite(cli, wiki, {
      commandIdentity: "fixture-wiki.chapter.approve",
      operationId: "op-b1-neg-approve",
      puts: [
        {
          key: chapterKey,
          plain: approvedPlain,
          appearance: { kind: "approved", folded: true },
        },
      ],
    });
    const observed = await surface.read("person_ada_example", "Fixture blocks");
    expect(observed.kind).toBe("read");
    if (observed.kind !== "read") return;
    ledger.recordObserved(
      "person_ada_example",
      "Fixture blocks",
      observed.note.blocks,
    );

    surface.editBlock("person_ada_example", "Fixture blocks", chapterKey, {
      plain: "### 2027-03 March\nHand-edited chapter text.",
    });

    const copyStateHome = newStateHome();
    cpSync(stateHome, copyStateHome, { recursive: true });
    const copySelection = storeSelectionIn(copyStateHome);
    const db = new Database(copySelection.path);
    try {
      db.query("DELETE FROM pending_publications").run();
    } finally {
      db.close();
    }
    const copyCli = fixtureWiki({
      environment: { XDG_STATE_HOME: copyStateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const write1Again = await runSectionWrite(copyCli, wiki, {
      commandIdentity: "fixture-wiki.chapter.draft",
      operationId: "op-b1-neg-draft-retry",
      puts: [
        {
          key: chapterKey,
          plain: draftPlain,
          appearance: { kind: "draft" },
        },
      ],
    });
    expect(
      write1Again.kind === "committed" &&
        write1Again.outcome.kind === "written",
    ).toBe(true);
    expect(() => ledger.assertAllKeptInStore(copySelection)).toThrow(
      chapterKey,
    );
  });
});
