import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { wikiCoreCauses } from "agent-wiki-core/commands";
import { memoryNoteSurface } from "agent-wiki-core/note-surface-kit";
import { parseErasureRequestId } from "../src/ingestion/erasure/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { fixtureWiki } from "./fixtures/consumer.ts";
import {
  epochFloorPathIn,
  eraseArguments,
  erasePathArguments,
  eraseRecordOk,
  expectZeroRecordLeak,
  firstErasureRequestId,
  erasureOwnWordsBatch,
  pushBatchOk,
  resumeEraseArguments,
  secondErasureRequestId,
  unknownErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  runFixtureInProcess,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
  unfinishedCountIn,
} from "./support/ingestion-wiki.ts";
import { defaultCombinedRelationshipSettings } from "./support/relationship.ts";

function seedOneRecordBatch(record: string, id: string) {
  return erasureOwnWordsBatch(
    [record],
    [
      {
        id,
        record,
        locator: `reflection:${id}`,
        occurred: "2026-04-02T10:00:00Z",
        text: "Seeded.",
      },
    ],
  );
}

describe("spec G ticket 3: erasure refusals and missing mode", () => {
  test("wikiCoreCauses declares the three new Spec G causes with exact metadata", () => {
    const causes: Record<string, unknown> = wikiCoreCauses;
    expect(causes["DOMAIN_INGESTION_ERASURE_PENDING"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
      carriesData: true,
    });
    expect(causes["DOMAIN_INGESTION_ERASURE_REFUSED"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
      carriesData: true,
    });
    expect(causes["DOMAIN_INGESTION_STORE_BELOW_FLOOR"]).toMatchObject({
      outcome: "refused",
      transactionState: "unchanged",
      failureClass: "domain",
      exitCode: 3,
      retryable: false,
      guidance: "next",
    });
    const belowFloor = causes["DOMAIN_INGESTION_STORE_BELOW_FLOOR"];
    expect(
      typeof belowFloor === "object" &&
        belowFloor !== null &&
        Object.hasOwn(belowFloor, "carriesData"),
    ).toBe(false);
  });

  test("running ingestion-batch push with none of --batch, --erase, or --resume-erase refuses with DOMAIN_PRECONDITION_UNMET naming all three", async () => {
    const stateHome = newStateHome();
    const wiki = ingestionWiki();
    const outcome = await runFixtureInProcess(stateHome, [
      "ingestion-batch",
      "push",
      "--wiki",
      wiki,
    ]);
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain("--batch");
    expect(outcome.envelope.message).toContain("--erase");
    expect(outcome.envelope.message).toContain("--resume-erase");
  });

  test("invalid --erase request files refuse with DOMAIN_INGESTION_ERASURE_REFUSED and never echo the record ID", async () => {
    const stateHome = newStateHome();
    const seededRecord = "person_valid_seeded";
    const wiki = ingestionWiki({
      notes: { "wiki/people/valid-seeded.md": personNote(seededRecord) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedOneRecordBatch(seededRecord, "seed-refusal-1"),
    );

    const secretRecord = "person_secret_never_echo";
    const invalidRequests: readonly {
      readonly label: string;
      readonly payload: unknown;
      readonly expectedFindings: readonly {
        readonly position: string;
        readonly kind: string;
      }[];
      readonly secret?: string;
    }[] = [
      {
        label: "malformed JSON",
        payload: "{not-json",
        expectedFindings: [{ position: "$", kind: "json" }],
      },
      {
        label: "wrong version",
        payload: {
          version: 2,
          requestId: firstErasureRequestId,
          record: secretRecord,
        },
        expectedFindings: [{ position: "version", kind: "version" }],
        secret: secretRecord,
      },
      {
        label: "unknown key",
        payload: {
          version: 1,
          requestId: firstErasureRequestId,
          record: secretRecord,
          extra: true,
        },
        expectedFindings: [{ position: "$", kind: "unknown-key" }],
        secret: secretRecord,
      },
      {
        label: "non-v4 UUID",
        payload: {
          version: 1,
          requestId: "not-a-uuid",
          record: secretRecord,
        },
        expectedFindings: [{ position: "requestId", kind: "shape" }],
        secret: secretRecord,
      },
      {
        label: "contact value in record",
        payload: {
          version: 1,
          requestId: firstErasureRequestId,
          record: "person_ada@example.com",
        },
        expectedFindings: [{ position: "record", kind: "contact-value" }],
        secret: "ada@example.com",
      },
      {
        label: "missing record field",
        payload: { version: 1, requestId: firstErasureRequestId },
        expectedFindings: [{ position: "record", kind: "shape" }],
      },
    ];

    for (const entry of invalidRequests) {
      const outcome = await runFixtureInProcess(
        stateHome,
        eraseArguments(wiki, entry.payload),
      );
      expect(outcome.kind).toBe("envelope");
      if (outcome.kind !== "envelope") return;
      expect(outcome.exitCode).toBe(3);
      expect(outcome.envelope.result.causeCode).toBe(
        "DOMAIN_INGESTION_ERASURE_REFUSED",
      );
      expect(outcome.envelope.result.data).toEqual({
        findings: entry.expectedFindings,
      });
      expect(outcome.envelope.message).toContain("Repair:");
      if (entry.secret !== undefined) {
        expectZeroRecordLeak(outcome.envelope, entry.secret);
      }
    }

    const unreadable = await runFixtureInProcess(
      stateHome,
      erasePathArguments(wiki, `${wiki}/does-not-exist-erasure.json`),
    );
    expect(unreadable.kind).toBe("envelope");
    if (unreadable.kind !== "envelope") return;
    expect(unreadable.exitCode).toBe(3);
    expect(unreadable.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expect(unreadable.envelope.result.data).toEqual({
      findings: [{ position: "$", kind: "unreadable" }],
    });
    expect(unreadable.envelope.message).toContain("Repair:");
  });

  test("missing DB file refuses --erase with DOMAIN_INGESTION_ERASURE_REFUSED and creates zero files", async () => {
    const stateHome = newStateHome();
    const record = "person_missing_db_target";
    const wiki = ingestionWiki({
      notes: { "wiki/people/missing-db.md": personNote(record) },
    });

    const outcome = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expect(outcome.envelope.result.data).toEqual({
      findings: [{ position: "$", kind: "missing-store" }],
    });
    expect(outcome.envelope.message).toContain("Repair:");
    expectZeroRecordLeak(outcome.envelope, record);
    expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);
    expect(existsSync(epochFloorPathIn(stateHome, firstStoreId))).toBe(false);
  });

  test("record with zero 7-table history refuses --erase with no-history finding and Repair without echoing recordId", async () => {
    const stateHome = newStateHome();
    const seededRecord = "person_has_history";
    const emptyRecord = "person_zero_history_secret";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/has-history.md": personNote(seededRecord),
        "wiki/people/zero-history.md": personNote(emptyRecord),
      },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedOneRecordBatch(seededRecord, "history-1"),
    );

    const noHistory = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: emptyRecord,
      }),
    );
    expect(noHistory.kind).toBe("envelope");
    if (noHistory.kind !== "envelope") return;
    expect(noHistory.exitCode).toBe(3);
    expect(noHistory.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expect(noHistory.envelope.result.data).toEqual({
      findings: [{ position: "record", kind: "no-history" }],
    });
    expect(noHistory.envelope.message).toContain("Repair:");
    expectZeroRecordLeak(noHistory.envelope, emptyRecord);
  });

  test("reused --erase requestId refuses with request-id-held finding and Repair without echoing recordId", async () => {
    const stateHome = newStateHome();
    const seededRecord = "person_reused_req";
    const otherRecord = "person_reused_req_secret";
    const wiki = ingestionWiki({
      notes: {
        "wiki/people/reused-req.md": personNote(seededRecord),
        "wiki/people/reused-req-other.md": personNote(otherRecord),
      },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedOneRecordBatch(seededRecord, "reused-1"),
    );
    await eraseRecordOk(stateHome, wiki, secondErasureRequestId, seededRecord);

    const reused = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: secondErasureRequestId,
        record: otherRecord,
      }),
    );
    expect(reused.kind).toBe("envelope");
    if (reused.kind !== "envelope") return;
    expect(reused.exitCode).toBe(3);
    expect(reused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expect(reused.envelope.result.data).toEqual({
      findings: [{ position: "requestId", kind: "request-id-held" }],
    });
    expect(reused.envelope.message).toContain("Repair:");
    expectZeroRecordLeak(reused.envelope, otherRecord);
  });

  test("unknown --resume-erase requestId refuses with unknown-request-id finding and Repair", async () => {
    const stateHome = newStateHome();
    const seededRecord = "person_unknown_resume";
    const wiki = ingestionWiki({
      notes: { "wiki/people/unknown-resume.md": personNote(seededRecord) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedOneRecordBatch(seededRecord, "unknown-resume-1"),
    );

    const unknownResume = await runFixtureInProcess(
      stateHome,
      resumeEraseArguments(wiki, unknownErasureRequestId),
    );
    expect(unknownResume.kind).toBe("envelope");
    if (unknownResume.kind !== "envelope") return;
    expect(unknownResume.exitCode).toBe(3);
    expect(unknownResume.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_REFUSED",
    );
    expect(unknownResume.envelope.result.data).toEqual({
      findings: [{ position: "requestId", kind: "unknown-request-id" }],
    });
    expect(unknownResume.envelope.message).toContain("Repair:");
  });

  test("store changing to erasure-pending before lock is refused under lock with unchanged state and zero open kernel case", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_lock_recheck";
    const wiki = ingestionWiki({
      notes: { "wiki/people/lock-recheck.md": personNote(targetRecord) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedOneRecordBatch(targetRecord, "lock-recheck-1"),
    );

    const pendingId = parseErasureRequestId(secondErasureRequestId);
    expect(pendingId).not.toBeNull();
    if (pendingId === null) return;
    const selection = storeSelectionIn(stateHome, firstStoreId);
    const baseSurface = memoryNoteSurface({ wikiRoot: wiki, records: [] });
    let injected = false;
    const racingSurface = {
      ...baseSurface,
      read: (recordId: string, section: string) => {
        if (!injected) {
          injected = true;
          try {
            runItemStoreErasure({
              selection,
              operationId: "op-concurrent-erase",
              mode: {
                kind: "erase",
                requestId: pendingId,
                record: targetRecord,
                peopleListRows: [],
              },
              onStep: (mark) => {
                if (mark === "after-prepare-commit") {
                  throw new Error("stop-after-prepare");
                }
              },
            });
          } catch (error) {
            void error;
          }
        }
        return baseSurface.read(recordId, section);
      },
    };

    const outcome = await fixtureWiki({
      environment: { XDG_STATE_HOME: stateHome },
      ingestion: true,
      relationship: defaultCombinedRelationshipSettings,
      noteSurface: () => racingSurface,
    }).inProcess(
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_PENDING",
    );
    expect(outcome.envelope.result.data).toEqual({ requestId: pendingId });
    expect(await unfinishedCountIn(stateHome)).toBe(0);
  });

  test("corrupt non-SQLite store file refuses --erase cleanly with Repair", async () => {
    const stateHome = newStateHome();
    const record = "person_corrupt_store";
    const wiki = ingestionWiki({
      notes: { "wiki/people/corrupt-store.md": personNote(record) },
    });
    mkdirSync(storeFolderIn(stateHome), { recursive: true });
    writeFileSync(storePathIn(stateHome, firstStoreId), "not-a-sqlite-file");

    const outcome = await runFixtureInProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record,
      }),
    );
    expect(outcome.kind).toBe("envelope");
    if (outcome.kind !== "envelope") return;
    expect(outcome.exitCode).toBe(3);
    expect(outcome.envelope.result.causeCode).toBe("DOMAIN_PRECONDITION_UNMET");
    expect(outcome.envelope.message).toContain("Repair:");
  });
});
