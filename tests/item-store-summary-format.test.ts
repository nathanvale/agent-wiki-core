import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { readObject } from "./support/json.ts";
import { root, testTimeoutForCommands } from "./support/wiki.ts";

const formatOneFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-1-store",
  `${firstStoreId}.sqlite`,
);

const formatTwoFixturePath = join(
  root,
  "tests/fixtures/ingestion/format-2-store",
  `${firstStoreId}.sqlite`,
);

function copyFixtureStore(fixturePath: string, stateHome: string): string {
  const folder = storeFolderIn(stateHome);
  mkdirSync(folder, { recursive: true });
  const target = storePathIn(stateHome, firstStoreId);
  copyFileSync(fixturePath, target);
  return target;
}

function writeNewerFormatStore(storePath: string, version: number): void {
  const database = new Database(storePath, { create: true, readwrite: true });
  try {
    database.run(`PRAGMA user_version = ${String(version)}`);
  } finally {
    database.close();
  }
}

describe("spec F check 10: item-store summary reads format 1/2 stores and refuses newer store format", () => {
  test("committed format 1 and format 2 stores are summarized as filed with zero bytes changed", async () => {
    const fixtures = [
      { label: "format 1", path: formatOneFixturePath, expectedVersion: 1 },
      { label: "format 2", path: formatTwoFixturePath, expectedVersion: 2 },
    ] as const;

    for (const fixture of fixtures) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki({ notes: {} });
      const storePath = copyFixtureStore(fixture.path, stateHome);
      const bytesBefore = readFileSync(storePath);

      const outcome = await runFixtureInProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
      ]);
      expect(outcome.kind, fixture.label).toBe("envelope");
      if (outcome.kind !== "envelope") continue;
      expect(outcome.envelope.result.causeCode, fixture.label).toBe(
        "SUCCESS_UNCHANGED",
      );
      const data = readObject(
        outcome.envelope.result.data,
        "summary.data",
        (record) => record,
      );
      expect(data["formatVersion"], fixture.label).toBe(
        fixture.expectedVersion,
      );
      expect(data["orphaned"], fixture.label).toEqual([
        { record: "person_ada_example", itemCount: 2 },
      ]);
      expect(data["waiting"], fixture.label).toEqual([]);
      expect(readFileSync(storePath), fixture.label).toEqual(bytesBefore);
    }
  });

  test(
    "store above this core's format version is refused by item-store summary with repair naming the core pin",
    async () => {
      for (const newerVersion of [4, 7, 99]) {
        const stateHome = newStateHome();
        const wiki = ingestionWiki();
        mkdirSync(storeFolderIn(stateHome), { recursive: true });
        writeNewerFormatStore(storePathIn(stateHome), newerVersion);

        const outcome = await runFixtureInProcess(stateHome, [
          "item-store",
          "summary",
          "--wiki",
          wiki,
        ]);
        expect(outcome.kind).toBe("envelope");
        if (outcome.kind !== "envelope") continue;
        expect(outcome.envelope.result.causeCode).toBe(
          "DOMAIN_PRECONDITION_UNMET",
        );
        expect(outcome.envelope.result.data).toBeNull();
        expect(outcome.envelope.message).toContain("Repair:");
        expect(outcome.envelope.message).toMatch(/core pin/i);
        expect(outcome.envelope.message).toContain(String(newerVersion));
      }

      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      mkdirSync(storeFolderIn(stateHome), { recursive: true });
      writeNewerFormatStore(storePathIn(stateHome), 4);
      const run = runFixtureProcess(stateHome, [
        "item-store",
        "summary",
        "--wiki",
        wiki,
        "--json",
      ]);
      expect(run.exitCode).toBe(3);
      const envelope = parseProcessEnvelope(run);
      expect(envelope["message"]).toMatch(/Repair:.*core pin/i);
    },
    testTimeoutForCommands(1),
  );
});
