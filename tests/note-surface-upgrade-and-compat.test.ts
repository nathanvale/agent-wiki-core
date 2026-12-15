import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sectionAccessFor } from "agent-wiki-core/commands";
import type { WikiCoreOptions } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { intentKeyFor, readSection } from "agent-wiki-core/notes";
import type { SectionEditEntry } from "agent-wiki-core/notes";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { readFamilyCheckRun, runCoreCli } from "./support/family-wiki.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { readObject, readString } from "./support/json.ts";
import { testFolder } from "./support/test-folder.ts";
import { root } from "./support/wiki.ts";

const formatOneFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-1-store",
  `${firstStoreId}.sqlite`,
);
const personNoteWikiRoot = join(root, "tests/fixtures/person-note-wiki");
const secondWikiRoot = join(root, "tests/fixtures/second-wiki");

function independentSha256Seal(plain: string): string {
  const hex = createHash("sha256").update(plain, "utf8").digest("hex");
  return `v1:sha256:${hex}`;
}

describe("spec X check 9: ingestion off and family check unchanged without noteSurface", () => {
  test("with ingestion off, fixture-block put is not mounted and readSection carries no block entry", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
      records: [
        {
          recordId: "person_ada_example",
          family: "person",
          title: "Ada Example",
          sections: { "Fixture blocks": [] },
        },
      ],
    });

    const cliWithIngestion = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    });
    const seeded = await cliWithIngestion.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-03 March",
      "--plain",
      "### 2027-03 March\nExisting block.",
      "--fields",
      "counted=1",
    ]);
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });

    const cliWithoutIngestion = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: false,
    });
    const missingRoute = await cliWithoutIngestion.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-03 March",
      "--plain",
      "### 2027-03 March\nExisting block.",
    ]);
    expect(missingRoute.kind).toBe("envelope");
    if (missingRoute.kind === "envelope") {
      expect(missingRoute.exitCode, missingRoute.envelope.message).toBe(2);
      expect(missingRoute.envelope.result.causeCode).toBe(
        "USAGE_UNKNOWN_COMMAND",
      );
    }

    const noIngestionOptions: WikiCoreOptions = {
      repoRoot: root,
      environment: { XDG_STATE_HOME: stateHome },
      noteSurface: () => surface,
      commandOwnedSections: ["Fixture blocks"],
    };
    const access = sectionAccessFor(noIngestionOptions, wiki);
    const read = await readSection(
      access,
      "person_ada_example",
      "Fixture blocks",
    );
    expect(read.kind).toBe("read");
    if (read.kind !== "read") return;
    expect(read.section.entries.size).toBe(0);
    expect(read.section.leftNote).toEqual([]);
    expect(read.section.pending).toBeNull();
  });

  test("with no noteSurface option, family check gives the same result on core fixture wikis with a store present and with none", async () => {
    const fixtureWikis = [
      { name: "person-note-wiki", source: personNoteWikiRoot, notes: 4 },
      { name: "second-wiki", source: secondWikiRoot, notes: 8 },
    ] as const;

    for (const fixture of fixtureWikis) {
      const withoutStore = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", fixture.source]),
      );
      expect(withoutStore.exitCode, withoutStore.message).toBe(0);
      expect(withoutStore.notes).toBe(fixture.notes);
      expect(withoutStore.findings).toEqual([]);

      const wikiCopy = testFolder(`check9-${fixture.name}-`);
      cpSync(fixture.source, wikiCopy, { recursive: true });
      writeFileSync(
        join(wikiCopy, "item-store-id.json"),
        `${JSON.stringify({ version: 1, storeId: firstStoreId }, null, 2)}\n`,
      );
      const stateHome = newStateHome();
      const targetStorePath = storePathIn(stateHome, firstStoreId);
      mkdirSync(join(stateHome, "fixture-wiki", "item-store"), {
        recursive: true,
      });
      copyFileSync(formatOneFixturePath, targetStorePath);

      const coreWithStore = readFamilyCheckRun(
        runCoreCli(["family", "check", "--wiki", wikiCopy]),
      );
      expect(coreWithStore).toEqual(withoutStore);

      const cliWithStore = fixtureWiki({
        environment: { XDG_STATE_HOME: stateHome },
        ingestion: true,
      });
      const fixtureCheck = await cliWithStore.inProcess([
        "family",
        "check",
        "--wiki",
        wikiCopy,
      ]);
      expect(fixtureCheck.kind).toBe("envelope");
      if (fixtureCheck.kind !== "envelope") return;
      expect(fixtureCheck.exitCode, fixtureCheck.envelope.message).toBe(0);
      const fixtureData = readObject(
        fixtureCheck.envelope.result.data,
        "fixture family check data",
        (record) => record,
      );
      expect(fixtureData["notes"]).toBe(withoutStore.notes);
      expect(fixtureData["findings"]).toEqual([
        {
          path: "wiki/",
          check: "item-store",
          kind: "orphaned-items",
          detail:
            'Record "person_ada_example" has 2 orphaned items and no filed note of an enabled family. Repair: file a note with that record ID again, or erase the record\'s items with ingestion-batch push --wiki <root> --erase.',
        },
      ]);
    }
  });
});

