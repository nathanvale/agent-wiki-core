import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { partyKey, readStoredItems } from "agent-wiki-core/ingestion";
import {
  coverageSelectFor,
  revisionsSelectFor,
} from "../src/shared/item-store/read-items.ts";
import { writeEmptyItemStore } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  readPragmaUserVersion,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { root } from "./support/wiki.ts";

const formatSevenFixtureFile = join(
  root,
  "tests/fixtures/ingestion/format-seven-store",
  `${firstStoreId}.sqlite`,
);
const formatEightFixtureFile = join(
  root,
  "tests/fixtures/ingestion/reopen-format-store",
  `${firstStoreId}.sqlite`,
);
const secret32 = new Uint8Array(32).fill(0x2d);

function sha256Of(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function copyFixtureStore(stateHome: string, fixtureFile: string): string {
  mkdirSync(storeFolderIn(stateHome), { recursive: true });
  const storePath = storePathIn(stateHome, firstStoreId);
  copyFileSync(fixtureFile, storePath);
  return storePath;
}

function seedFormatCompatStore(storePath: string, version: number): void {
  const db = new Database(storePath, { create: false, readwrite: true });
  try {
    const rev1OccurredMs = Date.parse("2026-11-02T10:00:00Z");
    const rev2OccurredMs = Date.parse("2026-11-02T11:00:00Z");
    const fromMs = Date.parse("2026-11-01T00:00:00Z");
    const throughMs = Date.parse("2026-11-08T00:00:00Z");
    const insertRevision = db.query(
      "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES (?, 'chat', 'compat-item-1', ?, ?, 'person_ada_example', 'chat:compat-item-1', ?, ?, 'direct', NULL, NULL, NULL, ?, ?)",
    );
    insertRevision.run(
      1,
      "fp-1",
      "interaction",
      "2026-11-02T10:00:00Z",
      rev1OccurredMs,
      "2026-11-02T10:05:00Z",
      "op-1",
    );
    insertRevision.run(
      2,
      "fp-2",
      "note",
      "2026-11-02T11:00:00Z",
      rev2OccurredMs,
      "2026-11-02T11:05:00Z",
      "op-2",
    );
    db.query(
      "INSERT INTO coverage (claim, operation_id, source, record, from_instant, through_instant, from_ms, through_ms) VALUES (1, 'op-1', 'chat', 'person_ada_example', '2026-11-01T00:00:00Z', '2026-11-08T00:00:00Z', ?, ?)",
    ).run(fromMs, throughMs);
    if (version >= 6) {
      db.query(
        "UPDATE meta SET value = '2' WHERE key = 'highest_arrival'",
      ).run();
    }
  } finally {
    db.close();
  }
}

function checkFormatCompatVersion(
  version: number,
  wiki: string,
): readonly string[] {
  const stateHome = newStateHome();
  mkdirSync(storeFolderIn(stateHome), { recursive: true });
  const storePath = storePathIn(stateHome, firstStoreId);
  writeEmptyItemStore(storePath, firstStoreId, version);
  seedFormatCompatStore(storePath, version);

  const bytesBefore = readFileSync(storePath);
  const hashBefore = sha256Of(storePath);
  const mtimeBefore = statSync(storePath).mtimeMs;
  const label = `v${String(version)}`;
  const outcome = readStoredItems({
    cli: "fixture-wiki",
    wikiRoot: wiki,
    environment: { XDG_STATE_HOME: stateHome },
  });
  if (outcome.kind !== "items") {
    return [`${label}: expected items, got ${outcome.kind}`];
  }
  const failures: string[] = [];
  const arrivals = outcome.items[0]?.revisions.map((rev) => rev.arrival);
  if (JSON.stringify(arrivals) !== "[1,2]") {
    failures.push(`${label}: expected [1,2], got ${JSON.stringify(arrivals)}`);
  }
  const fingerprints = outcome.items[0]?.revisions.map(
    (rev) => rev.fingerprint,
  );
  if (JSON.stringify(fingerprints) !== '["fp-1","fp-2"]') {
    failures.push(
      `${label}: expected fingerprints ["fp-1","fp-2"], got ${JSON.stringify(fingerprints)}`,
    );
  }
  if (outcome.items[0]?.fingerprint !== "fp-2") {
    failures.push(
      `${label}: expected top-level fingerprint "fp-2", got ${String(outcome.items[0]?.fingerprint)}`,
    );
  }
  if (outcome.coverage.length !== 1) {
    failures.push(
      `${label}: expected 1 coverage row, got ${String(outcome.coverage.length)}`,
    );
  }
  if (outcome.readThrough !== 2) {
    failures.push(
      `${label}: expected readThrough 2, got ${String(outcome.readThrough)}`,
    );
  }
  const bytesAfter = readFileSync(storePath);
  if (sha256Of(storePath) !== hashBefore) {
    failures.push(`${label}: SHA-256 changed`);
  }
  if (
    bytesAfter.byteLength !== bytesBefore.byteLength ||
    !bytesAfter.equals(bytesBefore)
  ) {
    failures.push(`${label}: file bytes changed`);
  }
  if (statSync(storePath).mtimeMs !== mtimeBefore) {
    failures.push(`${label}: mtimeMs changed`);
  }
  const versionAfter = readPragmaUserVersion(storePath);
  if (versionAfter !== version) {
    failures.push(
      `${label}: PRAGMA user_version changed to ${String(versionAfter)}`,
    );
  }
  return failures;
}

describe("S4: Format 1..8 read-only compatibility and index-backed structural scale", () => {
  test("reads every Store Format version 1 through 8 read-only without changing SHA-256, byte length, mtimeMs, or PRAGMA user_version", () => {
    const wiki = ingestionWiki();
    const failures: string[] = [];
    for (const version of [1, 2, 3, 4, 5, 6, 7, 8] as const) {
      failures.push(...checkFormatCompatVersion(version, wiki));
    }
    expect(failures).toEqual([]);
  });

  test("reads committed Format 7 fixture without changing bytes, SHA-256, mtimeMs, or PRAGMA user_version", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(stateHome, formatSevenFixtureFile);
    const bytesBefore = readFileSync(storePath);
    const hashBefore = sha256Of(storePath);
    const mtimeBefore = statSync(storePath).mtimeMs;

    const outcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
    });
    expect(outcome.kind).toBe("items");
    if (outcome.kind !== "items") return;
    expect(outcome.storeId).toBe(firstStoreId);
    expect(outcome.items.length).toBeGreaterThan(0);
    expect(outcome.items[0]?.eventTime.kind).toBe("dated");
    expect(outcome.items[0]?.due).toBeNull();
    expect(outcome.items[0]?.completion).toBeNull();
    expect(outcome.items[0]?.originKey).toBeNull();
    expect(readPragmaUserVersion(storePath)).toBe(7);
    expect(sha256Of(storePath)).toBe(hashBefore);
    expect(readFileSync(storePath)).toEqual(bytesBefore);
    expect(statSync(storePath).mtimeMs).toBe(mtimeBefore);
  });

  test("reads committed Format 8 fixture read-only keeping exact bytes, SHA-256, mtimeMs, and format version 8", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFixtureStore(stateHome, formatEightFixtureFile);
    const bytesBefore = readFileSync(storePath);
    const hashBefore = sha256Of(storePath);
    const mtimeBefore = statSync(storePath).mtimeMs;

    const outcome = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
      eligibility: "all",
    });
    expect(outcome.kind).toBe("items");
    if (outcome.kind !== "items") return;
    expect(outcome.items.length).toBe(3);
    const consented = outcome.items.find(
      (item) => item.id === "format-8-consented-1",
    );
    expect(consented?.consent).toEqual({
      kind: "recorded",
      from: "all-participants",
      recorded: "2026-11-03",
      reference: "consent-ref-f8",
    });
    expect(readPragmaUserVersion(storePath)).toBe(8);
    expect(sha256Of(storePath)).toBe(hashBefore);
    expect(readFileSync(storePath)).toEqual(bytesBefore);
    expect(statSync(storePath).mtimeMs).toBe(mtimeBefore);
  });

  test("reads Format 4 store read-only without party/retractions/consent/v9 columns and returns empty for party filter", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const storePath = storePathIn(stateHome, firstStoreId);
    writeEmptyItemStore(storePath, firstStoreId, 4);

    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      const occurredMs = Date.parse("2026-11-02T10:00:00Z");
      const fromMs = Date.parse("2026-11-01T00:00:00Z");
      const throughMs = Date.parse("2026-11-08T00:00:00Z");
      db.query(
        "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id) VALUES (1, 'chat', 'f4-item-1', 'fp-1', 'interaction', 'person_ada_example', 'chat:f4-item-1', '2026-11-02T10:00:00Z', ?, 'direct', NULL, '2026-11-01', '2026-11-02', '2026-11-02T10:05:00Z', 'op-1')",
      ).run(occurredMs);
      db.query(
        "INSERT INTO coverage (claim, operation_id, source, record, from_instant, through_instant, from_ms, through_ms) VALUES (1, 'op-1', 'chat', 'person_ada_example', '2026-11-01T00:00:00Z', '2026-11-08T00:00:00Z', ?, ?)",
      ).run(fromMs, throughMs);
    } finally {
      db.close();
    }

    const hashBefore = sha256Of(storePath);
    const read = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
      sources: ["chat"],
      subject: { kind: "record", record: "person_ada_example" },
    });
    expect(read.kind).toBe("items");
    if (read.kind !== "items") return;
    expect(read.readThrough).toBe(1);
    expect(read.items.map((item) => item.id)).toEqual(["f4-item-1"]);
    expect(read.items[0]?.fingerprint).toBe("fp-1");
    expect(read.items[0]?.revisions[0]?.fingerprint).toBe("fp-1");
    expect(read.items[0]?.refersTo).toEqual({
      from: "2026-11-01",
      through: "2026-11-02",
    });
    expect(read.items[0]?.consent).toEqual({ kind: "none" });
    expect(read.coverage).toEqual([
      {
        source: "chat",
        subject: { kind: "record", record: "person_ada_example" },
        from: "2026-11-01T00:00:00Z",
        through: "2026-11-08T00:00:00Z",
      },
    ]);

    const partyResult = partyKey({
      kind: "email",
      handle: "f4@example.test",
      secret: secret32,
    });
    if (!partyResult.ok) throw new Error("Expected valid partyKey.");
    const partyRead = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
      subject: { kind: "party", party: partyResult.key },
    });
    expect(partyRead.kind).toBe("items");
    if (partyRead.kind !== "items") return;
    expect(partyRead.items).toEqual([]);
    expect(partyRead.coverage).toEqual([]);
    expect(readPragmaUserVersion(storePath)).toBe(4);
    expect(sha256Of(storePath)).toBe(hashBefore);
  });

  function seedScaleStore(
    db: Database,
    targetStartMs: number,
    targetEndMs: number,
  ): void {
    const hourMs = 3_600_000;
    db.run("BEGIN IMMEDIATE");
    const insertRevision = db.query(
      "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, arrived_at, operation_id) VALUES (?, ?, ?, ?, 'interaction', 'person_ada_example', NULL, ?, ?, ?, '2026-11-25T00:00:00Z', 'op-scale')",
    );
    for (let index = 1; index <= 500; index += 1) {
      const source = index <= 50 ? "tasks" : "chat";
      const occurredMs = targetStartMs + index * 60_000;
      insertRevision.run(
        index,
        source,
        `item-${String(index)}`,
        `fp-${String(index)}`,
        `${source}:item-${String(index)}`,
        new Date(occurredMs).toISOString(),
        occurredMs,
      );
    }
    const insertCoverage = db.query(
      "INSERT INTO coverage (claim, operation_id, source, record, party, from_instant, through_instant, from_ms, through_ms) VALUES (?, 'op-scale', ?, ?, NULL, ?, ?, ?, ?)",
    );
    for (let index = 1; index <= 2000; index += 1) {
      const isTarget = index <= 10;
      const source = index <= 1000 ? "tasks" : "chat";
      const record =
        isTarget || index % 2 !== 0
          ? "person_ada_example"
          : "person_ben_example";
      const fromMs = isTarget
        ? targetStartMs + (index - 1) * hourMs
        : targetEndMs + index * hourMs;
      const throughMs = fromMs + hourMs;
      insertCoverage.run(
        index,
        source,
        record,
        new Date(fromMs).toISOString(),
        new Date(throughMs).toISOString(),
        fromMs,
        throughMs,
      );
    }
    db.run("PRAGMA ignore_check_constraints = ON");
    db.run(
      "INSERT INTO revisions (arrival, source, id, fingerprint, kind, record, party, locator, occurred, occurred_ms, arrived_at, operation_id) VALUES (501, 'broken-source', 'bad-1', 'fp-bad', 'interaction', 'person_ada_example', NULL, 'broken-source:bad-1', 'not-an-instant', NULL, '2026-11-25T00:00:00Z', 'op-bad')",
    );
    db.run(
      "INSERT INTO block_entries (record_id, section, block_key, version, seal, fields, written_at, route, operation_id, state, adapter_key, plain_text) VALUES ('person_ada_example', 'Chapters', 'k1', 1, 'corrupt-seal', '{not-json', 'bad-date', 'bad', 'op-bad', 'invalid-state', NULL, NULL)",
    );
    db.run(
      "INSERT INTO pending_publications (record_id, section, intent_key, command_identity, operation_id, base_blocks, target_blocks, step_state) VALUES ('person_ada_example', 'Chapters', 'i1', 'cmd', 'op-bad', '{not-json', '{not-json', 'corrupt')",
    );
    db.run("PRAGMA ignore_check_constraints = OFF");
    db.query(
      "UPDATE meta SET value = '501' WHERE key = 'highest_arrival'",
    ).run();
    db.run("COMMIT");
  }

  function explainPlanText(
    db: Database,
    statement: {
      readonly text: string;
      readonly bindings: readonly (string | number)[];
    },
  ): string {
    return db
      .query<{ detail: string }, (string | number)[]>(
        `EXPLAIN QUERY PLAN ${statement.text}`,
      )
      .all(...statement.bindings)
      .map((row) => row.detail)
      .join("\n");
  }

  test("EXPLAIN QUERY PLAN uses revisions_by_item and coverage_unique_span, and 500-item / 2,000-coverage filtered read ignores corrupt block_entries and unrelated corrupt source rows", () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    const storePath = storePathIn(stateHome, firstStoreId);
    writeEmptyItemStore(storePath, firstStoreId, 9);

    const targetStartMs = Date.parse("2026-11-10T00:00:00Z");
    const targetEndMs = Date.parse("2026-11-20T00:00:00Z");

    const db = new Database(storePath, { create: false, readwrite: true });
    try {
      seedScaleStore(db, targetStartMs, targetEndMs);
      expect(explainPlanText(db, revisionsSelectFor(9, ["tasks"]))).toContain(
        "USING INDEX revisions_by_item",
      );
      const covStatement = coverageSelectFor(9, {
        sources: ["tasks"],
        kinds: null,
        subject: { kind: "record", record: "person_ada_example" },
        occurred: null,
        coverage: {
          fromMilliseconds: targetStartMs,
          throughMilliseconds: targetEndMs,
        },
        eligibility: "eligible",
      });
      expect(covStatement).not.toBeNull();
      if (covStatement !== null) {
        expect(explainPlanText(db, covStatement)).toContain(
          "USING INDEX coverage_unique_span",
        );
      }
    } finally {
      db.close();
    }

    const filtered = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
      sources: ["tasks"],
      subject: { kind: "record", record: "person_ada_example" },
      coverage: {
        from: "2026-11-10T00:00:00Z",
        through: "2026-11-20T00:00:00Z",
      },
    });
    expect(filtered.kind).toBe("items");
    if (filtered.kind !== "items") return;
    expect(filtered.readThrough).toBe(501);
    expect(filtered.items.length).toBe(50);
    expect(filtered.coverage.length).toBe(10);

    const corruptControl = readStoredItems({
      cli: "fixture-wiki",
      wikiRoot: wiki,
      environment: { XDG_STATE_HOME: stateHome },
      sources: ["broken-source"],
    });
    expect(corruptControl.kind).toBe("refused");
    if (corruptControl.kind !== "refused") return;
    expect(corruptControl.reason).toBe("corrupt");
    expect(corruptControl.message).toContain("Repair:");
  });
});
