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
  currentUtcDay,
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
    const today = currentUtcDay();

    const commandV1 = "### 2027-03 March\nFirst command version.";
    const commandV2 = "### 2027-03 March\nSecond command version.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: commandV1,
      appearance: "command",
      writtenOn: today,
      fields: "counted=1",
    });
    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain: commandV2,
      appearance: "command",
      writtenOn: today,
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
      writtenOn: today,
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
    expect(checkRun.exitCode).toBe(0);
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
    const today = currentUtcDay();
    const plain = "### 2027-03 March\nStable block body.";

    await putFixtureBlock(cli, wiki, {
      key: "2027-03 March",
      plain,
      appearance: "command",
      writtenOn: today,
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
      writtenOn: today,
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
    expect(checkRun.exitCode).toBe(0);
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
    const today = currentUtcDay();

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
    expect(cleanCheck.exitCode).toBe(0);
    expect(readFamilyCheckFindings(cleanCheck.envelope.result.data)).toEqual(
      [],
    );

    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: "### 2027-04 April\nNext month block.",
      appearance: "command",
      writtenOn: today,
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
    expect(afterLeaveCheck.exitCode).toBe(0);
    expect(
      readFamilyCheckFindings(afterLeaveCheck.envelope.result.data),
    ).toEqual([]);
  });

  test("carried PR 173 fix: deleting an approved block, recreating it as a command block with a new adapter key, retitling it and putting the new key keeps a latest left-note entry with approved text and reports no seal-missing", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = surfaceForSinglePerson(true);
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const today = currentUtcDay();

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
      writtenOn: today,
      fields: "counted=2",
    });

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      key: "2027-04 April",
      plain: "### 2027-04 April\nRecreated command block.",
    });

    const aprilPlain = "### 2027-04 April\nUpdated April block.";
    await putFixtureBlock(cli, wiki, {
      key: "2027-04 April",
      plain: aprilPlain,
      appearance: "command",
      writtenOn: today,
      fields: "counted=3",
    });

    const store = readItemStore(storeSelectionIn(stateHome));
    expect(store.kind).toBe("ok");
    if (store.kind !== "ok") return;

    const displacedEntries = store.value.blockEntries.filter(
      (entry) => entry.blockKey === "2027-03 March",
    );
    expect(displacedEntries).toHaveLength(1);
    expect(displacedEntries[0]).toMatchObject({
      blockKey: "2027-03 March",
      version: 1,
      state: "left-note",
      adapterKey: null,
      plainText: approvedPlain,
    });

    const aprilEntries = store.value.blockEntries.filter(
      (entry) => entry.blockKey === "2027-04 April",
    );
    expect(aprilEntries).toHaveLength(1);
    expect(aprilEntries[0]).toMatchObject({
      blockKey: "2027-04 April",
      version: 1,
      seal: independentSha256Seal(aprilPlain),
      state: "in-note",
    });

    const read = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    expect(read.section.leftNote).toHaveLength(1);
    expect(read.section.leftNote[0]).toMatchObject({
      key: "2027-03 March",
      entry: {
        seal: independentSha256Seal(approvedPlain),
        fields: "counted=1",
        version: 1,
      },
    });

    const checkRun = await cli.inProcess(["family", "check", "--wiki", wiki]);
    expect(checkRun.kind).toBe("envelope");
    if (checkRun.kind !== "envelope") return;
    expect(checkRun.exitCode).toBe(0);
    expect(readFamilyCheckFindings(checkRun.envelope.result.data)).toEqual([]);
  });
});
