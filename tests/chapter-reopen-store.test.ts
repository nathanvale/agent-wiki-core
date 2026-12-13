import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  closeReopenRequest,
  openReopenRequest,
  recordProposedReopenLines,
} from "../src/shared/item-store/reopen-requests.ts";
import {
  parseIsoInstant,
  parseOperationId,
  parseProposedReopenLine,
  parseReopenReasonBrand,
} from "../src/shared/item-store/reopen-requests/rules.ts";
import {
  parseBlockSeal,
  parseChapterKey,
} from "../src/shared/item-store/rules.ts";
import type { FixtureStateHandle } from "./fixtures/consumer.ts";
import {
  createChapterApplyCli,
  overwriteNoteFile,
} from "./support/chapter-apply.ts";
import {
  readRawReopenRows,
  runChapterReopenInProcess,
  setupApprovedChapterForReopen,
  writeReasonFile,
} from "./support/chapter-reopen.ts";
import {
  firstStoreId,
  newStateHome,
  readPragmaUserVersion,
  storeFolderIn,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";
import { root } from "./support/wiki.ts";

const formatSevenFixturePath = join(
  root,
  "tests",
  "fixtures",
  "ingestion",
  "format-seven-store",
  `${firstStoreId}.sqlite`,
);

function must<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Expected valid ${label}`);
  return value;
}

const chapterNov = must(parseChapterKey("2025-11"), "chapterKey 2025-11");
const chapterOct = must(parseChapterKey("2025-10"), "chapterKey 2025-10");
const validSeal = must(
  parseBlockSeal(
    "v1:sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  ),
  "blockSeal",
);
const validNow = must(
  parseIsoInstant("2026-05-02T10:00:00.000Z"),
  "isoInstant",
);
const validOp = must(parseOperationId("op_store_test_1"), "operationId");
const validReason = must(
  parseReopenReasonBrand("Direct store rollback proof."),
  "reopenReason",
);

function copyFormatSevenStore() {
  const stateHome = newStateHome();
  mkdirSync(storeFolderIn(stateHome), { recursive: true });
  const storePath = storePathIn(stateHome, firstStoreId);
  copyFileSync(formatSevenFixturePath, storePath);
  const selection = storeSelectionIn(stateHome, firstStoreId);
  return { stateHome, storePath, selection };
}

function seedPendingErasure(storePath: string, requestId: string): void {
  const db = new Database(storePath, { create: false, readwrite: true });
  try {
    db.query(
      "INSERT INTO erasure_runs (request_id, first_operation_id, operation_ids, store_format_version, store_epoch, phase) VALUES (?, 'op_erase_1', '[\"op_erase_1\"]', 8, 0, 'prepared')",
    ).run(requestId);
  } finally {
    db.close();
  }
}

function raiseStoreEpochFloor(storePath: string, floor: number): void {
  writeFileSync(
    `${storePath.slice(0, -".sqlite".length)}.epoch-floor`,
    `${String(floor)}\n`,
  );
}

function stateHandleInjectingBeforeRecord(
  inject: () => void,
): (state: FixtureStateHandle) => FixtureStateHandle {
  return (state) => ({
    descriptor: state.descriptor,
    report: state.report,
    history: state.history,
    transaction: (context, declaration, work) =>
      state.transaction(
        context,
        declaration,
        async (transaction, published) => {
          await work(
            {
              ...transaction,
              record: (effect, operation, readBack) =>
                transaction.record(
                  effect,
                  async (recorded) => {
                    inject();
                    return await operation(recorded);
                  },
                  readBack,
                ),
            },
            published,
          );
        },
      ),
  });
}

describe("reopen_requests direct SQLite rollback, partial unique index, and store refusal causes", () => {
  test("direct store refusals roll back format-seven-store byte-identically keeping PRAGMA user_version 7", () => {
    const closeCopy = copyFormatSevenStore();
    const closeBytesBefore = readFileSync(closeCopy.storePath);
    const closeOutcome = closeReopenRequest({
      selection: closeCopy.selection,
      recordId: "person_ada",
      chapterKey: chapterNov,
      nowIso: validNow,
      operationId: validOp,
    });
    expect(closeOutcome).toEqual({
      kind: "ok",
      value: { kind: "refused", reason: "no-request" },
    });
    expect(
      Buffer.compare(readFileSync(closeCopy.storePath), closeBytesBefore),
    ).toBe(0);
    expect(readPragmaUserVersion(closeCopy.storePath)).toBe(7);

    const proposedCopy = copyFormatSevenStore();
    const proposedBytesBefore = readFileSync(proposedCopy.storePath);
    const overLimitLine = must(
      parseProposedReopenLine("🌿".repeat(2001)),
      "proposedLine",
    );
    const proposedOutcome = recordProposedReopenLines({
      selection: proposedCopy.selection,
      recordId: "person_ada",
      chapterKey: chapterNov,
      lines: [overLimitLine],
      targetSeal: validSeal,
      nowIso: validNow,
      operationId: validOp,
    });
    expect(proposedOutcome).toEqual({
      kind: "ok",
      value: { kind: "refused", reason: "proposed-lines-too-long" },
    });
    expect(
      Buffer.compare(readFileSync(proposedCopy.storePath), proposedBytesBefore),
    ).toBe(0);
    expect(readPragmaUserVersion(proposedCopy.storePath)).toBe(7);

    const openCopy = copyFormatSevenStore();
    const openedFirst = openReopenRequest({
      selection: openCopy.selection,
      recordId: "person_ada",
      chapterKey: chapterNov,
      reason: validReason,
      targetSeal: validSeal,
      nowIso: validNow,
      operationId: validOp,
    });
    expect(openedFirst.kind).toBe("ok");
    const openBytesBefore = readFileSync(openCopy.storePath);
    const openOtherOutcome = openReopenRequest({
      selection: openCopy.selection,
      recordId: "person_ada",
      chapterKey: chapterOct,
      reason: validReason,
      targetSeal: validSeal,
      nowIso: validNow,
      operationId: validOp,
    });
    expect(openOtherOutcome).toEqual({
      kind: "ok",
      value: {
        kind: "refused",
        reason: "other-chapter-open",
        openChapterKey: chapterNov,
      },
    });
    expect(
      Buffer.compare(readFileSync(openCopy.storePath), openBytesBefore),
    ).toBe(0);
    expect(readRawReopenRows(openCopy.storePath)).toHaveLength(1);
  });

  test("reopen_requests_one_open_per_record rejects a second open row with SQLITE_CONSTRAINT_UNIQUE while allowing a second proposed row", () => {
    const copy = copyFormatSevenStore();
    const opened = openReopenRequest({
      selection: copy.selection,
      recordId: "person_ada",
      chapterKey: chapterNov,
      reason: validReason,
      targetSeal: validSeal,
      nowIso: validNow,
      operationId: validOp,
    });
    expect(opened.kind).toBe("ok");

    const db = new Database(copy.storePath, { create: false, readwrite: true });
    try {
      let caughtCode: unknown = null;
      try {
        db.query(
          "INSERT INTO reopen_requests (record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id) VALUES ('person_ada', '2025-10', 'open', 'Second open row', '', ?, NULL, ?, ?, NULL, 'op_dup_open')",
        ).run(validSeal, validNow, validNow);
      } catch (error) {
        caughtCode =
          typeof error === "object" && error !== null
            ? Reflect.get(error, "code")
            : null;
      }
      expect(caughtCode).toBe("SQLITE_CONSTRAINT_UNIQUE");

      db.query(
        "INSERT INTO reopen_requests (record_id, chapter_key, state, reason, proposed_lines, target_seal, revised_after_log_row, opened_at, updated_at, closed_at, operation_id) VALUES ('person_ada', '2025-10', 'proposed', '', 'Allowed proposed line', ?, NULL, ?, ?, NULL, 'op_proposed_ok')",
      ).run(validSeal, validNow, validNow);
    } finally {
      db.close();
    }

    const rows = readRawReopenRows(copy.storePath);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => `${row.chapter_key}:${row.state}`)).toEqual([
      "2025-10:proposed",
      "2025-11:open",
    ]);
  });

  test("returns DOMAIN_INGESTION_ERASURE_PENDING and DOMAIN_INGESTION_STORE_BELOW_FLOOR before effect start across open, dismiss, and from-edit", async () => {
    const openFixture = await setupApprovedChapterForReopen();
    seedPendingErasure(
      openFixture.storePath,
      "11111111-1111-4111-8111-111111111111",
    );
    const reasonPath = writeReasonFile(
      openFixture.wiki,
      "Reason blocked by pending erasure.",
      "erasure-open.txt",
    );
    const openCli = createChapterApplyCli({ stateHome: openFixture.stateHome });
    const openRefused = await runChapterReopenInProcess(openCli, [
      "--wiki",
      openFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      openFixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(openRefused.exitCode, openRefused.envelope.message).toBe(3);
    expect(openRefused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_PENDING",
    );
    expect(openRefused.envelope.result.data).toEqual({
      requestId: "11111111-1111-4111-8111-111111111111",
    });

    const dismissFixture = await setupApprovedChapterForReopen();
    const dismissCli = createChapterApplyCli({
      stateHome: dismissFixture.stateHome,
    });
    const dismissReason = writeReasonFile(
      dismissFixture.wiki,
      "Open before floor bump.",
      "floor-dismiss.txt",
    );
    const opened = await runChapterReopenInProcess(dismissCli, [
      "--wiki",
      dismissFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      dismissFixture.chapterKey,
      "--because-file",
      dismissReason,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);
    raiseStoreEpochFloor(dismissFixture.storePath, 99);
    const dismissRefused = await runChapterReopenInProcess(dismissCli, [
      "--wiki",
      dismissFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      dismissFixture.chapterKey,
      "--dismiss",
    ]);
    expect(dismissRefused.exitCode, dismissRefused.envelope.message).toBe(3);
    expect(dismissRefused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_STORE_BELOW_FLOOR",
    );

    const proposedFixture = await setupApprovedChapterForReopen();
    const tampered = proposedFixture.cleanNoteText.replace(
      "\n\n^c-",
      "\n> Hand edit blocked by erasure.\n\n^c-",
    );
    overwriteNoteFile(proposedFixture.notePath, tampered);
    const noteBytesBefore = readFileSync(proposedFixture.notePath);
    seedPendingErasure(
      proposedFixture.storePath,
      "22222222-2222-4222-8222-222222222222",
    );
    const proposedCli = createChapterApplyCli({
      stateHome: proposedFixture.stateHome,
    });
    const proposedRefused = await runChapterReopenInProcess(proposedCli, [
      "--wiki",
      proposedFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      proposedFixture.chapterKey,
      "--from-edit",
    ]);
    expect(proposedRefused.exitCode, proposedRefused.envelope.message).toBe(3);
    expect(proposedRefused.envelope.result.causeCode).toBe(
      "DOMAIN_INGESTION_ERASURE_PENDING",
    );
    expect(proposedRefused.envelope.result.data).toEqual({
      requestId: "22222222-2222-4222-8222-222222222222",
    });
    expect(
      Buffer.compare(readFileSync(proposedFixture.notePath), noteBytesBefore),
    ).toBe(0);
  });

  test("preserves store refusal detail safely as DOMAIN_WIKI_WRITE_UNCONFIRMED when erasure-pending or below-floor arrives after effect start", async () => {
    const openFixture = await setupApprovedChapterForReopen();
    const reasonPath = writeReasonFile(
      openFixture.wiki,
      "Reason raced by pending erasure.",
      "erasure-race-open.txt",
    );
    const openCli = createChapterApplyCli({
      stateHome: openFixture.stateHome,
      stateHandle: stateHandleInjectingBeforeRecord(() => {
        seedPendingErasure(
          openFixture.storePath,
          "33333333-3333-4333-8333-333333333333",
        );
      }),
    });
    const openRefused = await runChapterReopenInProcess(openCli, [
      "--wiki",
      openFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      openFixture.chapterKey,
      "--because-file",
      reasonPath,
    ]);
    expect(openRefused.exitCode, openRefused.envelope.message).toBe(3);
    expect(openRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(openRefused.envelope.message).toContain(
      "33333333-3333-4333-8333-333333333333",
    );

    const dismissFixture = await setupApprovedChapterForReopen();
    const normalCli = createChapterApplyCli({
      stateHome: dismissFixture.stateHome,
    });
    const dismissReason = writeReasonFile(
      dismissFixture.wiki,
      "Open before raced floor bump.",
      "floor-race-dismiss.txt",
    );
    const opened = await runChapterReopenInProcess(normalCli, [
      "--wiki",
      dismissFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      dismissFixture.chapterKey,
      "--because-file",
      dismissReason,
    ]);
    expect(opened.exitCode, opened.envelope.message).toBe(0);
    const dismissCli = createChapterApplyCli({
      stateHome: dismissFixture.stateHome,
      stateHandle: stateHandleInjectingBeforeRecord(() => {
        raiseStoreEpochFloor(dismissFixture.storePath, 99);
      }),
    });
    const dismissRefused = await runChapterReopenInProcess(dismissCli, [
      "--wiki",
      dismissFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      dismissFixture.chapterKey,
      "--dismiss",
    ]);
    expect(dismissRefused.exitCode, dismissRefused.envelope.message).toBe(3);
    expect(dismissRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(dismissRefused.envelope.message).toContain("epoch floor");

    const proposedFixture = await setupApprovedChapterForReopen();
    const tampered = proposedFixture.cleanNoteText.replace(
      "\n\n^c-",
      "\n> Hand edit raced by erasure.\n\n^c-",
    );
    overwriteNoteFile(proposedFixture.notePath, tampered);
    const noteBytesBefore = readFileSync(proposedFixture.notePath);
    const proposedCli = createChapterApplyCli({
      stateHome: proposedFixture.stateHome,
      stateHandle: stateHandleInjectingBeforeRecord(() => {
        seedPendingErasure(
          proposedFixture.storePath,
          "44444444-4444-4444-8444-444444444444",
        );
      }),
    });
    const proposedRefused = await runChapterReopenInProcess(proposedCli, [
      "--wiki",
      proposedFixture.wiki,
      "--record",
      "person_ada",
      "--reference",
      proposedFixture.chapterKey,
      "--from-edit",
    ]);
    expect(proposedRefused.exitCode, proposedRefused.envelope.message).toBe(3);
    expect(proposedRefused.envelope.result.causeCode).toBe(
      "DOMAIN_WIKI_WRITE_UNCONFIRMED",
    );
    expect(proposedRefused.envelope.message).toContain(
      "44444444-4444-4444-8444-444444444444",
    );
    expect(
      Buffer.compare(readFileSync(proposedFixture.notePath), noteBytesBefore),
    ).toBe(0);
  });
});
