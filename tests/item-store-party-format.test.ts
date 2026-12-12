import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { fixtureWiki } from "./fixtures/consumer.ts";
import { runChapterPlanInProcess } from "./support/chapter-plan.ts";
import {
  expectedStoreFormatVersion,
  writeNewerFormatStore,
} from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  pushArguments,
  readPragmaUserVersion,
  runFixtureInProcess,
  storeFolderIn,
  storePathIn,
} from "./support/ingestion-wiki.ts";
import { chatBatch, chatItem } from "./support/ingestion.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";
import { fixedTestDay } from "./support/seal-check.ts";
import { root } from "./support/wiki.ts";

const partyA =
  "pk1_a873f72d1f1a3d55acf3e43245f212956e431f95e01bc9a48598af6472ed68f2";
const formatFourFixturePath = join(
  root,
  "tests/fixtures/ingestion/receipt-arrival-store",
  `${firstStoreId}.sqlite`,
);
const fixedPushClock = () => new Date(`${fixedTestDay}T10:00:00Z`);
const fixedPlanClock = () => new Date(`${fixedTestDay}T12:00:00Z`);

function copyFormatFourFixture(stateHome: string): string {
  const folder = storeFolderIn(stateHome);
  mkdirSync(folder, { recursive: true });
  const target = storePathIn(stateHome, firstStoreId);
  copyFileSync(formatFourFixturePath, target);
  return target;
}

function readProjectedRows(storePath: string) {
  const db = new Database(storePath, { readonly: true });
  try {
    return {
      revisions: db
        .query(
          "SELECT arrival, source, id, fingerprint, kind, record, locator, occurred, occurred_ms, channel, text, refers_to_from, refers_to_through, arrived_at, operation_id FROM revisions ORDER BY arrival",
        )
        .all(),
      coverage: db
        .query(
          "SELECT claim, operation_id, source, record, from_instant, through_instant, from_ms, through_ms FROM coverage ORDER BY claim",
        )
        .all(),
      receipts: db
        .query(
          "SELECT operation_id, sequence, batch_fingerprint, added, revised, unchanged, highest_arrival, arrived_at FROM receipts ORDER BY sequence",
        )
        .all(),
      recordMarks: db
        .query("SELECT record, mark FROM record_marks ORDER BY record")
        .all(),
    };
  } finally {
    db.close();
  }
}

function readStoreIndexes(storePath: string): readonly string[] {
  const db = new Database(storePath, { readonly: true });
  try {
    return db
      .query<{ name: string }, []>(
        "SELECT name FROM sqlite_master WHERE type = 'index' ORDER BY name",
      )
      .all()
      .map((row) => row.name);
  } finally {
    db.close();
  }
}

