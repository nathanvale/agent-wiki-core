import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { readSection } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  ingestionWiki,
  newStateHome,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";

function independentSha256Seal(plain: string): string {
  const hex = createHash("sha256").update(plain, "utf8").digest("hex");
  return `v1:sha256:${hex}`;
}

describe("spec X check 3: block entries in the store and one uninterrupted section write", () => {
  test("fixture-block put writes a command block with no extra line and stores its entry with no text; an approved block keeps its text; unchanged returns unchanged", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const commandPlain = "### 2027-03 March\nMet for coffee at the park.";
    const commandFields = "counted=1;source=chat";
    const firstRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-03 March",
      "--plain",
      commandPlain,
      "--appearance",
      "command",
      "--written-on",
      "2027-03-10",
      "--fields",
      commandFields,
    ]);
    expect(firstRun.kind).toBe("envelope");
    if (firstRun.kind !== "envelope") return;
    expect(firstRun.exitCode, firstRun.envelope.message).toBe(0);
    const firstData = readObject(
      firstRun.envelope.result.data,
      "fixture-block put data",
      (record) => record,
    );
    expect(firstData["outcome"]).toBe("written");

    const surfaceRead = await surface.read(
      "person_ada_example",
      "Fixture blocks",
    );
    expect(surfaceRead.kind).toBe("read");
    if (surfaceRead.kind !== "read") return;
    expect(surfaceRead.note.blocks).toHaveLength(1);
    const writtenBlock = surfaceRead.note.blocks[0];
    expect(writtenBlock?.key).toBe("2027-03 March");
    expect(writtenBlock?.plain).toBe(commandPlain);
    expect(writtenBlock?.appearance).toEqual({
      kind: "callout",
      callout: "command",
      titleNote: "2027-03-10",
      folded: false,
      hasClosingLine: false,
    });

    const afterCommandStore = readItemStore(storeSelectionIn(stateHome));
    expect(afterCommandStore.kind).toBe("ok");
    if (afterCommandStore.kind !== "ok") return;
    expect(afterCommandStore.value.formatVersion).toBe(
      expectedStoreFormatVersion,
    );
    expect(afterCommandStore.value.pendingPublications).toEqual([]);
    expect(afterCommandStore.value.blockEntries).toHaveLength(1);
    const commandEntry = afterCommandStore.value.blockEntries[0];
    expect(commandEntry).toMatchObject({
      recordId: "person_ada_example",
      section: "Fixture blocks",
      blockKey: "2027-03 March",
      version: 1,
      seal: independentSha256Seal(commandPlain),
      fields: commandFields,
      route: "fixture-block put",
      state: "in-note",
      plainText: null,
    });
    expect(commandEntry?.adapterKey).toBe(writtenBlock?.adapterKey ?? null);

    const unchangedRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-03 March",
      "--plain",
      commandPlain,
      "--appearance",
      "command",
      "--written-on",
      "2027-03-10",
      "--fields",
      commandFields,
    ]);
    expect(unchangedRun.kind).toBe("envelope");
    if (unchangedRun.kind !== "envelope") return;
    expect(unchangedRun.exitCode, unchangedRun.envelope.message).toBe(0);
    const unchangedData = readObject(
      unchangedRun.envelope.result.data,
      "unchanged fixture-block put data",
      (record) => record,
    );
    expect(unchangedData["outcome"]).toBe("unchanged");

    const approvedPlain =
      "### 2027-04 April · Spring walk\nApproved chapter text kept in the store.";
    const approvedRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-04 April",
      "--plain",
      approvedPlain,
      "--appearance",
      "approved",
      "--fields",
      "counted=2",
    ]);
    expect(approvedRun.kind).toBe("envelope");
    if (approvedRun.kind !== "envelope") return;
    expect(approvedRun.exitCode, approvedRun.envelope.message).toBe(0);

    const afterApprovedStore = readItemStore(storeSelectionIn(stateHome));
    expect(afterApprovedStore.kind).toBe("ok");
    if (afterApprovedStore.kind !== "ok") return;
    const approvedEntry = afterApprovedStore.value.blockEntries.find(
      (entry) => entry.blockKey === "2027-04 April",
    );
    expect(approvedEntry).toMatchObject({
      recordId: "person_ada_example",
      section: "Fixture blocks",
      blockKey: "2027-04 April",
      version: 1,
      seal: independentSha256Seal(approvedPlain),
      fields: "counted=2",
      route: "fixture-block put",
      state: "in-note",
      plainText: approvedPlain,
    });
  });

  test("readSection joins entries by adapterKey when present, else by blockKey, with leftNote empty and pending null", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surfaceWithKeys = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surfaceWithKeys,
      commandOwnedSections: ["Fixture blocks"],
    });
    const plain = "### 2027-05 May\nOriginal block body.";
    const put = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-05 May",
      "--plain",
      plain,
      "--fields",
      "counted=3",
    ]);
    expect(put).toMatchObject({ kind: "envelope", exitCode: 0 });

    surfaceWithKeys.editBlock(
      "person_ada_example",
      "Fixture blocks",
      "2027-05 May",
      {
        key: "2027-05 May Renamed",
        plain: "### 2027-05 May Renamed\nOriginal block body.",
      },
    );

    const readWithKeys = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readWithKeys.kind).toBe("read");
    if (readWithKeys.kind !== "read") return;
    expect(readWithKeys.section.leftNote).toEqual([]);
    expect(readWithKeys.section.pending).toBeNull();
    expect(
      readWithKeys.section.entries.get("2027-05 May Renamed"),
    ).toMatchObject({
      seal: independentSha256Seal(plain),
      fields: "counted=3",
      route: "fixture-block put",
      version: 1,
    });

    const surfaceWithoutKeys = memoryNoteSurface({
      adapterKeys: false,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: { "Fixture blocks": plain },
        },
      ],
    });
    const cliNoKeys = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surfaceWithoutKeys,
      commandOwnedSections: ["Fixture blocks"],
    });
    const readByBlockKey = await readSection(
      cliNoKeys.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(readByBlockKey.kind).toBe("read");
    if (readByBlockKey.kind !== "read") return;
    expect(readByBlockKey.section.entries.get("2027-05 May")).toMatchObject({
      seal: independentSha256Seal(plain),
      fields: "counted=3",
      route: "fixture-block put",
      version: 1,
    });
  });

  test("readSection does not join one block entry to both a renamed block and a new hand-kept block with the old key", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const originalPlain = "### 2027-03 March\nWritten by command.";
    const put = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-03 March",
      "--plain",
      originalPlain,
      "--fields",
      "counted=1",
    ]);
    expect(put).toMatchObject({ kind: "envelope", exitCode: 0 });

    surface.editBlock("person_ada_example", "Fixture blocks", "2027-03 March", {
      key: "2027-03 March Renamed",
      plain: "### 2027-03 March Renamed\nWritten by command.",
    });
    surface.addBlock("person_ada_example", "Fixture blocks", {
      key: "2027-03 March",
      plain: "### 2027-03 March\nHand-kept replacement block.",
    });

    const read = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    expect(read.section.entries.size).toBe(1);
    expect(read.section.entries.get("2027-03 March Renamed")).toMatchObject({
      seal: independentSha256Seal(originalPlain),
      fields: "counted=1",
      route: "fixture-block put",
      version: 1,
    });
    expect(read.section.entries.get("2027-03 March")).toBeUndefined();
  });

  test("fixture-block put writes blocks keyed constructor, toString, __proto__ and hasOwnProperty without reaching Object.prototype", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
      adapterKeys: true,
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: { "Fixture blocks": [] },
        },
      ],
    });
    const cli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });

    const prototypeKeys = [
      "constructor",
      "toString",
      "__proto__",
      "hasOwnProperty",
    ] as const;

    for (const key of prototypeKeys) {
      const plain = `### ${key}\nBody for ${key}.`;
      const result = await cli.inProcess([
        "fixture-block",
        "put",
        "--wiki",
        wiki,
        "--record",
        "person_ada_example",
        "--key",
        key,
        "--plain",
        plain,
      ]);
      expect(result.kind).toBe("envelope");
      if (result.kind !== "envelope") return;
      expect(result.exitCode, result.envelope.message).toBe(0);
      const data = readObject(
        result.envelope.result.data,
        `fixture-block put data for ${key}`,
        (record) => record,
      );
      expect(data["outcome"]).toBe("written");
    }

    const stored = readItemStore(storeSelectionIn(stateHome));
    expect(stored.kind).toBe("ok");
    if (stored.kind !== "ok") return;
    for (const key of prototypeKeys) {
      const plain = `### ${key}\nBody for ${key}.`;
      const entry = stored.value.blockEntries.find(
        (candidate) => candidate.blockKey === key,
      );
      expect(entry).toMatchObject({
        recordId: "person_ada_example",
        section: "Fixture blocks",
        blockKey: key,
        version: 1,
        seal: independentSha256Seal(plain),
        fields: "",
        route: "fixture-block put",
        state: "in-note",
        plainText: null,
      });
    }
  });
});
