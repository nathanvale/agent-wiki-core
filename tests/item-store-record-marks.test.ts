import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { missingStoreLayoutProblem } from "../src/shared/item-store/layout.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  expectedStoreFormatVersion,
  writeNewerFormatStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  runFixtureProcess,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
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

const markConstraintSeed = 163_001;

function nextInteger(state: { value: number }): number {
  state.value = (Math.imul(state.value, 1_664_525) + 1_013_904_223) >>> 0;
  return state.value;
}

function copyFixtureStore(fixturePath: string, stateHome: string): string {
  const folder = storeFolderIn(stateHome);
  mkdirSync(folder, { recursive: true });
  const target = storePathIn(stateHome, firstStoreId);
  copyFileSync(fixturePath, target);
  return target;
}

function dropRecordMarksMarkColumn(storePath: string): void {
  const database = new Database(storePath, { create: false, readwrite: true });
  try {
    database.run("DROP TABLE record_marks");
    database.run("CREATE TABLE record_marks (record TEXT PRIMARY KEY)");
  } finally {
    database.close();
  }
}

function generateInvalidRecordMarks(seed: number): readonly string[] {
  const rng = { value: seed };
  const alphabet = "abcdefghijklmnopqrstuvwxyz_-0123456789";
  const values: string[] = [
    "",
    "FILED",
    "UNFILED",
    "filed ",
    " unfiled",
    "waiting",
    "orphan",
    "pending",
  ];
  for (let index = 0; index < 12; index += 1) {
    const length = 1 + (nextInteger(rng) % 12);
    let candidate = "";
    for (let position = 0; position < length; position += 1) {
      candidate += alphabet[nextInteger(rng) % alphabet.length] ?? "x";
    }
    if (candidate !== "filed" && candidate !== "unfiled") {
      values.push(candidate);
    }
  }
  return values;
}

