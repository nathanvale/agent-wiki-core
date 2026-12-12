import { describe, expect, test } from "bun:test";
import { readSection } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import {
  fixedTestDay,
  independentSha256Seal,
  putFixtureBlock,
  readFamilyCheckFindings,
  surfaceForSinglePerson,
} from "./support/seal-check.ts";

describe("spec X check 6: block versions, approved text and blocks that left the note", () => {
  test("second command write replaces version 1 with version 2 and leaving it out removes its entry; second approved write keeps both versions and leaving it out marks it left-note, lists it in leftNote and reports no seal-missing", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const commandV1 = "### 2027-03 March\nFirst command version.";
    const commandV2 = "### 2027-03 March\nSecond command version.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: commandV1,
      appearance: "command",
      writtenOn: fixedTestDay,
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: commandV2,
      appearance: "command",
      writtenOn: fixedTestDay,
      fields: "counted=2",
    });

    const approvedV1 =
      "### 2027-04 April · First walk\nFirst approved chapter text.";
    const approvedV2 =
      "### 2027-04 April · Second walk\nSecond approved chapter text.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: approvedV1,
      appearance: "approved",
      fields: "counted=3",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: approvedV2,
      appearance: "approved",
      fields: "counted=4",
    });

    const afterSecondWrites = readItemStore(storeSelectionIn(stateHome));
    expect(afterSecondWrites.kind).toBe("ok");
    if (afterSecondWrites.kind !== "ok") return;

    const commandEntries = afterSecondWrites.value.blockEntries.filter(
      (entry) => entry.blockKey === "2027-03 March",
    );
    expect(commandEntries).toHaveLength(1);
    expect(commandEntries[0]).toMatchObject({
      blockKey: "2027-03 March",
      version: 2,
      seal: independentSha256Seal(commandV2),
      fields: "counted=2",
      state: "in-note",
      plainText: null,
    });

    const approvedEntries = afterSecondWrites.value.blockEntries.filter(
      (entry) => entry.blockKey === "2027-04 April",
    );
    expect(approvedEntries).toHaveLength(2);
    expect(approvedEntries[0]).toMatchObject({
      blockKey: "2027-04 April",
      version: 1,
      seal: independentSha256Seal(approvedV1),
      fields: "counted=3",
      state: "in-note",
      plainText: approvedV1,
    });
    expect(approvedEntries[1]).toMatchObject({
      blockKey: "2027-04 April",
      version: 2,
      seal: independentSha256Seal(approvedV2),
      fields: "counted=4",
      state: "in-note",
      plainText: approvedV2,
    });

    const keeperPlain = "### 2027-05 May\nKept block in section.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-05 May",
      plain: keeperPlain,
      appearance: "command",
      writtenOn: fixedTestDay,
      fields: "counted=5",
      omit: ["2027-03 March", "2027-04 April"],
    });

    const afterLeaveOut = readItemStore(storeSelectionIn(stateHome));
    expect(afterLeaveOut.kind).toBe("ok");
    if (afterLeaveOut.kind !== "ok") return;

    expect(
      afterLeaveOut.value.blockEntries.filter(
        (entry) => entry.blockKey === "2027-03 March",
      ),
    ).toEqual([]);

    const leftApprovedEntries = afterLeaveOut.value.blockEntries.filter(
      (entry) => entry.blockKey === "2027-04 April",
    );
    expect(leftApprovedEntries).toHaveLength(2);
    expect(leftApprovedEntries[0]).toMatchObject({
      version: 1,
      state: "left-note",
      adapterKey: null,
      plainText: approvedV1,
    });
    expect(leftApprovedEntries[1]).toMatchObject({
      version: 2,
      state: "left-note",
      adapterKey: null,
      plainText: approvedV2,
    });

    const read = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    expect([...read.section.entries.keys()]).toEqual(["2027-05 May"]);
    expect(read.section.leftNote).toHaveLength(1);
    expect(read.section.leftNote[0]).toMatchObject({
      key: "2027-04 April",
      entry: {
        seal: independentSha256Seal(approvedV2),
        fields: "counted=4",
        route: "fixture-block put",
        version: 2,
      },
    });

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual([]);
  });

  test("a put equal to the entry in force writes the surface and leaves the entry and its version alone, updating adapterKey when recreated", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const plain = "### 2027-03 March\nStable block body.";

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain,
      appearance: "command",
      writtenOn: fixedTestDay,
      fields: "counted=1",
    });

    const beforeStore = readItemStore(storeSelectionIn(stateHome));
    expect(beforeStore.kind).toBe("ok");
    if (beforeStore.kind !== "ok") return;
    const initialEntry = beforeStore.value.blockEntries[0];
    expect(initialEntry?.version).toBe(1);

    surface.deleteBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-03 March",
    );

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain,
      appearance: "command",
      writtenOn: fixedTestDay,
      writtenAt: `${fixedTestDay}T12:00:00.000Z`,
      fields: "counted=1",
    });

    const afterStore = readItemStore(storeSelectionIn(stateHome));
    expect(afterStore.kind).toBe("ok");
    if (afterStore.kind !== "ok") return;
    expect(afterStore.value.blockEntries).toHaveLength(1);
    const restoredEntry = afterStore.value.blockEntries[0];
    expect(restoredEntry?.version).toBe(1);
    expect(restoredEntry?.writtenAt).toBe(initialEntry?.writtenAt);
    expect(restoredEntry?.operationId).toBe(initialEntry?.operationId);
    const afterSurface = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(afterSurface.kind).toBe("read");
    if (afterSurface.kind !== "read") return;
    const recreatedAdapterKey = afterSurface.note.blocks[0]?.adapterKey;
    expect(recreatedAdapterKey).not.toBeNull();
    expect(recreatedAdapterKey).not.toBe(initialEntry?.adapterKey);
    expect(restoredEntry?.adapterKey).toBe(recreatedAdapterKey ?? null);

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      key: "2027-03 March Renamed",
      plain: "### 2027-03 March Renamed\nStable block body.",
    });

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode, checkRun.envelope.message).toBe(0);
    const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
    expect(findings).toHaveLength(1);
    expect(findings[0]?.check).toBe("seal");
    expect(findings[0]?.kind).toBe("seal-broken");
  });

  test("a block put as draft then as approved under the same key with a new moment title is one block at version 2 with text, no draft version kept and no seal-missing", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const draftPlain = "### 2027-03 March · Working title\nDraft chapter text.";
    const approvedPlain =
      "### 2027-03 March · The third anniversary\nApproved chapter text.";

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: draftPlain,
      appearance: "draft",
      fields: "counted=2",
    });

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: approvedPlain,
      appearance: "approved",
      fields: "counted=2;approved=owner",
    });

    const surfaceRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(surfaceRead.kind).toBe("read");
    if (surfaceRead.kind !== "read") return;
    expect(surfaceRead.note.blocks).toHaveLength(1);
    expect(surfaceRead.note.blocks[0]?.key).toBe("2027-03 March");
    expect(surfaceRead.note.blocks[0]?.plain).toBe(approvedPlain);

    const storeAfterApprove = readItemStore(storeSelectionIn(stateHome));
    expect(storeAfterApprove.kind).toBe("ok");
    if (storeAfterApprove.kind !== "ok") return;
    expect(storeAfterApprove.value.blockEntries).toHaveLength(1);
    expect(storeAfterApprove.value.blockEntries[0]).toMatchObject({
      blockKey: "2027-03 March",
      version: 2,
      seal: independentSha256Seal(approvedPlain),
      fields: "counted=2;approved=owner",
      state: "in-note",
      plainText: approvedPlain,
    });

    const cleanCheck = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(cleanCheck.kind).toBe("envelope");
    if (cleanCheck.kind !== "envelope") return;
    expect(cleanCheck.exitCode, cleanCheck.envelope.message).toBe(0);
    expect(readFamilyCheckFindings(cleanCheck.envelope.result.data)).toEqual(
      [],
    );

    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: "### 2027-04 April\nNext month block.",
      appearance: "command",
      writtenOn: fixedTestDay,
      fields: "counted=1",
      omit: ["2027-03 March"],
    });

    const readAfterLeave = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readAfterLeave.kind).toBe("read");
    if (readAfterLeave.kind !== "read") return;
    expect(readAfterLeave.section.leftNote).toHaveLength(1);
    expect(readAfterLeave.section.leftNote[0]).toMatchObject({
      key: "2027-03 March",
      entry: {
        seal: independentSha256Seal(approvedPlain),
        fields: "counted=2;approved=owner",
        version: 2,
      },
    });

    const afterLeaveCheck = await cli.inProcess([
      "family",
      "check",
      "--wiki",
      wiki,
    ]);
    expect(afterLeaveCheck.kind).toBe("envelope");
    if (afterLeaveCheck.kind !== "envelope") return;
    expect(afterLeaveCheck.exitCode, afterLeaveCheck.envelope.message).toBe(0);
    expect(
      readFamilyCheckFindings(afterLeaveCheck.envelope.result.data),
    ).toEqual([]);
  });

  test("carried PR 173 fix, as amended by #183: an approved block the owner deletes keeps its text in its entry, reads as seal-missing, and a put of its key is refused naming it", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const approvedPlain =
      "### 2027-03 March · Original chapter\nApproved text that must not be lost.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: approvedPlain,
      appearance: "approved",
      fields: "counted=1",
    });

    surface.deleteBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-03 March",
    );

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: "### 2027-03 March\nRecreated command block.",
      appearance: "command",
      writtenOn: fixedTestDay,
      fields: "counted=2",
      refusedKey: "2027-03 March",
    });

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;
    expect(store.value.blockEntries).toHaveLength(1);
    expect(store.value.blockEntries[0]).toMatchObject({
      blockKey: "2027-03 March",
      version: 1,
      state: "in-note",
      plainText: approvedPlain,
    });

    const read = await surface.read("person_ada_example", "Fixture blocks");
    expect(read.kind === "read" ? read.note.blocks : null).toEqual([]);

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    const findings = readFamilyCheckFindings(checkRun.envelope.result.data);
    expect(findings.map((finding) => finding.kind)).toEqual(["seal-missing"]);
    expect(findings[0]?.detail).toContain("Put back what the command wrote.");
    expect(findings[0]?.detail).not.toContain("fixture-block put");
    expect(
      (findings[0]?.detail.split("\n")[0] ?? "").length,
    ).toBeLessThanOrEqual(120);
  });
});
