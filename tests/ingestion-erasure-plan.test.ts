import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import {
  collectFilesUnder,
  countNeedleOccurrencesInFiles,
  eraseRecordOk,
  erasureChatBatch,
  erasureOwnWordsBatch,
  firstErasureRequestId,
  makePartyKey,
  pushBatchOk,
  resumeEraseArguments,
  writePeopleListFile,
} from "./support/ingestion-erasure.ts";
import { expectedStoreFormatVersion } from "./support/ingestion-store-faults.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureInProcess,
  storePathIn,
  storeSelectionIn,
  storedIn,
} from "./support/ingestion-wiki.ts";

function mutateStoreSql(
  storePath: string,
  runMutation: (database: Database) => void,
): void {
  const database = new Database(storePath, { create: false, readwrite: true });
  try {
    runMutation(database);
  } finally {
    database.close();
  }
}

function readErasureRunPhase(
  storePath: string,
  requestId: string,
): string | null {
  const database = new Database(storePath, { readonly: true });
  try {
    const row = database
      .query<{ phase: string }, [string]>(
        "SELECT phase FROM erasure_runs WHERE request_id = ?",
      )
      .get(requestId);
    return row?.phase ?? null;
  } finally {
    database.close();
  }
}

async function seedPreparedErasureStore(
  recordId: string,
  itemId: string,
): Promise<{
  readonly stateHome: string;
  readonly wiki: string;
  readonly storePath: string;
}> {
  const stateHome = newStateHome();
  const wiki = ingestionWiki({
    notes: {
      "wiki/people/corrupt-target.md": personNote(recordId, "Corrupt Target"),
    },
  });
  await pushBatchOk(
    stateHome,
    wiki,
    erasureOwnWordsBatch(
      [recordId],
      [
        {
          id: itemId,
          record: recordId,
          locator: `reflection:${itemId}`,
          occurred: "2026-04-02T10:00:00Z",
          text: "Sentinel text that must remain untouched on corrupt refusal.",
        },
      ],
    ),
  );
  const requestId = parseErasureRequestId(firstErasureRequestId);
  if (requestId === null) {
    throw new Error("Expected valid fixture erasure request ID.");
  }
  const selection = storeSelectionIn(stateHome, firstStoreId);
  try {
    runItemStoreErasure({
      selection,
      operationId: "op-prepare-corrupt-test",
      mode: {
        kind: "erase",
        requestId,
        record: recordId,
        peopleListRows: [],
      },
      onStep: (mark) => {
        if (mark === "after-floor-write") {
          throw new Error("stop-after-prepare");
        }
      },
    });
  } catch (error) {
    void error;
  }
  return {
    stateHome,
    wiki,
    storePath: storePathIn(stateHome, firstStoreId),
  };
}

describe("spec G erasure plan: linked coverage-only parties", () => {
  test("erasing a record with other history plus a second coverage-only linked party removes that party's coverage row and all bytes", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_linked_cov_multi";
    const activeParty = makePartyKey("linked-cov-active-handle");
    const coverageOnlyParty = makePartyKey("linked-cov-only-handle");
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/linked-cov-multi.md": personNote(
          targetRecord,
          "Linked Coverage Multi",
        ),
      },
    });
    writePeopleListFile(wiki, [
      { party: activeParty, record: targetRecord },
      { party: coverageOnlyParty, record: targetRecord },
    ]);

    await pushBatchOk(
      stateHome,
      wiki,
      erasureChatBatch({
        parties: [activeParty, coverageOnlyParty],
        items: [
          {
            id: "active-party-item-1",
            party: activeParty,
            locator: "chat:active-party-item-1",
            occurred: "2026-04-03T10:00:00Z",
          },
        ],
      }),
    );

    const storePath = storePathIn(stateHome, firstStoreId);
    expect(storedIn(stateHome, firstStoreId).coverage.length).toBe(2);
    expect(
      countNeedleOccurrencesInFiles([storePath], coverageOnlyParty),
    ).toBeGreaterThan(0);

    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, targetRecord);

    const after = storedIn(stateHome, firstStoreId);
    expect(after.revisions.length).toBe(0);
    expect(after.coverage.length).toBe(0);
    const stateFiles = [
      storePath,
      `${storePath}-journal`,
      ...collectFilesUnder(stateHome),
    ];
    expect(countNeedleOccurrencesInFiles(stateFiles, activeParty)).toBe(0);
    expect(countNeedleOccurrencesInFiles(stateFiles, coverageOnlyParty)).toBe(
      0,
    );
    expect(countNeedleOccurrencesInFiles(stateFiles, targetRecord)).toBe(0);
  });

  test("erasing a record whose only stored data is a linked party's empty-items coverage row succeeds and removes all bytes", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_linked_cov_only";
    const coverageOnlyParty = makePartyKey("linked-cov-sole-handle");
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/linked-cov-only.md": personNote(
          targetRecord,
          "Linked Coverage Only",
        ),
      },
    });
    writePeopleListFile(wiki, [
      { party: coverageOnlyParty, record: targetRecord },
    ]);

    await pushBatchOk(
      stateHome,
      wiki,
      erasureChatBatch({
        parties: [coverageOnlyParty],
        items: [],
      }),
    );

    const storePath = storePathIn(stateHome, firstStoreId);
    expect(storedIn(stateHome, firstStoreId).coverage.length).toBe(1);
    expect(
      countNeedleOccurrencesInFiles([storePath], coverageOnlyParty),
    ).toBeGreaterThan(0);

    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, targetRecord);

    const after = storedIn(stateHome, firstStoreId);
    expect(Number(after.storeEpoch)).toBe(1);
    expect(after.coverage.length).toBe(0);
    const stateFiles = [
      storePath,
      `${storePath}-journal`,
      ...collectFilesUnder(stateHome),
    ];
    expect(countNeedleOccurrencesInFiles(stateFiles, coverageOnlyParty)).toBe(
      0,
    );
    expect(countNeedleOccurrencesInFiles(stateFiles, targetRecord)).toBe(0);
  });
});