describe("spec X check 10: format 1 upgrade on first write, read stays format 1, and intentKeyFor stability", () => {
  test("committed format 1 store fixture stays format 1 on read and upgrades to format 2 on first fixture-block put with every row kept", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const targetStorePath = storePathIn(stateHome, firstStoreId);
    mkdirSync(join(stateHome, "fixture-wiki", "item-store"), {
      recursive: true,
    });
    copyFileSync(formatOneFixturePath, targetStorePath);

    const selection = storeSelectionIn(stateHome);
    const beforeRead = readItemStore(selection);
    expect(beforeRead.kind).toBe("ok");
    if (beforeRead.kind !== "ok") return;
    expect(beforeRead.value.formatVersion).toBe(1);
    expect(beforeRead.value.items.map((item) => item.id)).toEqual([
      "fmt1-msg-1",
      "fmt1-msg-2",
    ]);
    expect(beforeRead.value.coverage).toHaveLength(1);
    expect(beforeRead.value.recordMarks).toEqual({
      person_ada_example: "filed",
    });
    expect(beforeRead.value.receiptCount).toBe(1);
    expect(beforeRead.value.blockEntries).toEqual([]);

    const surface = memoryNoteSurface({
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

    const sectionReadBeforeWrite = await readSection(
      cli.sectionAccessFor(wiki),
      "person_ada_example",
      "Fixture blocks",
    );
    expect(sectionReadBeforeWrite.kind).toBe("read");
    const afterReadOnly = readItemStore(selection);
    expect(afterReadOnly.kind).toBe("ok");
    if (afterReadOnly.kind === "ok") {
      expect(afterReadOnly.value.formatVersion).toBe(1);
    }

    const plain = "### 2027-06 June\nFirst write upgrades format 1 to 2.";
    const writeRun = await cli.inProcess([
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-06 June",
      "--plain",
      plain,
      "--fields",
      "counted=4",
    ]);
    expect(writeRun.kind).toBe("envelope");
    if (writeRun.kind !== "envelope") return;
    expect(writeRun.exitCode, writeRun.envelope.message).toBe(0);

    const afterWrite = readItemStore(selection);
    expect(afterWrite.kind).toBe("ok");
    if (afterWrite.kind !== "ok") return;
    expect(afterWrite.value.formatVersion).toBe(expectedStoreFormatVersion);
    expect(afterWrite.value.revisions).toEqual(beforeRead.value.revisions);
    expect(afterWrite.value.coverage).toEqual(beforeRead.value.coverage);
    expect(afterWrite.value.recordMarks).toEqual(beforeRead.value.recordMarks);
    expect(afterWrite.value.receipts).toEqual(beforeRead.value.receipts);
    expect(afterWrite.value.items).toEqual(beforeRead.value.items);
    expect(afterWrite.value.blockEntries).toHaveLength(1);
    expect(afterWrite.value.blockEntries[0]).toMatchObject({
      recordId: "person_ada_example",
      section: "Fixture blocks",
      blockKey: "2027-06 June",
      version: 1,
      seal: independentSha256Seal(plain),
      fields: "counted=4",
    });
  });

  test("intentKeyFor is stable across operation IDs and changes on a one-byte change to a put block, its fields, or one header field", async () => {
    const baseEdit: readonly SectionEditEntry[] = [
      {
        kind: "put",
        block: {
          key: "2027-06 June",
          plain: "### 2027-06 June\nHello world.",
          appearance: { kind: "command", writtenOn: "2027-06-01" },
        },
      },
    ];
    const baseFields = { "2027-06 June": "counted=1" };
    const baseHeaders = [{ name: "status", value: "active" }] as const;

    const firstKey = intentKeyFor(
      "fixture-wiki.fixture-block.put",
      "person_ada_example",
      "Fixture blocks",
      baseEdit,
      baseFields,
      baseHeaders,
    );
    const secondKey = intentKeyFor(
      "fixture-wiki.fixture-block.put",
      "person_ada_example",
      "Fixture blocks",
      baseEdit,
      baseFields,
      baseHeaders,
    );
    expect(firstKey).toBe(secondKey);

    const changedBlockKey = intentKeyFor(
      "fixture-wiki.fixture-block.put",
      "person_ada_example",
      "Fixture blocks",
      [
        {
          kind: "put",
          block: {
            key: "2027-06 June",
            plain: "### 2027-06 June\nHello world!",
            appearance: { kind: "command", writtenOn: "2027-06-01" },
          },
        },
      ],
      baseFields,
      baseHeaders,
    );
    expect(changedBlockKey).not.toBe(firstKey);

    const changedFieldsKey = intentKeyFor(
      "fixture-wiki.fixture-block.put",
      "person_ada_example",
      "Fixture blocks",
      baseEdit,
      { "2027-06 June": "counted=2" },
      baseHeaders,
    );
    expect(changedFieldsKey).not.toBe(firstKey);

    const changedHeaderKey = intentKeyFor(
      "fixture-wiki.fixture-block.put",
      "person_ada_example",
      "Fixture blocks",
      baseEdit,
      baseFields,
      [{ name: "status", value: "activf" }],
    );
    expect(changedHeaderKey).not.toBe(firstKey);

    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const surface = memoryNoteSurface({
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
    const args = [
      "fixture-block",
      "put",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
      "--key",
      "2027-06 June",
      "--plain",
      "### 2027-06 June\nHello world.",
      "--written-on",
      "2027-06-01",
      "--fields",
      "counted=1",
    ];
    const runOne = await cli.inProcess(args);
    const runTwo = await cli.inProcess(args);
    expect(runOne.kind).toBe("envelope");
    expect(runTwo.kind).toBe("envelope");
    if (runOne.kind !== "envelope" || runTwo.kind !== "envelope") return;
    expect(runOne.exitCode, runOne.envelope.message).toBe(0);
    expect(runTwo.exitCode, runTwo.envelope.message).toBe(0);
    const keyOne = readString(
      readObject(runOne.envelope.result.data, "run1", (r) => r)["intentKey"],
      "intentKey",
    );
    const keyTwo = readString(
      readObject(runTwo.envelope.result.data, "run2", (r) => r)["intentKey"],
      "intentKey",
    );
    expect(keyOne).toBe(keyTwo);
  });
});
