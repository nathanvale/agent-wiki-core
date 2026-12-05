import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { readRecordMarks } from "../src/shared/item-store/read.ts";
import type {
  RecordMark,
  RecordMarksOutcome,
  StoredRecordMark,
} from "../src/shared/item-store/read.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  pushArguments,
  runFixtureInProcess,
  secondStoreId,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { root } from "./support/wiki.ts";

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

const recordMarksClassSeed = 163_002;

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

function readPragmaUserVersion(storePath: string): number {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ user_version: number }, []>("PRAGMA user_version")
      .get();
    return row?.user_version ?? -1;
  } finally {
    database.close();
  }
}

describe("spec F check 10: readRecordMarks outcomes, current item revision counts and byte-unchanged reads", () => {
  test("reads committed format 1 and format 2 fixtures as filed with exact item counts and zero bytes changed", () => {
    const fixtures = [
      { label: "format 1", path: formatOneFixturePath, expectedVersion: 1 },
      { label: "format 2", path: formatTwoFixturePath, expectedVersion: 2 },
    ] as const;

    for (const fixture of fixtures) {
      const stateHome = newStateHome();
      const storePath = copyFixtureStore(fixture.path, stateHome);
      const bytesBefore = readFileSync(storePath);

      const outcome: RecordMarksOutcome = readRecordMarks(
        storeSelectionIn(stateHome),
      );
      expect(outcome, fixture.label).toEqual({
        kind: "marks",
        marks: [{ record: "person_ada_example", mark: "filed", itemCount: 2 }],
      });
      expect(readFileSync(storePath), fixture.label).toEqual(bytesBefore);
      expect(readPragmaUserVersion(storePath), fixture.label).toBe(
        fixture.expectedVersion,
      );
    }
  });

  test("returns marks with current item revision counts for filed, unfiled, revised, moved and zero-item records without changing any byte", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/ada-example.md": personNote("person_ada_example", "Ada"),
        "wiki/people/bea-example.md": personNote("person_bea_example", "Bea"),
        "wiki/people/empty-example.md": personNote(
          "person_empty_example",
          "Empty",
        ),
      },
    });

    const firstPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [
            chatItem("rev-item", {
              record: "person_ada_example",
              channel: "direct",
            }),
            chatItem("moving-item", {
              record: "person_ada_example",
              channel: "direct",
            }),
            chatItem("ada-only", { record: "person_ada_example" }),
          ],
          {
            records: [
              "person_ada_example",
              "person_bea_example",
              "person_empty_example",
            ],
          },
        ),
      ),
    );
    expect(firstPush.kind === "envelope" && firstPush.exitCode === 0).toBe(
      true,
    );

    const secondPush = await runFixtureInProcess(
      stateHome,
      pushArguments(
        wiki,
        chatBatch(
          [
            chatItem("rev-item", {
              record: "person_ada_example",
              channel: "group",
            }),
            chatItem("moving-item", {
              record: "person_bea_example",
              channel: "group",
            }),
          ],
          {
            records: ["person_ada_example", "person_bea_example"],
          },
        ),
      ),
    );
    expect(secondPush.kind === "envelope" && secondPush.exitCode === 0).toBe(
      true,
    );

    const storePath = storePathIn(stateHome, firstStoreId);
    const database = new Database(storePath, {
      create: false,
      readwrite: true,
    });
    try {
      database
        .query("INSERT INTO record_marks (record, mark) VALUES (?, ?)")
        .run("person_waiting_example", "unfiled");
      database
        .query(
          "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES ((SELECT COALESCE(MAX(arrival), 0) + 1 FROM revisions), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        )
        .run(
          "chat",
          "waiting-msg-1",
          "fp-waiting-1",
          "message",
          "person_waiting_example",
          "chat:waiting-msg-1",
          "2026-11-05T10:00:00Z",
          1_793_872_800_000,
          "direct",
          null,
          null,
          null,
          "2026-11-05T10:01:00Z",
          "op-waiting",
        );
    } finally {
      database.close();
    }

    const bytesBefore = readFileSync(storePath);
    const outcome = readRecordMarks(storeSelectionIn(stateHome));
    const expected: readonly StoredRecordMark[] = [
      { record: "person_ada_example", mark: "filed", itemCount: 2 },
      { record: "person_bea_example", mark: "filed", itemCount: 1 },
      { record: "person_empty_example", mark: "filed", itemCount: 0 },
      { record: "person_waiting_example", mark: "unfiled", itemCount: 1 },
    ];
    expect(outcome).toEqual({ kind: "marks", marks: expected });
    expect(readFileSync(storePath)).toEqual(bytesBefore);
  });

  test("returns no-store when the store file is absent or empty without creating or changing any file", () => {
    const missingHome = newStateHome();
    const missingSelection = storeSelectionIn(missingHome);
    expect(existsSync(missingSelection.path)).toBe(false);
    expect(readRecordMarks(missingSelection)).toEqual({ kind: "no-store" });
    expect(existsSync(missingSelection.path)).toBe(false);

    const emptyHome = newStateHome();
    const emptyFolder = storeFolderIn(emptyHome);
    mkdirSync(emptyFolder, { recursive: true });
    const emptyPath = storePathIn(emptyHome, firstStoreId);
    const emptyDatabase = new Database(emptyPath, {
      create: true,
      readwrite: true,
    });
    emptyDatabase.close();
    const bytesBefore = readFileSync(emptyPath);

    expect(readRecordMarks(storeSelectionIn(emptyHome))).toEqual({
      kind: "no-store",
    });
    expect(readFileSync(emptyPath)).toEqual(bytesBefore);
  });

  test("returns refused with its repair for newer format, corrupt bytes, wrong store ID, busy store, missing mark column and invalid mark value", () => {
    const newerHome = newStateHome();
    const newerPath = copyFixtureStore(formatTwoFixturePath, newerHome);
    const newerDb = new Database(newerPath, { create: false, readwrite: true });
    try {
      newerDb.run("PRAGMA user_version = 4");
    } finally {
      newerDb.close();
    }
    const newerOutcome = readRecordMarks(storeSelectionIn(newerHome));
    expect(newerOutcome.kind).toBe("refused");
    if (newerOutcome.kind === "refused") {
      expect(newerOutcome.reason).toBe("newer-format");
      expect(newerOutcome.message).toContain("core pin");
      expect(newerOutcome.message).toContain("Repair:");
    }

    const corruptHome = newStateHome();
    mkdirSync(storeFolderIn(corruptHome), { recursive: true });
    const corruptPath = storePathIn(corruptHome, firstStoreId);
    writeFileSync(corruptPath, "not-a-sqlite-database");
    const corruptOutcome = readRecordMarks(storeSelectionIn(corruptHome));
    expect(corruptOutcome.kind).toBe("refused");
    if (corruptOutcome.kind === "refused") {
      expect(corruptOutcome.reason).toBe("corrupt");
      expect(corruptOutcome.message).toContain("Repair:");
    }

    const wrongIdHome = newStateHome();
    copyFixtureStore(formatTwoFixturePath, wrongIdHome);
    const wrongIdOutcome = readRecordMarks({
      storeId: secondStoreId,
      folder: storeFolderIn(wrongIdHome),
      path: storePathIn(wrongIdHome, firstStoreId),
    });
    expect(wrongIdOutcome.kind).toBe("refused");
    if (wrongIdOutcome.kind === "refused") {
      expect(wrongIdOutcome.reason).toBe("identity");
      expect(wrongIdOutcome.message).toContain("Repair:");
    }

    const busyHome = newStateHome();
    const busyPath = copyFixtureStore(formatTwoFixturePath, busyHome);
    const holder = new Database(busyPath, { create: false, readwrite: true });
    holder.run("BEGIN EXCLUSIVE");
    try {
      const busyOutcome = readRecordMarks(storeSelectionIn(busyHome));
      expect(busyOutcome.kind).toBe("refused");
      if (busyOutcome.kind === "refused") {
        expect(busyOutcome.reason).toBe("busy");
        expect(busyOutcome.message).toContain("Repair:");
      }
    } finally {
      holder.run("ROLLBACK");
      holder.close();
    }

    const missingColumnHome = newStateHome();
    const missingColumnPath = copyFixtureStore(
      formatTwoFixturePath,
      missingColumnHome,
    );
    const missingColumnDb = new Database(missingColumnPath, {
      create: false,
      readwrite: true,
    });
    try {
      missingColumnDb.run("DROP TABLE record_marks");
      missingColumnDb.run(
        "CREATE TABLE record_marks (record TEXT PRIMARY KEY)",
      );
    } finally {
      missingColumnDb.close();
    }
    const missingColumnOutcome = readRecordMarks(
      storeSelectionIn(missingColumnHome),
    );
    expect(missingColumnOutcome.kind).toBe("refused");
    if (missingColumnOutcome.kind === "refused") {
      expect(missingColumnOutcome.reason).toBe("corrupt");
      expect(missingColumnOutcome.message).toMatch(
        /missing required column "mark"/i,
      );
      expect(missingColumnOutcome.message).toContain("Repair:");
    }

    const invalidMarkHome = newStateHome();
    const invalidMarkPath = copyFixtureStore(
      formatTwoFixturePath,
      invalidMarkHome,
    );
    const invalidMarkDb = new Database(invalidMarkPath, {
      create: false,
      readwrite: true,
    });
    try {
      invalidMarkDb
        .query("UPDATE record_marks SET mark = ? WHERE record = ?")
        .run("bogus-mark", "person_ada_example");
    } finally {
      invalidMarkDb.close();
    }
    const invalidMarkOutcome = readRecordMarks(
      storeSelectionIn(invalidMarkHome),
    );
    expect(invalidMarkOutcome.kind).toBe("refused");
    if (invalidMarkOutcome.kind === "refused") {
      expect(invalidMarkOutcome.reason).toBe("corrupt");
      expect(invalidMarkOutcome.message).toContain("invalid record mark");
      expect(invalidMarkOutcome.message).toContain("Repair:");
      expect(invalidMarkOutcome.message).not.toContain("bogus-mark");
    }
  });

  test(`generated multi-record revision class (seed ${String(recordMarksClassSeed)}): readRecordMarks matches independent current-revision oracle with zero bytes changed`, async () => {
    const rng = { value: recordMarksClassSeed };
    const sources = ["chat", "mail"] as const;

    for (let trial = 0; trial < 4; trial += 1) {
      const stateHome = newStateHome();
      const wiki = ingestionWiki();
      const seedPush = await runFixtureInProcess(
        stateHome,
        pushArguments(wiki, chatBatch([chatItem(`trial-${String(trial)}`)])),
      );
      expect(seedPush.kind === "envelope" && seedPush.exitCode === 0).toBe(
        true,
      );
      const storePath = storePathIn(stateHome, firstStoreId);

      const recordCount = 3 + (nextInteger(rng) % 4);
      const records = Array.from(
        { length: recordCount },
        (_, index) => `person_gen_${String(trial)}_${String(index)}`,
      );
      const expectedMarks = new Map<string, RecordMark>();
      const latestRecordByItem = new Map<string, string>();

      const database = new Database(storePath, {
        create: false,
        readwrite: true,
      });
      try {
        database.run("DELETE FROM revisions");
        database.run("DELETE FROM record_marks");

        const insertMark = database.query(
          "INSERT INTO record_marks (record, mark) VALUES (?, ?)",
        );
        for (const record of records) {
          const mark: RecordMark =
            nextInteger(rng) % 2 === 0 ? "filed" : "unfiled";
          expectedMarks.set(record, mark);
          insertMark.run(record, mark);
        }

        const insertRevision = database.query(
          "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        );
        const itemCount = 4 + (nextInteger(rng) % 6);
        let arrival = 1;
        for (let step = 0; step < itemCount * 2; step += 1) {
          const source = sources[nextInteger(rng) % sources.length] ?? "chat";
          const itemId = `item-${String(nextInteger(rng) % itemCount)}`;
          const record =
            records[nextInteger(rng) % records.length] ??
            records[0] ??
            "person_gen_fallback";
          insertRevision.run(
            arrival,
            source,
            itemId,
            `fp-${String(arrival)}`,
            "message",
            record,
            `${source}:${itemId}`,
            "2026-11-05T10:00:00Z",
            1_793_872_800_000,
            "direct",
            null,
            null,
            null,
            "2026-11-05T10:01:00Z",
            `op-${String(arrival)}`,
          );
          latestRecordByItem.set(`${source}\u0000${itemId}`, record);
          arrival += 1;
        }
      } finally {
        database.close();
      }

      const expectedCounts = new Map<string, number>();
      for (const record of latestRecordByItem.values()) {
        expectedCounts.set(record, (expectedCounts.get(record) ?? 0) + 1);
      }
      const expected: readonly StoredRecordMark[] = [...expectedMarks.entries()]
        .toSorted(([left], [right]) =>
          left < right ? -1 : left > right ? 1 : 0,
        )
        .map(([record, mark]) => ({
          record,
          mark,
          itemCount: expectedCounts.get(record) ?? 0,
        }));

      const bytesBefore = readFileSync(storePath);
      const outcome = readRecordMarks(storeSelectionIn(stateHome));
      expect(outcome, `trial ${String(trial)}`).toEqual({
        kind: "marks",
        marks: expected,
      });
      expect(readFileSync(storePath), `trial ${String(trial)}`).toEqual(
        bytesBefore,
      );
    }
  });
});