describe("spec H check 3: store format 5, format 4 upgrade, party-keyed push and format 6 refusal", () => {
  test("party-keyed push with no people list stores items with party set and record null, and reports covered-to in parties", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const batch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-01T00:00:00Z",
        through: "2025-12-08T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "party-push-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:party-push-1",
          occurred: "2025-12-02T09:00:00Z",
          channel: "direct",
        },
      ],
    };

    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, batch),
      { ingestionClock: fixedPushClock },
    );
    expect(pushed.kind).toBe("envelope");
    if (pushed.kind !== "envelope") return;
    expect(pushed.exitCode, pushed.envelope.message).toBe(0);
    expect(pushed.envelope.result.data).toMatchObject({
      added: 1,
      revised: 0,
      unchanged: 0,
      records: [],
      parties: [
        {
          party: partyA,
          coveredTo: "2025-12-08T00:00:00Z",
          coverageGaps: [],
        },
      ],
    });

    const storePath = storePathIn(stateHome);
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);
    const indexes = readStoreIndexes(storePath);
    expect(indexes).toContain("revisions_by_item");
    expect(indexes).toContain("coverage_unique_span");

    const db = new Database(storePath, { readonly: true });
    try {
      const revisionRow = db
        .query<{ id: string; record: string | null; party: string | null }, []>(
          "SELECT id, record, party FROM revisions WHERE id = 'party-push-1'",
        )
        .get();
      expect(revisionRow).toEqual({
        id: "party-push-1",
        record: null,
        party: partyA,
      });
    } finally {
      db.close();
    }
  });

  test("format 4 fixture is read as it stands by chapter plan, then upgraded to format 5 by push with every row kept", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const storePath = copyFormatFourFixture(stateHome);
    expect(readPragmaUserVersion(storePath)).toBe(4);
    const beforeRows = readProjectedRows(storePath);
    expect(beforeRows.revisions.length).toBe(2);
    expect(beforeRows.coverage.length).toBe(1);
    expect(beforeRows.receipts.length).toBe(1);
    expect(beforeRows.recordMarks.length).toBe(1);

    const planCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: fixedPlanClock,
      },
    });
    const planData = await runChapterPlanInProcess(
      planCli,
      wiki,
      "person_ada_example",
    );
    expect(planData).toMatchObject({
      items: [{ locator: "chat:fmt4-msg-1" }, { locator: "chat:fmt4-msg-2" }],
    });
    expect(readPragmaUserVersion(storePath)).toBe(4);

    const partyBatch = {
      version: 1,
      source: "chat",
      window: {
        from: "2025-12-08T00:00:00Z",
        through: "2025-12-15T00:00:00Z",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "fmt5-party-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:fmt5-party-1",
          occurred: "2025-12-09T09:00:00Z",
          channel: "direct",
        },
      ],
    };
    const pushed = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, partyBatch),
      { ingestionClock: fixedPushClock },
    );
    expect(pushed).toMatchObject({ kind: "envelope", exitCode: 0 });
    expect(readPragmaUserVersion(storePath)).toBe(expectedStoreFormatVersion);

    const afterRows = readProjectedRows(storePath);
    expect(afterRows.revisions.slice(0, beforeRows.revisions.length)).toEqual(
      beforeRows.revisions,
    );
    expect(afterRows.coverage.slice(0, beforeRows.coverage.length)).toEqual(
      beforeRows.coverage,
    );
    expect(afterRows.receipts.slice(0, beforeRows.receipts.length)).toEqual(
      beforeRows.receipts,
    );
    expect(afterRows.recordMarks).toEqual(beforeRows.recordMarks);

    const indexes = readStoreIndexes(storePath);
    expect(indexes).toContain("revisions_by_item");
    expect(indexes).toContain("coverage_unique_span");
  });

  test("re-sending the same record-keyed and party-keyed batches adds no coverage row and prints nothing-changed", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const recordBatch = chatBatch([chatItem("rec-1")]);
    const partyBatch = {
      version: 1,
      source: "chat",
      window: {
        from: "2026-11-01T00:00:00+11:00",
        through: "2026-11-08T00:00:00+11:00",
      },
      records: [],
      parties: [partyA],
      items: [
        {
          id: "party-1",
          kind: "interaction",
          party: partyA,
          locator: "chat:party-1",
          occurred: "2026-11-02T09:00:00+11:00",
          channel: "direct",
        },
      ],
    };

    await runFixtureInProcess(stateHome, pushArguments(wiki, recordBatch), {
      ingestionClock: fixedPushClock,
    });
    await runFixtureInProcess(stateHome, pushArguments(wiki, partyBatch), {
      ingestionClock: fixedPushClock,
    });

    const storePath = storePathIn(stateHome);
    const countCoverage = () => {
      const db = new Database(storePath, { readonly: true });
      try {
        return (
          db
            .query<{ count: number }, []>(
              "SELECT COUNT(*) AS count FROM coverage",
            )
            .get()?.count ?? -1
        );
      } finally {
        db.close();
      }
    };
    expect(countCoverage()).toBe(2);

    const resendRecord = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, recordBatch),
      { ingestionClock: fixedPushClock },
    );
    expect(resendRecord.kind).toBe("envelope");
    if (resendRecord.kind === "envelope") {
      expect(resendRecord.exitCode, resendRecord.envelope.message).toBe(0);
      expect(resendRecord.envelope.message).toMatch(/^Nothing new:/);
    }
    expect(countCoverage()).toBe(2);

    const resendParty = await runFixtureInProcess(
      stateHome,
      pushArguments(wiki, partyBatch),
      { ingestionClock: fixedPushClock },
    );
    expect(resendParty.kind).toBe("envelope");
    if (resendParty.kind === "envelope") {
      expect(resendParty.exitCode, resendParty.envelope.message).toBe(0);
      expect(resendParty.envelope.message).toMatch(/^Nothing new:/);
    }
    expect(countCoverage()).toBe(2);
  });

  test("newer format store is refused with the core pin repair", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const folder = storeFolderIn(stateHome);
    mkdirSync(folder, { recursive: true });
    writeNewerFormatStore(
      storePathIn(stateHome),
      expectedStoreFormatVersion + 1,
    );

    const planCli = fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: {
        ...defaultCombinedRelationshipSettings,
        clock: fixedPlanClock,
      },
    });
    const planOutcome = await planCli.inProcess([
      "chapter",
      "plan",
      "--wiki",
      wiki,
      "--record",
      "person_ada_example",
    ]);
    expect(planOutcome.kind).toBe("envelope");
    if (planOutcome.kind === "envelope") {
      expect(planOutcome.exitCode, planOutcome.envelope.message).toBe(3);
      expect(planOutcome.envelope.message).toContain("core pin");
    }
  });
});