describe("spec G erasure plan: strict domain validation of stored rows", () => {
  test("corrupt erasure_runs row refuses --resume-erase with Repair without advancing completion", async () => {
    const { stateHome, wiki, storePath } = await seedPreparedErasureStore(
      "person_corrupt_run_cmd",
      "corrupt-run-item-1",
    );
    mutateStoreSql(storePath, (database) => {
      database
        .query(
          "UPDATE erasure_runs SET store_format_version = 5 WHERE request_id = ?",
        )
        .run(firstErasureRequestId);
    });

    const outcome = await runFixtureInProcess(
      stateHome,
      resumeEraseArguments(wiki, firstErasureRequestId),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain("Repair:");
    expect(readErasureRunPhase(storePath, firstErasureRequestId)).toBe(
      "prepared",
    );
  });

  test("corrupt erasure_plan row refuses --resume-erase with Repair without advancing completion or silently skipping deletion", async () => {
    const { stateHome, wiki, storePath } = await seedPreparedErasureStore(
      "person_corrupt_plan_cmd",
      "corrupt-plan-item-1",
    );
    mutateStoreSql(storePath, (database) => {
      database
        .query("UPDATE erasure_plan SET record = '' WHERE request_id = ?")
        .run(firstErasureRequestId);
    });

    const outcome = await runFixtureInProcess(
      stateHome,
      resumeEraseArguments(wiki, firstErasureRequestId),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain("Repair:");
    expect(readErasureRunPhase(storePath, firstErasureRequestId)).toBe(
      "prepared",
    );
  });

  test("generated class of corrupt erasure_runs mutations all refuse as corrupt with Repair and keep phase prepared", async () => {
    const requestId = parseErasureRequestId(firstErasureRequestId);
    if (requestId === null) {
      throw new Error("Expected valid fixture erasure request ID.");
    }
    const cases: readonly {
      readonly label: string;
      readonly sql: string;
      readonly value: string | number;
    }[] = [
      {
        label: "format version below 6",
        sql: "UPDATE erasure_runs SET store_format_version = ? WHERE request_id = ?",
        value: 5,
      },
      {
        label: "format version zero",
        sql: "UPDATE erasure_runs SET store_format_version = ? WHERE request_id = ?",
        value: 0,
      },
      {
        label: "format version above store format",
        sql: "UPDATE erasure_runs SET store_format_version = ? WHERE request_id = ?",
        value: expectedStoreFormatVersion + 1,
      },
      {
        label: "non-integer format version",
        sql: "UPDATE erasure_runs SET store_format_version = ? WHERE request_id = ?",
        value: 6.5,
      },
      {
        label: "empty first_operation_id",
        sql: "UPDATE erasure_runs SET first_operation_id = ? WHERE request_id = ?",
        value: "",
      },
      {
        label: "whitespace first_operation_id",
        sql: "UPDATE erasure_runs SET first_operation_id = ? WHERE request_id = ?",
        value: "   ",
      },
      {
        label: "untrimmed first_operation_id",
        sql: "UPDATE erasure_runs SET first_operation_id = ? WHERE request_id = ?",
        value: " op-1",
      },
      {
        label: "empty operation_ids array",
        sql: "UPDATE erasure_runs SET operation_ids = ? WHERE request_id = ?",
        value: "[]",
      },
      {
        label: "empty string in operation_ids",
        sql: "UPDATE erasure_runs SET operation_ids = ? WHERE request_id = ?",
        value: '[""]',
      },
      {
        label: "whitespace string in operation_ids",
        sql: "UPDATE erasure_runs SET operation_ids = ? WHERE request_id = ?",
        value: '["op-prepare-corrupt-test", "  "]',
      },
    ];

    for (const entry of cases) {
      const { stateHome, storePath } = await seedPreparedErasureStore(
        "person_corrupt_run_matrix",
        "corrupt-run-matrix-1",
      );
      mutateStoreSql(storePath, (database) => {
        database.query(entry.sql).run(entry.value, firstErasureRequestId);
      });
      const result = runItemStoreErasure({
        selection: storeSelectionIn(stateHome, firstStoreId),
        operationId: "op-resume-corrupt-run",
        mode: { kind: "resume-erase", requestId },
      });
      expect({
        label: entry.label,
        kind: result.kind,
        reason: result.kind === "refused" ? result.reason : null,
        hasRepair:
          result.kind === "refused" && result.message.includes("Repair:"),
        phase: readErasureRunPhase(storePath, firstErasureRequestId),
      }).toEqual({
        label: entry.label,
        kind: "refused",
        reason: "corrupt",
        hasRepair: true,
        phase: "prepared",
      });
    }
  });

  test("generated class of corrupt erasure_plan mutations all refuse as corrupt with Repair and keep phase prepared", async () => {
    const requestId = parseErasureRequestId(firstErasureRequestId);
    if (requestId === null) {
      throw new Error("Expected valid fixture erasure request ID.");
    }
    const cases: readonly {
      readonly label: string;
      readonly sql: string;
      readonly value: string;
    }[] = [
      {
        label: "empty record",
        sql: "UPDATE erasure_plan SET record = ? WHERE request_id = ?",
        value: "",
      },
      {
        label: "whitespace record",
        sql: "UPDATE erasure_plan SET record = ? WHERE request_id = ?",
        value: "   ",
      },
      {
        label: "leading space record",
        sql: "UPDATE erasure_plan SET record = ? WHERE request_id = ?",
        value: " person_bad",
      },
      {
        label: "malformed party key",
        sql: "UPDATE erasure_plan SET party_keys = ? WHERE request_id = ?",
        value: JSON.stringify({ erasedItemParties: ["not-a-party-key"] }),
      },
      {
        label: "empty party key",
        sql: "UPDATE erasure_plan SET party_keys = ? WHERE request_id = ?",
        value: JSON.stringify({ erasedItemParties: [""] }),
      },
      {
        label: "empty source in items",
        sql: "UPDATE erasure_plan SET item_keys = ? WHERE request_id = ?",
        value: JSON.stringify({ items: [["", "item-1"]], retractions: [] }),
      },
      {
        label: "empty itemId in items",
        sql: "UPDATE erasure_plan SET item_keys = ? WHERE request_id = ?",
        value: JSON.stringify({ items: [["reflection", ""]], retractions: [] }),
      },
      {
        label: "invalid source name in items",
        sql: "UPDATE erasure_plan SET item_keys = ? WHERE request_id = ?",
        value: JSON.stringify({
          items: [["INVALID_SOURCE", "item-1"]],
          retractions: [],
        }),
      },
      {
        label: "empty source in retractions",
        sql: "UPDATE erasure_plan SET item_keys = ? WHERE request_id = ?",
        value: JSON.stringify({ items: [], retractions: [["", "ret-1"]] }),
      },
      {
        label: "empty itemId in retractions",
        sql: "UPDATE erasure_plan SET item_keys = ? WHERE request_id = ?",
        value: JSON.stringify({
          items: [],
          retractions: [["reflection", ""]],
        }),
      },
    ];

    for (const entry of cases) {
      const { stateHome, storePath } = await seedPreparedErasureStore(
        "person_corrupt_plan_matrix",
        "corrupt-plan-matrix-1",
      );
      mutateStoreSql(storePath, (database) => {
        database.query(entry.sql).run(entry.value, firstErasureRequestId);
      });
      const result = runItemStoreErasure({
        selection: storeSelectionIn(stateHome, firstStoreId),
        operationId: "op-resume-corrupt-plan",
        mode: { kind: "resume-erase", requestId },
      });
      expect({
        label: entry.label,
        kind: result.kind,
        reason: result.kind === "refused" ? result.reason : null,
        hasRepair:
          result.kind === "refused" && result.message.includes("Repair:"),
        phase: readErasureRunPhase(storePath, firstErasureRequestId),
      }).toEqual({
        label: entry.label,
        kind: "refused",
        reason: "corrupt",
        hasRepair: true,
        phase: "prepared",
      });
    }
  });
});