describe(`spec F check 10: format 1 and format 2 fixtures upgrade to format ${String(expectedStoreFormatVersion)}, format ${String(expectedStoreFormatVersion + 1)} is refused, and format ${String(expectedStoreFormatVersion)} layout is enforced`, () => {
  test(`committed format 1 store fixture is read as all filed with bytes unchanged and next push upgrades to format ${String(expectedStoreFormatVersion)} keeping every row`, async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(formatOneFixturePath, stateHome);
    const bytesBeforeRead = readFileSync(storePath);
    const selection = storeSelectionIn(stateHome);

    const before = readItemStore(selection);
    expect(before.kind).toBe("ok");
    if (before.kind !== "ok") return;
    expect(before.value.formatVersion).toBe(1);
    expect(before.value.recordMarks).toEqual({
      person_ada_example: "filed",
    });
    expect(before.value.items.map((item) => item.id)).toEqual([
      "fmt1-msg-1",
      "fmt1-msg-2",
    ]);
    expect(before.value.coverage).toHaveLength(1);
    expect(before.value.receiptCount).toBe(1);
    expect(readFileSync(storePath)).toEqual(bytesBeforeRead);
    expect(readPragmaUserVersion(storePath)).toBe(1);

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("fmt3-after-fmt1")])),
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

    const after = readItemStore(selection);
    expect(after.kind).toBe("ok");
    if (after.kind !== "ok") return;
    expect(after.value.formatVersion).toBe(expectedStoreFormatVersion);
    expect(
      after.value.revisions.slice(0, before.value.revisions.length),
    ).toEqual([...before.value.revisions]);
    expect(after.value.items.map((item) => item.id)).toEqual([
      "fmt1-msg-1",
      "fmt1-msg-2",
      "fmt3-after-fmt1",
    ]);
    expect(after.value.coverage.slice(0, before.value.coverage.length)).toEqual(
      [...before.value.coverage],
    );
    expect(after.value.receipts.slice(0, before.value.receipts.length)).toEqual(
      [...before.value.receipts],
    );
    expect(after.value.recordMarks).toEqual({
      person_ada_example: "filed",
    });
  });

  test(`committed format 2 store fixture is read as all filed with bytes unchanged and next push upgrades to format ${String(expectedStoreFormatVersion)} keeping every row`, async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(formatTwoFixturePath, stateHome);
    const bytesBeforeRead = readFileSync(storePath);
    const selection = storeSelectionIn(stateHome);

    const before = readItemStore(selection);
    expect(before.kind).toBe("ok");
    if (before.kind !== "ok") return;
    expect(before.value.formatVersion).toBe(2);
    expect(before.value.recordMarks).toEqual({
      person_ada_example: "filed",
    });
    expect(before.value.items.map((item) => item.id)).toEqual([
      "fmt1-msg-1",
      "fmt1-msg-2",
    ]);
    expect(before.value.coverage).toHaveLength(1);
    expect(before.value.receiptCount).toBe(1);
    expect(before.value.blockEntries).toHaveLength(1);
    expect(readFileSync(storePath)).toEqual(bytesBeforeRead);
    expect(readPragmaUserVersion(storePath)).toBe(2);

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("fmt3-after-fmt2")])),
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

    const after = readItemStore(selection);
    expect(after.kind).toBe("ok");
    if (after.kind !== "ok") return;
    expect(after.value.formatVersion).toBe(expectedStoreFormatVersion);
    expect(
      after.value.revisions.slice(0, before.value.revisions.length),
    ).toEqual([...before.value.revisions]);
    expect(after.value.items.map((item) => item.id)).toEqual([
      "fmt1-msg-1",
      "fmt1-msg-2",
      "fmt3-after-fmt2",
    ]);
    expect(after.value.coverage.slice(0, before.value.coverage.length)).toEqual(
      [...before.value.coverage],
    );
    expect(after.value.receipts.slice(0, before.value.receipts.length)).toEqual(
      [...before.value.receipts],
    );
    expect(after.value.blockEntries).toEqual(before.value.blockEntries);
    expect(after.value.recordMarks).toEqual({
      person_ada_example: "filed",
    });
  });

  test(
    `store at format ${String(expectedStoreFormatVersion + 1)} (above core format ${String(expectedStoreFormatVersion)}) is refused by push in process and as a real process with repair naming the core pin`,
    async () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const storePath = copyFixtureStore(formatTwoFixturePath, stateHome);
      writeNewerFormatStore(storePath);
      const bytesBeforePush = readFileSync(storePath);

      const inProcess = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch([chatItem("fmt4-blocked")])),
      );
      expect(inProcess.kind).toBe("envelope");
      if (inProcess.kind === "envelope") {
        expect(inProcess.exitCode, inProcess.envelope.message).toBe(3);
        expect(inProcess.envelope.result.transactionState).toBe("unchanged");
        expect(inProcess.envelope.message).toContain("core pin");
        expect(inProcess.envelope.message).toContain("Repair:");
      }

      const realProcess = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, chatBatch([chatItem("fmt4-blocked-real")])),
        "--json",
      ]);
      expect(
        realProcess.exitCode,
        `${realProcess.stderr}${realProcess.stdout}`,
      ).toBe(3);
      const envelope = parseProcessEnvelope(realProcess);
      expect(envelope["result"]).toMatchObject({
        outcome: "refused",
        transactionState: "unchanged",
      });
      expect(String(envelope["message"])).toContain("core pin");
      expect(String(envelope["message"])).toContain("Repair:");
      expect(readFileSync(storePath)).toEqual(bytesBeforePush);
    },
    testTimeoutForCommands(4),
  );

  test(
    `format ${String(expectedStoreFormatVersion)} store passes layout check and a format ${String(expectedStoreFormatVersion)} store missing record_marks.mark is refused before write with no unfinished push`,
    () => {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const seed = runFixtureProcess(
        stateHome,
        pushArguments(wiki, chatBatch([chatItem("fmt3-layout-seed")])),
      );
      expect(seed.exitCode, seed.stderr).toBe(0);
      const storePath = storePathIn(stateHome, firstStoreId);
      expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

      const cleanDatabase = new Database(storePath, { readonly: true });
      try {
        expect(
          missingStoreLayoutProblem(cleanDatabase, expectedStoreFormatVersion),
        ).toBeNull();
      } finally {
        cleanDatabase.close();
      }

      dropRecordMarksMarkColumn(storePath);

      const refused = runFixtureProcess(stateHome, [
        ...pushArguments(wiki, chatBatch([chatItem("fmt3-layout-after-drop")])),
        "--json",
      ]);
      expect(refused.exitCode, `${refused.stderr}${refused.stdout}`).toBe(3);
      const envelope = parseProcessEnvelope(refused);
      expect(envelope["result"]).toMatchObject({
        causeCode: "DOMAIN_PRECONDITION_UNMET",
        outcome: "refused",
        transactionState: "unchanged",
      });
      expect(String(envelope["message"])).toMatch(
        /missing required column "mark"/i,
      );
      expect(String(envelope["message"])).toContain("Repair:");

      const report = runFixtureProcess(stateHome, [
        "state",
        "report",
        "--json",
      ]);
      expect(report.exitCode, `${report.stderr}${report.stdout}`).toBe(0);
      const reportResult = readObject(
        parseProcessEnvelope(report)["result"],
        "result",
        (record) => record,
      );
      expect(reportResult["data"]).toMatchObject({ unfinished: [] });
    },
    testTimeoutForCommands(4),
  );

  test(`generated mark constraint class (seed ${String(markConstraintSeed)}): format ${String(expectedStoreFormatVersion)} record_marks accepts filed and unfiled and refuses every invalid mark`, async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const seeded = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, chatBatch([chatItem("fmt3-constraint-seed")])),
    );
    expect(seeded).toMatchObject({ kind: "envelope", exitCode: 0 });
    const storePath = storePathIn(stateHome, firstStoreId);
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

    const database = new Database(storePath, {
      create: false,
      readwrite: true,
    });
    try {
      database
        .query("INSERT INTO record_marks (record, mark) VALUES (?, ?)")
        .run("person_waiting_example", "unfiled");
      const stored = database
        .query<{ record: string; mark: string }, [string]>(
          "SELECT record, mark FROM record_marks WHERE record = ?",
        )
        .get("person_waiting_example");
      expect(stored).toEqual({
        record: "person_waiting_example",
        mark: "unfiled",
      });

      const invalidMarks = generateInvalidRecordMarks(markConstraintSeed);
      for (const invalidMark of invalidMarks) {
        expect(
          () => {
            database
              .query("INSERT INTO record_marks (record, mark) VALUES (?, ?)")
              .run(`person_invalid_${invalidMark}`, invalidMark);
          },
          `invalid mark ${JSON.stringify(invalidMark)}`,
        ).toThrow(/CHECK constraint failed/i);
      }
    } finally {
      database.close();
    }
  });
});
