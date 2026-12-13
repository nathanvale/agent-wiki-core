import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { commitBlockEntries } from "../src/shared/item-store/blocks.ts";
import {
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
import {
  collectFilesUnder,
  countNeedleOccurrencesInFiles,
  eraseRecordOk,
  erasureOwnWordsBatch,
  firstErasureRequestId,
  pushBatchOk,
  secondErasureRequestId,
} from "./support/ingestion-erasure.ts";
import {
  firstStoreId,
  ingestionWiki,
  newStateHome,
  personNote,
  storePathIn,
  storeSelectionIn,
} from "./support/ingestion-wiki.ts";

function mustParse<T>(value: T | null, label: string): T {
  if (value === null) throw new Error(`Failed to parse ${label}`);
  return value;
}

describe("spec W AC 9: erasure byte scan for kept versions and reopen requests", () => {
  test("erasure removes kept version 1, version 2 approved text, reopen reason, proposed lines, and target seal while keeping another record byte-identical", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_rev_target";
    const keeperRecord = "person_rev_keeper";
    const targetV1Needle = "SENTINEL_KEPT_VERSION_ONE_TEXT_81A2B3";
    const targetV2Needle = "SENTINEL_CURRENT_VERSION_TWO_TEXT_94C5D6";
    const targetReasonNeedle = "SENTINEL_REOPEN_REASON_77E8F9";
    const targetProposedNeedle = "SENTINEL_PROPOSED_LINE_66A1B2";
    const keeperV1Needle = "KEEPER_VERSION_ONE_TEXT_33C4D5";
    const keeperReasonNeedle = "KEEPER_REOPEN_REASON_22E3F4";

    const targetSeal = mustParse(
      parseBlockSeal(
        "v1:sha256:1111111111111111111111111111111111111111111111111111111111111111",
      ),
      "targetSeal",
    );
    const targetSealV2 = mustParse(
      parseBlockSeal(
        "v1:sha256:2222222222222222222222222222222222222222222222222222222222222222",
      ),
      "targetSealV2",
    );
    const keeperSeal = mustParse(
      parseBlockSeal(
        "v1:sha256:3333333333333333333333333333333333333333333333333333333333333333",
      ),
      "keeperSeal",
    );
    const chapterKey = mustParse(parseChapterKey("2025-11"), "chapterKey");
    const nowIso = mustParse(
      parseIsoInstant("2026-04-01T10:00:00.000Z"),
      "nowIso",
    );
    const opId = mustParse(parseOperationId("op_seed_revisions"), "opId");

    const wiki = ingestionWiki({
      notes: {
        "wiki/people/rev-target.md": personNote(targetRecord, "Rev Target"),
        "wiki/people/rev-keeper.md": personNote(keeperRecord, "Rev Keeper"),
      },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [targetRecord, keeperRecord],
        [
          {
            id: "rev-item-target",
            record: targetRecord,
            locator: "reflection:rev-target-1",
            occurred: "2026-04-02T10:00:00Z",
            text: "Short target reflection.",
          },
          {
            id: "rev-item-keeper",
            record: keeperRecord,
            locator: "reflection:rev-keeper-1",
            occurred: "2026-04-02T10:05:00Z",
            text: "Short keeper reflection.",
          },
        ],
      ),
    );

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const storePath = storePathIn(stateHome, firstStoreId);

    const v1 = commitBlockEntries(selection, {
      recordId: targetRecord,
      section: "Relationship",
      operationId: "op_v1",
      route: "chapter apply",
      writtenAt: nowIso,
      resolveLeftNoteKeys: () => [],
      puts: [
        {
          blockKey: "2025-11 November",
          seal: targetSeal,
          fields: "approved 2025-12-01",
          adapterKey: "^c-2025-11",
          plainText: targetV1Needle,
        },
      ],
    });
    expect(v1.kind).toBe("ok");

    const v2 = commitBlockEntries(selection, {
      recordId: targetRecord,
      section: "Relationship",
      operationId: "op_v2",
      route: "chapter apply",
      writtenAt: nowIso,
      resolveLeftNoteKeys: () => [],
      puts: [
        {
          blockKey: "2025-11 November",
          seal: targetSealV2,
          fields: "approved 2025-12-01",
          adapterKey: "^c-2025-11",
          plainText: targetV2Needle,
        },
      ],
    });
    expect(v2.kind).toBe("ok");

    const keeperBlock = commitBlockEntries(selection, {
      recordId: keeperRecord,
      section: "Relationship",
      operationId: "op_keeper_v1",
      route: "chapter apply",
      writtenAt: nowIso,
      resolveLeftNoteKeys: () => [],
      puts: [
        {
          blockKey: "2025-11 November",
          seal: keeperSeal,
          fields: "approved 2025-12-01",
          adapterKey: "^c-2025-11",
          plainText: keeperV1Needle,
        },
      ],
    });
    expect(keeperBlock.kind).toBe("ok");

    expect(
      recordProposedReopenLines({
        selection,
        recordId: targetRecord,
        chapterKey,
        lines: [
          mustParse(
            parseProposedReopenLine(targetProposedNeedle),
            "targetProposed",
          ),
        ],
        targetSeal: targetSealV2,
        nowIso,
        operationId: opId,
      }).kind,
    ).toBe("ok");
    expect(
      openReopenRequest({
        selection,
        recordId: targetRecord,
        chapterKey,
        reason: mustParse(
          parseReopenReasonBrand(targetReasonNeedle),
          "targetReason",
        ),
        targetSeal: targetSealV2,
        nowIso,
        operationId: opId,
      }).kind,
    ).toBe("ok");
    expect(
      openReopenRequest({
        selection,
        recordId: keeperRecord,
        chapterKey,
        reason: mustParse(
          parseReopenReasonBrand(keeperReasonNeedle),
          "keeperReason",
        ),
        targetSeal: keeperSeal,
        nowIso,
        operationId: opId,
      }).kind,
    ).toBe("ok");

    const scanFilesBefore = [
      storePath,
      `${storePath}-journal`,
      `${storePath}-wal`,
      `${storePath}-shm`,
      ...collectFilesUnder(stateHome),
    ];
    for (const needle of [
      targetV1Needle,
      targetV2Needle,
      targetReasonNeedle,
      targetProposedNeedle,
      targetSealV2,
    ]) {
      expect(
        countNeedleOccurrencesInFiles(scanFilesBefore, needle),
        `positive control before erasure for ${needle}`,
      ).toBeGreaterThan(0);
    }

    await eraseRecordOk(stateHome, wiki, firstErasureRequestId, targetRecord);

    const scanFilesAfter = [
      storePath,
      `${storePath}-journal`,
      `${storePath}-wal`,
      `${storePath}-shm`,
      ...collectFilesUnder(stateHome),
    ];
    for (const needle of [
      targetV1Needle,
      targetV2Needle,
      targetReasonNeedle,
      targetProposedNeedle,
      targetSealV2,
    ]) {
      expect(
        countNeedleOccurrencesInFiles(scanFilesAfter, needle),
        `zero bytes after erasure for ${needle}`,
      ).toBe(0);
    }

    const db = new Database(storePath, { readonly: true });
    try {
      const targetRequests = db
        .query<{ c: number }, [string]>(
          "SELECT COUNT(*) AS c FROM reopen_requests WHERE record_id = ?",
        )
        .get(targetRecord)?.c;
      const keeperRow = db
        .query<{ reason: string }, [string]>(
          "SELECT reason FROM reopen_requests WHERE record_id = ?",
        )
        .get(keeperRecord);
      const keeperBlocks = db
        .query<{ plain_text: string }, [string]>(
          "SELECT plain_text FROM block_entries WHERE record_id = ?",
        )
        .all(keeperRecord);
      expect(targetRequests).toBe(0);
      expect(keeperRow?.reason).toBe(keeperReasonNeedle);
      expect(keeperBlocks.map((b) => b.plain_text)).toEqual([keeperV1Needle]);
    } finally {
      db.close();
    }
  });

  test("detects and erases a record whose only stored history is a reopen_requests row", async () => {
    const stateHome = newStateHome();
    const targetRecord = "person_reopen_only";
    const keeperRecord = "person_reopen_keeper";
    const onlyReasonNeedle = "SENTINEL_REOPEN_ONLY_RECORD_44F5A6";
    const seal = mustParse(
      parseBlockSeal(
        "v1:sha256:4444444444444444444444444444444444444444444444444444444444444444",
      ),
      "seal",
    );
    const chapterKey = mustParse(parseChapterKey("2025-11"), "chapterKey");
    const nowIso = mustParse(
      parseIsoInstant("2026-04-01T10:00:00.000Z"),
      "nowIso",
    );
    const opId = mustParse(parseOperationId("op_reopen_only"), "opId");

    const wiki = ingestionWiki({
      notes: {
        "wiki/people/reopen-only.md": personNote(targetRecord, "Reopen Only"),
        "wiki/people/reopen-keeper.md": personNote(
          keeperRecord,
          "Reopen Keeper",
        ),
      },
    });
    await pushBatchOk(
      stateHome,
      wiki,
      erasureOwnWordsBatch(
        [keeperRecord],
        [
          {
            id: "keeper-only-item",
            record: keeperRecord,
            locator: "reflection:keeper-only-1",
            occurred: "2026-04-02T10:05:00Z",
            text: "Keeper reflection.",
          },
        ],
      ),
    );

    const selection = storeSelectionIn(stateHome, firstStoreId);
    const storePath = storePathIn(stateHome, firstStoreId);
    expect(
      openReopenRequest({
        selection,
        recordId: targetRecord,
        chapterKey,
        reason: mustParse(parseReopenReasonBrand(onlyReasonNeedle), "reason"),
        targetSeal: seal,
        nowIso,
        operationId: opId,
      }).kind,
    ).toBe("ok");

    expect(
      countNeedleOccurrencesInFiles([storePath], onlyReasonNeedle),
    ).toBeGreaterThan(0);

    await eraseRecordOk(stateHome, wiki, secondErasureRequestId, targetRecord);

    const scanFilesAfter = [
      storePath,
      `${storePath}-journal`,
      `${storePath}-wal`,
      `${storePath}-shm`,
      ...collectFilesUnder(stateHome),
    ];
    expect(
      countNeedleOccurrencesInFiles(scanFilesAfter, onlyReasonNeedle),
    ).toBe(0);
  });
});
