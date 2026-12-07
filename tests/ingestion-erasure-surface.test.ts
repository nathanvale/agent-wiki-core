import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import {
  parseErasureRequestId,
  remainingErasureSteps,
} from "../src/ingestion/erasure/rules.ts";
import { runItemStoreErasure } from "../src/shared/item-store/erasure.ts";
import { readItemStore } from "../src/shared/item-store/read.ts";
import {
  erasureChatBatch,
  eraseArguments,
  firstErasureRequestId,
  makePartyKey,
  erasureOwnWordsBatch,
  pushBatchOk,
  resumeEraseArguments,
  secondErasureRequestId,
  writePeopleListFile,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  parseProcessEnvelope,
  personNote,
  pushArguments,
  runFixtureProcess,
  storePathIn,
  storeSelectionIn,
  writeBatchFile,
} from "./support/ingestion-wiki.ts";

function seedBatch(record: string, id: string) {
  return erasureOwnWordsBatch(
    [record],
    [
      {
        id,
        record,
        locator: `reflection:${id}`,
        occurred: "2026-04-02T10:00:00Z",
        text: "Surface test item.",
      },
    ],
  );
}

function stopErasureAfterPrepare(
  stateHome: string,
  requestIdText: string,
  record: string,
): void {
  const requestId = parseErasureRequestId(requestIdText);
  if (requestId === null) throw new Error("Invalid test requestId");
  try {
    runItemStoreErasure({
      selection: storeSelectionIn(stateHome, firstStoreId),
      operationId: "op-stop-after-prepare",
      mode: {
        kind: "erase",
        requestId,
        record,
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

describe("spec G ticket 3: erasure real-process CLI surface", () => {
  test("--erase plain output prints phases and remaining owner steps with zero record ID or party key on stdout or stderr", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_plain_surface_target";
    const unsharedParty = makePartyKey("plain-surface-party");
    const wiki = ingestionWiki({
      notes: { "wiki/people/plain-surface.md": personNote(targetRecord) },
    });
    writePeopleListFile(wiki, [{ party: unsharedParty, record: targetRecord }]);
    await pushBatchOk(
      stateHome,
      wiki,
      erasureChatBatch({
        parties: [unsharedParty],
        items: [
          {
            id: "plain-item-1",
            party: unsharedParty,
            locator: "chat:plain-item-1",
            occurred: "2026-04-02T10:00:00Z",
          },
        ],
      }),
    );

    const run = runFixtureProcess(
      stateHome,
      eraseArguments(wiki, {
        version: 1,
        requestId: firstErasureRequestId,
        record: targetRecord,
      }),
    );
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain(
      "Phases completed: prepared, removed, cleaned, completed.",
    );
    expect(run.stdout).toContain("Remaining owner steps:");
    for (const step of remainingErasureSteps) {
      expect(run.stdout).toContain(step);
    }
    expect(run.stdout).not.toContain(targetRecord);
    expect(run.stderr).not.toContain(targetRecord);
    expect(run.stdout).not.toContain(unsharedParty);
    expect(run.stderr).not.toContain(unsharedParty);
  });

  test("pending erasure after prepare commit refuses readItemStore and real-process --batch, --erase, and --resume-erase with another ID", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_pending_surface";
    const wiki = ingestionWiki({
      notes: { "wiki/people/pending-surface.md": personNote(targetRecord) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedBatch(targetRecord, "pending-seed-1"),
    );
    stopErasureAfterPrepare(stateHome, firstErasureRequestId, targetRecord);

    const readOutcome = readItemStore(
      storeSelectionIn(stateHome, firstStoreId),
    );
    expect(readOutcome.kind).toBe("refused");
    if (readOutcome.kind === "refused") {
      expect(readOutcome.reason).toBe("erasure-pending");
      expect(String(readOutcome.pendingRequestId)).toBe(firstErasureRequestId);
    }

    const blockedCommands = [
      [
        ...pushArguments(wiki, seedBatch(targetRecord, "blocked-batch")),
        "--json",
      ],
      [
        ...eraseArguments(wiki, {
          version: 1,
          requestId: secondErasureRequestId,
          record: targetRecord,
        }),
        "--json",
      ],
      [...resumeEraseArguments(wiki, secondErasureRequestId), "--json"],
    ];

    for (const argv of blockedCommands) {
      const run = runFixtureProcess(stateHome, argv);
      expect(run.exitCode).toBe(3);
      expect(run.stdout).not.toContain(targetRecord);
      expect(run.stderr).not.toContain(targetRecord);
      const envelope = parseProcessEnvelope(run);
      expect(envelope["result"]).toMatchObject({
        causeCode: "DOMAIN_INGESTION_ERASURE_PENDING",
        data: { requestId: firstErasureRequestId },
      });
      expect(String(envelope["message"])).toContain("Repair:");
      expect(String(envelope["message"])).toContain(
        `--resume-erase ${firstErasureRequestId}`,
      );
    }
  });

  test("real-process --resume-erase completes a pending erasure and repeats idempotently", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_resume_surface";
    const wiki = ingestionWiki({
      notes: { "wiki/people/resume-surface.md": personNote(targetRecord) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedBatch(targetRecord, "resume-seed-1"),
    );
    stopErasureAfterPrepare(stateHome, firstErasureRequestId, targetRecord);

    const resumed = runFixtureProcess(stateHome, [
      ...resumeEraseArguments(wiki, firstErasureRequestId),
      "--json",
    ]);
    expect(resumed.exitCode).toBe(0);
    expect(resumed.stderr).toBe("");
    expect(resumed.stdout).not.toContain(targetRecord);
    const envelope = parseProcessEnvelope(resumed);
    expect(envelope["result"]).toMatchObject({
      causeCode: "SUCCESS_COMPLETED",
      data: {
        requestId: firstErasureRequestId,
        storeEpoch: 1,
        phasesCompleted: ["removed", "cleaned", "completed"],
      },
    });

    const repeated = runFixtureProcess(
      stateHome,
      resumeEraseArguments(wiki, firstErasureRequestId),
    );
    expect(repeated.exitCode).toBe(0);
    expect(repeated.stderr).toBe("");
    expect(repeated.stdout).toContain("Remaining owner steps:");
    expect(repeated.stdout).not.toContain(targetRecord);
  });

  test("combining --batch and --erase is refused by the exclusive constraint at the real CLI seam", () => {
    const stateHome = newStateHome();
    const targetRecord = "person_exclusive_flags";
    const wiki = ingestionWiki({
      notes: { "wiki/people/exclusive-flags.md": personNote(targetRecord) },
    });
    const batchPath = writeBatchFile(seedBatch(targetRecord, "exclusive-1"));
    const eraseArgv = eraseArguments(wiki, {
      version: 1,
      requestId: firstErasureRequestId,
      record: targetRecord,
    });
    const erasePath = eraseArgv[eraseArgv.length - 1] ?? "";

    const jsonRun = runFixtureProcess(stateHome, [
      "ingestion-batch",
      "push",
      "--wiki",
      wiki,
      "--batch",
      batchPath,
      "--erase",
      erasePath,
      "--json",
    ]);
    expect(jsonRun.exitCode).toBe(2);
    const envelope = parseProcessEnvelope(jsonRun);
    expect(envelope["result"]).toMatchObject({
      causeCode: "USAGE_INVALID_INVOCATION",
    });
    expect(existsSync(storePathIn(stateHome, firstStoreId))).toBe(false);

    const plainRun = runFixtureProcess(stateHome, [
      "ingestion-batch",
      "push",
      "--wiki",
      wiki,
      "--batch",
      batchPath,
      "--erase",
      erasePath,
    ]);
    expect(plainRun.exitCode).toBe(2);
    expect(`${plainRun.stdout}${plainRun.stderr}`).toContain("--batch");
    expect(`${plainRun.stdout}${plainRun.stderr}`).toContain("--erase");
  });

  test("unconfirmed erasure reports an erasure-specific Repair naming state report and --resume-erase", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_unconfirmed_erase";
    const wiki = ingestionWiki({
      notes: { "wiki/people/unconfirmed-erase.md": personNote(targetRecord) },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      seedBatch(targetRecord, "unconfirmed-1"),
    );

    const run = runFixtureProcess(
      stateHome,
      [
        ...eraseArguments(wiki, {
          version: 1,
          requestId: firstErasureRequestId,
          record: targetRecord,
        }),
        "--json",
      ],
      { extraEnv: { FIXTURE_WIKI_UNCONFIRMED_READBACK: "1" } },
    );
    expect(run.exitCode).toBe(3);
    expect(run.stdout).not.toContain(targetRecord);
    expect(run.stderr).not.toContain(targetRecord);
    const envelope = parseProcessEnvelope(run);
    expect(envelope["result"]).toMatchObject({
      causeCode: "DOMAIN_INGESTION_UNCONFIRMED",
    });
    const message = String(envelope["message"]);
    expect(message).toContain("Repair:");
    expect(message).toContain("state report");
    expect(message).toContain(
      `ingestion-batch push --resume-erase ${firstErasureRequestId}`,
    );
    expect(message).not.toContain("push the same batch again");
  });
});
